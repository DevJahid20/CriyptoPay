import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  buildCallbackPayload,
  checkDuplicateOrderOrTx,
  isValidBscAddress,
  isValidTxHash,
  sanitizeDomain,
  validateCallbackUrl,
  verifyBscTransactionMatch,
  type CallbackWebhookPayload,
  type MerchantInvoice,
  type VerifiedPaymentRecord,
} from './src/lib/bscVerifier.ts';
import {
  createAdminSessionToken,
  createMerchantPortalToken,
  createSignedSessionToken,
  maskHexIdentifier,
  signWebhookPayload,
  SlidingWindowRateLimiter,
  verifyAdminSessionToken,
  verifyMerchantPortalToken,
  verifySignedSessionToken,
  type AdminSessionClaims,
  type MerchantPortalClaims,
} from './src/lib/security.ts';
import {
  constantTimeHashMatch,
  extractHostnameFromTarget,
  generateMerchantApiKey,
  hashAdminPasscode,
  hashMerchantApiKey,
  isHostWhitelisted,
  normalizeWhitelistDomain,
  sanitizeAdminUser,
  verifyAdminPasscode,
  type AdminPasscodeRecord,
  type AdminUserRecord,
  type AdminUserRole,
  type AdminUserStatus,
  type GatewayPolicySettings,
  type GatewayRequestLogEntry,
  type MerchantKeyRecord,
  type RedirectWhitelistEntry,
} from './src/lib/adminStore.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const LEDGER_FILE = path.join(DATA_DIR, 'verified_ledger.json');
const DEMO_ORDERS_FILE = path.join(DATA_DIR, 'demo_orders.json');
const DEMO_CALLBACKS_FILE = path.join(DATA_DIR, 'demo_callbacks.json');
const PAYMENT_SESSIONS_FILE = path.join(DATA_DIR, 'payment_sessions.json');
const ADMIN_USERS_FILE = path.join(DATA_DIR, 'admin_users.json');
const MERCHANT_KEYS_FILE = path.join(DATA_DIR, 'merchant_keys.json');
const DOMAIN_WHITELIST_FILE = path.join(DATA_DIR, 'domain_whitelist.json');
const ADMIN_SETTINGS_FILE = path.join(DATA_DIR, 'admin_settings.json');
const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'admin_auth.json');
const REQUEST_LOGS_FILE = path.join(DATA_DIR, 'request_logs.json');

const FIREBASE_CONFIG_FILE = path.resolve(process.cwd(), 'firebase-applet-config.json');
const OWNER_ADMIN_EMAIL = 'sj.pay.bd@gmail.com';
const SECONDARY_ADMIN_EMAIL = 'mdjaed820@gmail.com';

const BSC_RPC_URLS = [
  'https://bsc-dataseed.binance.org/',
  'https://bsc-dataseed1.defibit.io/',
];

const DEMO_RECEIVER_ADDRESS = '0xEd9aEfc822042c7D7036d502E829497AD1122C6D';

interface DemoOrderRecord {
  uniqueId: string;
  receiverAddress: string;
  amount: string;
  token: string;
  merchantName: string;
  callbackUrl?: string;
  returnUrl?: string;
  sessionToken?: string;
  createdAt: string;
}

interface PaymentSessionRecord {
  sid: string;
  uniqueId: string;
  receiverAddress: string;
  amount: string;
  token: string;
  merchantName: string;
  merchantDomain: string;
  callbackUrl?: string;
  returnUrl?: string;
  createdByUserId?: string;
  isDemo: boolean;
  sessionToken: string;
  createdAt: string;
  expiresAt: string;
}

interface DemoCallbackLogEntry {
  id: string;
  receivedAt: string;
  target: string;
  httpCode: number;
  signed: boolean;
  payload: CallbackWebhookPayload;
}

function readJsonStore<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2), 'utf-8');
      return fallback;
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed as T;
  } catch {
    return fallback;
  }
}

function writeJsonStore(filePath: string, value: unknown): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf-8');
}

function ensureDataStore(): VerifiedPaymentRecord[] {
  const seed: VerifiedPaymentRecord[] = [
    {
      id: 'seed-1',
      verifiedAt: '2026-12-09T03:12:44.000Z',
      uniqueId: 'ORD-7710',
      merchantDomain: 'demo.local',
      txHash: '0x94c8e2a1f6b5d340812c4e7f901a3b5c7d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a',
      receiverAddress: DEMO_RECEIVER_ADDRESS,
      senderAddress: '0x3a91c840f5e21b9d72c4e1a0b6c8d2f4e6a8b0c2',
      amount: '48.50',
      token: 'USDT (BEP-20)',
      blockNumber: '44981204',
      status: 'VERIFIED',
      verificationEngine: 'JAHID-X API v2',
      callbackStatus: 'none',
    },
  ];
  const loaded = readJsonStore<VerifiedPaymentRecord[]>(LEDGER_FILE, seed);
  return Array.isArray(loaded) ? loaded : seed;
}

function ensureDemoOrdersStore(): DemoOrderRecord[] {
  const seed: DemoOrderRecord[] = [
    {
      uniqueId: 'ORD-9042',
      receiverAddress: DEMO_RECEIVER_ADDRESS,
      amount: '25.00',
      token: 'USDT (BEP-20)',
      merchantName: 'Demo Digital Store',
      callbackUrl: '/api/demo/callback-receiver',
      createdAt: '2026-12-09T04:00:00.000Z',
    },
  ];
  const loaded = readJsonStore<DemoOrderRecord[]>(DEMO_ORDERS_FILE, seed);
  return Array.isArray(loaded) ? loaded : seed;
}

function ensurePaymentSessionsStore(): PaymentSessionRecord[] {
  const loaded = readJsonStore<PaymentSessionRecord[]>(PAYMENT_SESSIONS_FILE, []);
  return Array.isArray(loaded) ? loaded : [];
}

function ensureDemoCallbacksStore(): DemoCallbackLogEntry[] {
  const loaded = readJsonStore<DemoCallbackLogEntry[]>(DEMO_CALLBACKS_FILE, []);
  return Array.isArray(loaded) ? loaded : [];
}

function buildDemoInvoice(uniqueId: string, customOrders: DemoOrderRecord[]): MerchantInvoice {
  const matched = customOrders.find(
    (o) => o.uniqueId.trim().toLowerCase() === uniqueId.trim().toLowerCase()
  );
  if (matched) {
    return {
      unique_id: matched.uniqueId,
      receiver_bsc_address: matched.receiverAddress,
      amount: matched.amount,
      token: matched.token,
      merchant_name: matched.merchantName,
      merchant_domain: 'demo.local',
      callback_url: matched.callbackUrl || '/api/demo/callback-receiver',
      return_url: matched.returnUrl || '',
      is_demo: true,
    };
  }

  let hash = 0;
  for (let i = 0; i < uniqueId.length; i++) {
    hash = (hash * 31 + uniqueId.charCodeAt(i)) % 1000;
  }
  const amountValue =
    uniqueId.toUpperCase() === 'ORD-9042' ? '25.00' : (15 + (hash % 85)).toFixed(2);
  return {
    unique_id: uniqueId,
    receiver_bsc_address: DEMO_RECEIVER_ADDRESS,
    amount: amountValue,
    token: 'USDT (BEP-20)',
    merchant_name: 'Demo Digital Store',
    merchant_domain: 'demo.local',
    callback_url: '/api/demo/callback-receiver',
    is_demo: true,
  };
}

function ensureAdminUsersStore(): AdminUserRecord[] {
  const seed: AdminUserRecord[] = [
    {
      id: 'usr_admin_sj',
      name: 'SJ Pay Admin',
      email: OWNER_ADMIN_EMAIL,
      role: 'super_admin',
      status: 'active',
      merchantName: 'SJ Pay Gateway',
      defaultMerchantDomain: 'demo.local',
      receiverBscAddress: DEMO_RECEIVER_ADDRESS,
      createdAt: '2026-12-09T03:00:00.000Z',
    },
    {
      id: 'usr_owner',
      name: 'Jahid (Owner)',
      email: SECONDARY_ADMIN_EMAIL,
      role: 'super_admin',
      status: 'active',
      merchantName: 'JAHID-X API Store',
      defaultMerchantDomain: 'myshop.com',
      receiverBscAddress: DEMO_RECEIVER_ADDRESS,
      createdAt: '2026-12-09T03:00:00.000Z',
    },
  ];
  const loaded = readJsonStore<AdminUserRecord[]>(ADMIN_USERS_FILE, seed);
  if (!Array.isArray(loaded) || loaded.length === 0) {
    return seed;
  }
  const merged = [...loaded];
  let changed = false;
  for (const s of seed) {
    if (!merged.some((u) => u.email.toLowerCase() === s.email.toLowerCase())) {
      merged.unshift(s);
      changed = true;
    }
  }
  if (changed) {
    writeJsonStore(ADMIN_USERS_FILE, merged);
  }
  return merged;
}

function ensureMerchantKeysStore(): MerchantKeyRecord[] {
  const loaded = readJsonStore<MerchantKeyRecord[]>(MERCHANT_KEYS_FILE, []);
  return Array.isArray(loaded) ? loaded : [];
}

function ensureDomainWhitelistStore(): RedirectWhitelistEntry[] {
  const seed: RedirectWhitelistEntry[] = [
    {
      id: 'wl_demo_local',
      domain: 'demo.local',
      allowSubdomains: false,
      status: 'active',
      notes: 'Built-in sandbox demo checkout domain',
      addedBy: 'system',
      createdAt: '2026-12-09T03:00:00.000Z',
    },
    {
      id: 'wl_myshop_demo',
      domain: 'myshop.com',
      allowSubdomains: true,
      status: 'active',
      notes: 'Default simulator & example merchant store domain',
      addedBy: 'system',
      createdAt: '2026-12-09T03:00:00.000Z',
    },
  ];
  const loaded = readJsonStore<RedirectWhitelistEntry[]>(DOMAIN_WHITELIST_FILE, seed);
  return Array.isArray(loaded) ? loaded : seed;
}

function ensureAdminSettingsStore(): GatewayPolicySettings {
  const seed: GatewayPolicySettings = {
    enforceRedirectWhitelist: true,
    requireMerchantKey: false,
    updatedAt: '2026-12-09T03:00:00.000Z',
  };
  const loaded = readJsonStore<GatewayPolicySettings>(ADMIN_SETTINGS_FILE, seed);
  return loaded && typeof loaded.enforceRedirectWhitelist === 'boolean' ? loaded : seed;
}

function ensureRequestLogsStore(): GatewayRequestLogEntry[] {
  const loaded = readJsonStore<GatewayRequestLogEntry[]>(REQUEST_LOGS_FILE, []);
  return Array.isArray(loaded) ? loaded : [];
}

function maskClientIp(ip: string): string {
  const clean = ip.trim();
  if (!clean || clean === 'unknown') return 'unknown';
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.*`;
    }
  }
  if (clean.includes(':')) {
    const parts = clean.split(':');
    return `${parts.slice(0, 3).join(':')}:*`;
  }
  return clean;
}

function readAdminAuthRecord(): AdminPasscodeRecord | null {
  try {
    if (!fs.existsSync(ADMIN_AUTH_FILE)) return null;
    const raw = fs.readFileSync(ADMIN_AUTH_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as AdminPasscodeRecord;
    if (parsed && parsed.salt && parsed.hash) return parsed;
    return null;
  } catch {
    return null;
  }
}

function sanitizeMerchantKey(key: MerchantKeyRecord) {
  const { keyHash: _omit, ...rest } = key;
  return rest;
}

function stripCheckoutPrivateFields(record: VerifiedPaymentRecord): VerifiedPaymentRecord {
  const { callbackTarget: _omitTarget, createdByUserId: _omitOwner, ...rest } = record;
  return rest;
}

function getFirebaseProjectId(): string {
  try {
    if (!fs.existsSync(FIREBASE_CONFIG_FILE)) return '';
    const cfg = JSON.parse(fs.readFileSync(FIREBASE_CONFIG_FILE, 'utf-8')) as {
      projectId?: string;
    };
    return String(cfg.projectId || '').trim();
  } catch {
    return '';
  }
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

async function fetchGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAtMs) {
    return cachedGoogleCerts.certs;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { signal: controller.signal }
  );
  clearTimeout(timer);
  if (!res.ok) {
    throw new Error(`Unable to fetch Google Auth certificates (HTTP ${res.status}).`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]) * 1000, 3_600_000) : 600_000;
  cachedGoogleCerts = { certs, expiresAtMs: Date.now() + ttlMs };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  const fixed = mod === 0 ? padded : padded + '='.repeat(4 - mod);
  return JSON.parse(Buffer.from(fixed, 'base64').toString('utf8')) as T;
}

async function verifyFirebaseGoogleIdToken(
  idToken: string,
  expectedProjectId: string
): Promise<{ ok: true; email: string; uid: string; name?: string } | { ok: false; error: string }> {
  if (!expectedProjectId) {
    return { ok: false, error: 'Firebase project configuration is missing on server.' };
  }
  const parts = idToken.trim().split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { ok: false, error: 'Malformed Google ID token.' };
  }

  try {
    const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(parts[0]);
    const payload = decodeBase64UrlJson<{
      aud?: string;
      iss?: string;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      exp?: number;
      iat?: number;
    }>(parts[1]);

    if (header.alg !== 'RS256' || !header.kid) {
      return { ok: false, error: 'Unsupported token algorithm.' };
    }

    const certs = await fetchGoogleSecureTokenCerts();
    const certPem = certs[header.kid];
    if (!certPem) {
      return { ok: false, error: 'Google token signing key not recognized.' };
    }

    const paddedSig = parts[2].replace(/-/g, '+').replace(/_/g, '/');
    const sigMod = paddedSig.length % 4;
    const sigBuf = Buffer.from(
      sigMod === 0 ? paddedSig : paddedSig + '='.repeat(4 - sigMod),
      'base64'
    );

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    const sigValid = verifier.verify(certPem, sigBuf);
    if (!sigValid) {
      return { ok: false, error: 'Invalid Google ID token cryptographic signature.' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== expectedProjectId) {
      return { ok: false, error: 'Token audience mismatch.' };
    }
    if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
      return { ok: false, error: 'Token issuer mismatch.' };
    }
    if (!payload.sub || !payload.exp || payload.exp <= nowSec) {
      return { ok: false, error: 'Google ID token expired.' };
    }
    if (!payload.email || payload.email_verified !== true) {
      return { ok: false, error: 'Verified email address is required.' };
    }

    return {
      ok: true,
      email: payload.email.toLowerCase(),
      uid: payload.sub,
      name: payload.name,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to verify Google ID token.',
    };
  }
}

function getClientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

function timingSafeCompareStrings(aStr: string, bStr: string): boolean {
  const ha = crypto.createHash('sha256').update(aStr, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(bStr, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function callBscRpc(method: string, params: unknown[]): Promise<any> {
  let lastError: Error | null = null;
  for (const url of BSC_RPC_URLS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        throw new Error(`JAHID-X API v2 node HTTP ${res.status}`);
      }
      const data = await res.json();
      if (data.error) {
        throw new Error(data.error.message || 'JAHID-X API v2 node returned an error');
      }
      return data.result;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('JAHID-X API v2 request failed');
    }
  }
  throw lastError || new Error('Unable to reach BNB Smart Chain via JAHID-X API v2.');
}

async function fetchBscTransactionViaJahidX(txHash: string): Promise<{
  receipt: { status: string; blockNumber: string; logs: any[] } | null;
  tx: { to?: string; value?: string } | null;
  engine: 'JAHID-X API v2';
}> {
  const apiKey = (process.env.JAHID_X_API_KEY || process.env.BSCSCAN_API_KEY || '').trim();

  if (apiKey) {
    const base = `https://api.bscscan.com/v2/api?chainid=56&module=proxy&apikey=${encodeURIComponent(
      apiKey
    )}`;
    const [receiptRes, txRes] = await Promise.all([
      fetch(`${base}&action=eth_getTransactionReceipt&txhash=${encodeURIComponent(txHash)}`),
      fetch(`${base}&action=eth_getTransactionByHash&txhash=${encodeURIComponent(txHash)}`),
    ]);
    const receiptJson = await receiptRes.json();
    const txJson = await txRes.json();
    if (receiptJson?.result && typeof receiptJson.result === 'object') {
      return {
        receipt: receiptJson.result,
        tx: txJson?.result || null,
        engine: 'JAHID-X API v2',
      };
    }
  }

  const [receipt, tx] = await Promise.all([
    callBscRpc('eth_getTransactionReceipt', [txHash]),
    callBscRpc('eth_getTransactionByHash', [txHash]),
  ]);

  return { receipt, tx, engine: 'JAHID-X API v2' };
}

async function fetchMerchantDomainInvoice(
  domain: string,
  uniqueId: string
): Promise<
  | { ok: true; invoice: MerchantInvoice }
  | { ok: false; status: number; error: string }
> {
  try {
    const targetUrl = `https://${domain}/api.php`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const upstream = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unique_id: uniqueId }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return {
        ok: false,
        status: 502,
        error: `Merchant API at ${targetUrl} responded with HTTP ${upstream.status}.`,
      };
    }

    const data = await upstream.json();
    const receiverAddress = String(
      data.receiver_bsc_address || data['reciver-bsc-adress'] || data.receiverAddress || ''
    ).trim();
    const amount = String(data.amount || '').trim();
    const returnedId = String(data.unique_id || data['unique-id'] || uniqueId).trim();

    if (!isValidBscAddress(receiverAddress)) {
      return {
        ok: false,
        status: 422,
        error: 'Merchant /api.php returned an invalid BEP-20 receiver BSC address.',
      };
    }
    if (!amount || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
      return {
        ok: false,
        status: 422,
        error: 'Merchant /api.php returned an invalid payment amount.',
      };
    }

    const rawCb = String(data.callback_url || data.callbackUrl || '').trim();
    const rawRet = String(data.return_url || data.redirect_url || data.returnUrl || '').trim();
    const cbCheck = validateCallbackUrl(rawCb);
    const retCheck = validateCallbackUrl(rawRet);

    return {
      ok: true,
      invoice: {
        unique_id: returnedId,
        receiver_bsc_address: receiverAddress,
        amount,
        token: String(data.token || 'USDT (BEP-20)'),
        merchant_name: String(data.merchant_name || domain),
        merchant_domain: domain,
        callback_url: cbCheck.ok ? cbCheck.url : undefined,
        return_url: retCheck.ok ? retCheck.url : undefined,
        is_demo: false,
      },
    };
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'Merchant /api.php request timed out after 8 seconds.'
        : err instanceof Error
        ? err.message
        : 'Could not reach merchant /api.php endpoint.';
    return { ok: false, status: 502, error: message };
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '64kb' }));

  // Anti-scraping & security headers across API and checkout endpoints
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.path.startsWith('/api') || req.path.startsWith('/pay')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    }
    next();
  });

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /api/\nDisallow: /pay/\n');
  });

  const createRateLimiter = new SlidingWindowRateLimiter(30, 60_000);
  const verifyRateLimiter = new SlidingWindowRateLimiter(20, 60_000);
  const readRateLimiter = new SlidingWindowRateLimiter(90, 60_000);
  const adminAuthRateLimiter = new SlidingWindowRateLimiter(12, 60_000);

  const firebaseProjectId = getFirebaseProjectId();

  let ledger = ensureDataStore();
  let demoOrders = ensureDemoOrdersStore();
  let paymentSessions = ensurePaymentSessionsStore();
  let demoCallbacks = ensureDemoCallbacksStore();
  let adminUsers = ensureAdminUsersStore();
  let merchantKeys = ensureMerchantKeysStore();
  let domainWhitelist = ensureDomainWhitelistStore();
  let adminSettings = ensureAdminSettingsStore();
  let adminAuthRecord = readAdminAuthRecord();
  let requestLogs = ensureRequestLogsStore();

  const extractBearerToken = (req: express.Request): string => {
    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) return '';
    return authHeader.slice(7).trim();
  };

  const GATEWAY_AUDIT_PATHS = new Set([
    '/api/payments/create',
    '/api/v2/orders/create',
    '/api/payments/session',
    '/api/merchant/invoice',
    '/api/demo/orders',
    '/api/verify-payment',
  ]);

  app.use((req, res, next) => {
    if (req.method !== 'POST' || !GATEWAY_AUDIT_PATHS.has(req.path)) {
      next();
      return;
    }

    const rawJson = res.json.bind(res);
    res.locals.gatewayAuditMeta = {};
    res.json = (body: any) => {
      if (body && typeof body === 'object') {
        if (typeof body.error === 'string') {
          res.locals.gatewayAuditError = body.error;
        }
        if (body.record && typeof body.record === 'object') {
          res.locals.gatewayAuditMeta = {
            ...res.locals.gatewayAuditMeta,
            uniqueId: body.record.uniqueId,
            merchantDomain: body.record.merchantDomain,
            amount: body.record.amount,
            token: body.record.token,
            receiverAddress: body.record.receiverAddress,
            txHash: body.record.txHash,
          };
        }
      }
      return rawJson(body);
    };

    res.on('finish', () => {
      const bearer = extractBearerToken(req);
      const isSandbox = Boolean(req.body?.sandboxSimulator);
      const meta = (res.locals.gatewayAuditMeta || {}) as Record<string, string | undefined>;
      const status = res.statusCode;

      let authMode: GatewayRequestLogEntry['authMode'] = 'public';
      let keyPrefix: string | undefined;
      if (bearer) {
        authMode =
          process.env.JAHID_X_MERCHANT_KEY?.trim() &&
          timingSafeCompareStrings(bearer, process.env.JAHID_X_MERCHANT_KEY.trim())
            ? 'env_key'
            : 'merchant_key';
        keyPrefix = bearer.length > 14 ? `${bearer.slice(0, 14)}...` : '***';
      } else if (isSandbox || req.path === '/api/demo/orders') {
        authMode = 'sandbox_demo';
      }

      const outcome: GatewayRequestLogEntry['outcome'] =
        status >= 200 && status < 300
          ? 'allowed'
          : status === 401 || status === 403 || status === 409 || status === 429
          ? 'blocked'
          : 'error';

      const uniqueId =
        meta.uniqueId ||
        String(req.body?.unique_id || req.body?.uniqueId || '').trim() ||
        undefined;
      const merchantDomain =
        meta.merchantDomain ||
        String(req.body?.merchant_domain || req.body?.merchantDomain || '').trim() ||
        undefined;
      const receiverAddress =
        meta.receiverAddress ||
        String(req.body?.receiver_bsc_address || req.body?.receiverAddress || '').trim() ||
        undefined;
      const amount =
        meta.amount ||
        (req.body?.amount !== undefined ? String(req.body.amount).trim() : undefined);
      const token =
        meta.token ||
        (req.body?.token !== undefined ? String(req.body.token).trim() : undefined);
      const txHash =
        meta.txHash ||
        (req.body?.txHash !== undefined ? String(req.body.txHash).trim() : undefined);

      let detail = String(res.locals.gatewayAuditError || '').trim();
      if (!detail) {
        if (status >= 200 && status < 300) {
          detail =
            req.path === '/api/verify-payment'
              ? 'Payment verified via JAHID-X API v2'
              : req.path === '/api/payments/create' || req.path === '/api/v2/orders/create'
              ? 'Signed checkout session created'
              : 'Request completed';
        } else {
          detail = `HTTP ${status}`;
        }
      }

      const entry: GatewayRequestLogEntry = {
        id: `req_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        method: req.method,
        endpoint: req.path,
        httpStatus: status,
        outcome,
        uniqueId,
        merchantDomain,
        receiverAddress,
        amount,
        token,
        txHash,
        authMode,
        keyPrefix,
        clientIpMasked: maskClientIp(getClientIp(req)),
        detail: detail.slice(0, 200),
      };

      requestLogs = [entry, ...requestLogs].slice(0, 300);
      writeJsonStore(REQUEST_LOGS_FILE, requestLogs);
    });

    next();
  });

  const requireAdminAuth = (
    req: express.Request,
    res: express.Response
  ): { ok: true; claims: AdminSessionClaims; user: AdminUserRecord } | { ok: false } => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Admin authorization token required.' });
      return { ok: false };
    }
    const verified = verifyAdminSessionToken(token);
    if (!verified.ok) {
      res.status(401).json({ error: verified.error });
      return { ok: false };
    }
    const user = adminUsers.find(
      (u) =>
        u.id === verified.claims.uid ||
        u.email.toLowerCase() === verified.claims.email.toLowerCase()
    );
    if (!user || user.status !== 'active' || user.role !== 'super_admin') {
      res.status(403).json({ error: 'Admin privileges revoked or user suspended.' });
      return { ok: false };
    }
    return { ok: true, claims: verified.claims, user };
  };

  const requireMerchantPortalAuth = (
    req: express.Request,
    res: express.Response
  ): { ok: true; claims: MerchantPortalClaims; user: AdminUserRecord } | { ok: false } => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Merchant sign-in token required.' });
      return { ok: false };
    }
    const verified = verifyMerchantPortalToken(token);
    if (!verified.ok) {
      res.status(401).json({ error: verified.error });
      return { ok: false };
    }
    const user = adminUsers.find(
      (u) =>
        u.id === verified.claims.uid ||
        u.email.toLowerCase() === verified.claims.email.toLowerCase()
    );
    if (!user || user.status !== 'active') {
      res.status(403).json({ error: 'Merchant account is suspended or removed.' });
      return { ok: false };
    }
    return { ok: true, claims: verified.claims, user };
  };

  // ==================== ADMIN AUTH & CONSOLE APIS ====================

  app.get('/api/admin/status', (req, res) => {
    const rate = readRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return res.status(429).json({ error: 'Rate limit exceeded.' });
    }
    const envSecret = Boolean(process.env.JAHID_X_ADMIN_SECRET?.trim());
    return res.json({
      setupRequired: !envSecret && !adminAuthRecord,
      envConfigured: envSecret,
      googleSignInEnabled: Boolean(firebaseProjectId),
    });
  });

  app.post('/api/admin/setup', (req, res) => {
    const rate = adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({ error: 'Too many setup attempts. Wait before retrying.' });
    }

    const envSecret = process.env.JAHID_X_ADMIN_SECRET?.trim();
    if (envSecret || adminAuthRecord) {
      return res.status(409).json({
        error: 'Admin passcode is already configured. Sign in with your Admin Email, Passcode, or Google.',
      });
    }

    const passcode = String(req.body?.passcode || '');
    const requestedEmail = String(req.body?.email || OWNER_ADMIN_EMAIL).trim().toLowerCase();

    if (passcode.length < 8 || passcode.length > 128) {
      return res.status(400).json({
        error: 'Admin passcode must be between 8 and 128 characters.',
      });
    }

    const owner = adminUsers.find(
      (u) =>
        u.email.toLowerCase() === requestedEmail &&
        u.role === 'super_admin' &&
        u.status === 'active'
    );
    if (!owner) {
      return res.status(403).json({
        error: `Email "${requestedEmail}" is not an active super_admin account.`,
      });
    }

    const { salt, hash } = hashAdminPasscode(passcode);
    adminAuthRecord = {
      salt,
      hash,
      claimedAt: new Date().toISOString(),
      claimedBy: owner.email,
    };
    writeJsonStore(ADMIN_AUTH_FILE, adminAuthRecord);

    owner.lastActiveAt = new Date().toISOString();
    writeJsonStore(ADMIN_USERS_FILE, adminUsers);

    const sid = `adm_${crypto.randomBytes(8).toString('hex')}`;
    const { token, expiresAt } = createAdminSessionToken({
      sid,
      uid: owner.id,
      email: owner.email,
      role: owner.role,
    });

    return res.status(201).json({
      ok: true,
      token,
      expiresAt,
      admin: sanitizeAdminUser(owner),
    });
  });

  app.post('/api/admin/login', (req, res) => {
    const rate = adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({ error: 'Too many admin login attempts. Slow down.' });
    }

    const passcode = String(req.body?.passcode || '');
    const requestedEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!passcode) {
      return res.status(400).json({ error: 'Admin passcode is required.' });
    }

    const envSecret = process.env.JAHID_X_ADMIN_SECRET?.trim();
    let validPasscode = false;

    if (envSecret) {
      validPasscode = timingSafeCompareStrings(passcode, envSecret);
    } else if (adminAuthRecord) {
      validPasscode = verifyAdminPasscode(passcode, adminAuthRecord);
    } else {
      return res.status(403).json({
        error: 'Admin passcode has not been initialized yet. Complete first-run setup first.',
      });
    }

    if (!validPasscode) {
      return res.status(401).json({ error: 'Invalid admin email or passcode.' });
    }

    const targetEmail = requestedEmail || adminAuthRecord?.claimedBy || OWNER_ADMIN_EMAIL;
    const adminUser = adminUsers.find(
      (u) =>
        u.email.toLowerCase() === targetEmail &&
        u.status === 'active' &&
        u.role === 'super_admin'
    );

    if (!adminUser) {
      return res.status(403).json({
        error: `Account "${targetEmail}" is not authorized as an active super_admin.`,
      });
    }

    adminUser.lastActiveAt = new Date().toISOString();
    writeJsonStore(ADMIN_USERS_FILE, adminUsers);

    const sid = `adm_${crypto.randomBytes(8).toString('hex')}`;
    const { token, expiresAt } = createAdminSessionToken({
      sid,
      uid: adminUser.id,
      email: adminUser.email,
      role: adminUser.role,
    });

    return res.json({
      ok: true,
      token,
      expiresAt,
      admin: sanitizeAdminUser(adminUser),
    });
  });

  app.post('/api/admin/google-login', async (req, res) => {
    const rate = adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({ error: 'Too many admin sign-in attempts.' });
    }

    const idToken = String(req.body?.idToken || '').trim();
    if (!idToken) {
      return res.status(400).json({ error: 'Firebase Google ID token is required.' });
    }

    const verified = await verifyFirebaseGoogleIdToken(idToken, firebaseProjectId);
    if (!verified.ok) {
      return res.status(401).json({ error: verified.error });
    }

    const matchedAdmin = adminUsers.find(
      (u) => u.email.toLowerCase() === verified.email.toLowerCase()
    );

    if (!matchedAdmin || matchedAdmin.status !== 'active' || matchedAdmin.role !== 'super_admin') {
      return res.status(403).json({
        error: `Account ${verified.email} is not authorized as an active super_admin.`,
      });
    }

    matchedAdmin.lastActiveAt = new Date().toISOString();
    writeJsonStore(ADMIN_USERS_FILE, adminUsers);

    const sid = `adm_${crypto.randomBytes(8).toString('hex')}`;
    const { token, expiresAt } = createAdminSessionToken({
      sid,
      uid: matchedAdmin.id,
      email: matchedAdmin.email,
      role: matchedAdmin.role,
    });

    return res.json({
      ok: true,
      token,
      expiresAt,
      admin: sanitizeAdminUser(matchedAdmin),
    });
  });

  app.get('/api/admin/overview', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const settledVolume = ledger.reduce((sum, item) => {
      const n = Number(item.amount);
      return Number.isFinite(n) ? sum + n : sum;
    }, 0);

    return res.json({
      me: sanitizeAdminUser(authCheck.user),
      settings: adminSettings,
      stats: {
        totalUsers: adminUsers.length,
        activeUsers: adminUsers.filter((u) => u.status === 'active').length,
        activeKeys: merchantKeys.filter((k) => k.status === 'active').length,
        revokedKeys: merchantKeys.filter((k) => k.status === 'revoked').length,
        activeDomains: domainWhitelist.filter((d) => d.status === 'active').length,
        totalVerifiedOrders: ledger.length,
        deliveredCallbacks: ledger.filter((r) => r.callbackStatus === 'delivered').length,
        settledVolume: settledVolume.toFixed(2),
        totalRequests: requestLogs.length,
        blockedRequests: requestLogs.filter((r) => r.outcome === 'blocked').length,
        activeSessions: paymentSessions.filter(
          (s) => new Date(s.expiresAt).getTime() > Date.now()
        ).length,
      },
      users: adminUsers.map(sanitizeAdminUser),
      keys: merchantKeys.map(sanitizeMerchantKey),
      whitelist: domainWhitelist,
      payments: ledger,
      sessions: paymentSessions.slice(0, 100).map(({ sessionToken, ...rest }) => ({
        ...rest,
        sessionTokenMasked: maskHexIdentifier(sessionToken, 12, 8),
        verifiedInLedger: ledger.some(
          (r) => r.uniqueId.trim().toLowerCase() === rest.uniqueId.trim().toLowerCase()
        ),
      })),
      requestLogs: requestLogs.slice(0, 200),
      callbackLogs: demoCallbacks.slice(0, 50),
    });
  });

  app.delete('/api/admin/requests', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;
    requestLogs = [];
    writeJsonStore(REQUEST_LOGS_FILE, requestLogs);
    return res.json({ ok: true });
  });

  app.post('/api/admin/users', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = String(req.body?.role || 'merchant') as AdminUserRole;
    const status = String(req.body?.status || 'active') as AdminUserStatus;
    const merchantName = String(req.body?.merchantName || '').trim();
    const receiverBscAddress = String(req.body?.receiverBscAddress || '').trim();
    const rawDefaultDomain = String(req.body?.defaultMerchantDomain || '').trim();
    const rawPassword = String(req.body?.password || '');

    if (!name || name.length < 2 || name.length > 80) {
      return res.status(400).json({ error: 'Name must be 2-80 characters.' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (!['super_admin', 'merchant', 'viewer'].includes(role)) {
      return res.status(400).json({ error: 'Invalid user role.' });
    }
    if (!['active', 'suspended'].includes(status)) {
      return res.status(400).json({ error: 'Invalid user status.' });
    }
    if (merchantName && (merchantName.length < 2 || merchantName.length > 80)) {
      return res.status(400).json({ error: 'Merchant Name must be 2-80 characters.' });
    }
    if (receiverBscAddress && !isValidBscAddress(receiverBscAddress)) {
      return res.status(400).json({ error: 'Receiver BSC address must be a valid 42-char 0x address.' });
    }

    let cleanDomain: string | undefined;
    if (rawDefaultDomain) {
      const domCheck = sanitizeDomain(rawDefaultDomain);
      if (!domCheck.ok) {
        return res.status(400).json({ error: domCheck.error });
      }
      cleanDomain = domCheck.domain;
    }

    let pwFields: { passwordSalt?: string; passwordHash?: string } = {};
    if (rawPassword) {
      if (rawPassword.length < 8 || rawPassword.length > 128) {
        return res.status(400).json({ error: 'Portal password must be 8-128 characters.' });
      }
      const hashed = hashAdminPasscode(rawPassword);
      pwFields = { passwordSalt: hashed.salt, passwordHash: hashed.hash };
    }

    if (adminUsers.some((u) => u.email.toLowerCase() === email)) {
      return res.status(409).json({ error: `User ${email} already exists.` });
    }

    const newUser: AdminUserRecord = {
      id: `usr_${crypto.randomBytes(6).toString('hex')}`,
      name,
      email,
      role,
      status,
      merchantName: merchantName || name,
      receiverBscAddress: receiverBscAddress || undefined,
      defaultMerchantDomain: cleanDomain,
      ...pwFields,
      createdAt: new Date().toISOString(),
    };
    adminUsers = [newUser, ...adminUsers];
    writeJsonStore(ADMIN_USERS_FILE, adminUsers);
    return res.status(201).json({ user: sanitizeAdminUser(newUser) });
  });

  app.patch('/api/admin/users/:id', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const target = adminUsers.find((u) => u.id === req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const nextRole = req.body?.role !== undefined ? (String(req.body.role) as AdminUserRole) : target.role;
    const nextStatus =
      req.body?.status !== undefined ? (String(req.body.status) as AdminUserStatus) : target.status;
    const nextName =
      req.body?.name !== undefined ? String(req.body.name).trim() : target.name;

    if (!['super_admin', 'merchant', 'viewer'].includes(nextRole)) {
      return res.status(400).json({ error: 'Invalid user role.' });
    }
    if (!['active', 'suspended'].includes(nextStatus)) {
      return res.status(400).json({ error: 'Invalid user status.' });
    }
    if (!nextName || nextName.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters.' });
    }

    if (req.body?.merchantName !== undefined) {
      const mn = String(req.body.merchantName).trim();
      if (mn && (mn.length < 2 || mn.length > 80)) {
        return res.status(400).json({ error: 'Merchant Name must be 2-80 characters.' });
      }
      target.merchantName = mn || undefined;
    }

    if (req.body?.receiverBscAddress !== undefined) {
      const addr = String(req.body.receiverBscAddress).trim();
      if (addr && !isValidBscAddress(addr)) {
        return res.status(400).json({ error: 'Receiver BSC address must be a valid 42-char 0x address.' });
      }
      target.receiverBscAddress = addr || undefined;
    }

    if (req.body?.defaultMerchantDomain !== undefined) {
      const rawDom = String(req.body.defaultMerchantDomain).trim();
      if (rawDom) {
        const domCheck = sanitizeDomain(rawDom);
        if (!domCheck.ok) {
          return res.status(400).json({ error: domCheck.error });
        }
        target.defaultMerchantDomain = domCheck.domain;
      } else {
        target.defaultMerchantDomain = undefined;
      }
    }

    if (req.body?.password !== undefined && String(req.body.password).length > 0) {
      const pw = String(req.body.password);
      if (pw.length < 8 || pw.length > 128) {
        return res.status(400).json({ error: 'Password must be 8-128 characters.' });
      }
      const hashed = hashAdminPasscode(pw);
      target.passwordSalt = hashed.salt;
      target.passwordHash = hashed.hash;
    }

    const otherActiveAdmins = adminUsers.filter(
      (u) => u.id !== target.id && u.role === 'super_admin' && u.status === 'active'
    );
    if (
      target.role === 'super_admin' &&
      target.status === 'active' &&
      (nextRole !== 'super_admin' || nextStatus !== 'active') &&
      otherActiveAdmins.length === 0
    ) {
      return res.status(400).json({
        error: 'Cannot suspend or demote the last active super_admin account.',
      });
    }

    target.name = nextName;
    target.role = nextRole;
    target.status = nextStatus;
    writeJsonStore(ADMIN_USERS_FILE, adminUsers);
    return res.json({ user: sanitizeAdminUser(target) });
  });

  app.delete('/api/admin/users/:id', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const target = adminUsers.find((u) => u.id === req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const otherActiveAdmins = adminUsers.filter(
      (u) => u.id !== target.id && u.role === 'super_admin' && u.status === 'active'
    );
    if (target.role === 'super_admin' && target.status === 'active' && otherActiveAdmins.length === 0) {
      return res.status(400).json({
        error: 'Cannot delete the last active super_admin account.',
      });
    }

    adminUsers = adminUsers.filter((u) => u.id !== target.id);
    writeJsonStore(ADMIN_USERS_FILE, adminUsers);

    // Revoke any keys owned by the deleted user
    let keysChanged = false;
    merchantKeys = merchantKeys.map((k) => {
      if (k.userId === target.id && k.status === 'active') {
        keysChanged = true;
        return { ...k, status: 'revoked' };
      }
      return k;
    });
    if (keysChanged) {
      writeJsonStore(MERCHANT_KEYS_FILE, merchantKeys);
    }

    return res.json({ ok: true });
  });

  app.post('/api/admin/keys', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const label = String(req.body?.label || '').trim();
    const userId = String(req.body?.userId || '').trim();
    const rawAllowedDomain = String(req.body?.allowedDomain || '').trim();

    if (!label || label.length < 2 || label.length > 80) {
      return res.status(400).json({ error: 'Key label must be 2-80 characters.' });
    }

    const owner = adminUsers.find((u) => u.id === userId);
    if (!owner) {
      return res.status(404).json({ error: 'Selected user does not exist.' });
    }
    if (owner.status !== 'active') {
      return res.status(400).json({ error: 'Cannot issue a key to a suspended user.' });
    }

    let allowedDomain: string | undefined;
    if (rawAllowedDomain) {
      const domCheck = normalizeWhitelistDomain(rawAllowedDomain);
      if (!domCheck.ok) {
        return res.status(400).json({ error: domCheck.error });
      }
      allowedDomain = domCheck.domain;
    }

    const generated = generateMerchantApiKey();
    const keyRecord: MerchantKeyRecord = {
      id: `key_${crypto.randomBytes(6).toString('hex')}`,
      label,
      userId: owner.id,
      userEmail: owner.email,
      keyPrefix: generated.keyPrefix,
      keyMasked: generated.keyMasked,
      keyHash: generated.keyHash,
      allowedDomain,
      status: 'active',
      usageCount: 0,
      createdAt: new Date().toISOString(),
    };

    merchantKeys = [keyRecord, ...merchantKeys];
    writeJsonStore(MERCHANT_KEYS_FILE, merchantKeys);

    return res.status(201).json({
      key: sanitizeMerchantKey(keyRecord),
      plainKey: generated.plainKey,
    });
  });

  app.patch('/api/admin/keys/:id', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const target = merchantKeys.find((k) => k.id === req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'Merchant key not found.' });
    }

    if (req.body?.status !== undefined) {
      const st = String(req.body.status);
      if (st !== 'active' && st !== 'revoked') {
        return res.status(400).json({ error: 'Key status must be active or revoked.' });
      }
      target.status = st;
    }
    if (req.body?.label !== undefined) {
      const lbl = String(req.body.label).trim();
      if (!lbl || lbl.length < 2) {
        return res.status(400).json({ error: 'Key label must be at least 2 characters.' });
      }
      target.label = lbl;
    }

    writeJsonStore(MERCHANT_KEYS_FILE, merchantKeys);
    return res.json({ key: sanitizeMerchantKey(target) });
  });

  app.delete('/api/admin/keys/:id', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const exists = merchantKeys.some((k) => k.id === req.params.id);
    if (!exists) {
      return res.status(404).json({ error: 'Merchant key not found.' });
    }
    merchantKeys = merchantKeys.filter((k) => k.id !== req.params.id);
    writeJsonStore(MERCHANT_KEYS_FILE, merchantKeys);
    return res.json({ ok: true });
  });

  app.post('/api/admin/whitelist', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const rawDomain = String(req.body?.domain || '').trim();
    const notes = String(req.body?.notes || '').trim().slice(0, 140);
    const parsed = normalizeWhitelistDomain(rawDomain);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }

    const allowSubdomains =
      typeof req.body?.allowSubdomains === 'boolean'
        ? req.body.allowSubdomains || parsed.allowSubdomains
        : parsed.allowSubdomains;

    if (domainWhitelist.some((d) => d.domain.toLowerCase() === parsed.domain.toLowerCase())) {
      return res.status(409).json({
        error: `Domain ${parsed.domain} is already in the redirect whitelist.`,
      });
    }

    const entry: RedirectWhitelistEntry = {
      id: `wl_${crypto.randomBytes(6).toString('hex')}`,
      domain: parsed.domain,
      allowSubdomains,
      status: 'active',
      notes: notes || undefined,
      addedBy: authCheck.user.email,
      createdAt: new Date().toISOString(),
    };
    domainWhitelist = [entry, ...domainWhitelist];
    writeJsonStore(DOMAIN_WHITELIST_FILE, domainWhitelist);
    return res.status(201).json({ entry });
  });

  app.patch('/api/admin/whitelist/:id', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const target = domainWhitelist.find((d) => d.id === req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'Whitelist domain entry not found.' });
    }

    if (req.body?.status !== undefined) {
      const st = String(req.body.status);
      if (st !== 'active' && st !== 'disabled') {
        return res.status(400).json({ error: 'Status must be active or disabled.' });
      }
      target.status = st;
    }
    if (typeof req.body?.allowSubdomains === 'boolean') {
      target.allowSubdomains = req.body.allowSubdomains;
    }
    if (req.body?.notes !== undefined) {
      target.notes = String(req.body.notes).trim().slice(0, 140) || undefined;
    }

    writeJsonStore(DOMAIN_WHITELIST_FILE, domainWhitelist);
    return res.json({ entry: target });
  });

  app.delete('/api/admin/whitelist/:id', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    const exists = domainWhitelist.some((d) => d.id === req.params.id);
    if (!exists) {
      return res.status(404).json({ error: 'Whitelist domain entry not found.' });
    }
    domainWhitelist = domainWhitelist.filter((d) => d.id !== req.params.id);
    writeJsonStore(DOMAIN_WHITELIST_FILE, domainWhitelist);
    return res.json({ ok: true });
  });

  app.patch('/api/admin/settings', (req, res) => {
    const authCheck = requireAdminAuth(req, res);
    if (!authCheck.ok) return;

    if (typeof req.body?.enforceRedirectWhitelist === 'boolean') {
      adminSettings.enforceRedirectWhitelist = req.body.enforceRedirectWhitelist;
    }
    if (typeof req.body?.requireMerchantKey === 'boolean') {
      adminSettings.requireMerchantKey = req.body.requireMerchantKey;
    }
    adminSettings.updatedAt = new Date().toISOString();
    writeJsonStore(ADMIN_SETTINGS_FILE, adminSettings);

    return res.json({ settings: adminSettings });
  });

  // ==================== MERCHANT PORTAL APIS (/merchant) ====================

  app.post('/api/merchant-auth/login', (req, res) => {
    const rate = adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({ error: 'Too many sign-in attempts. Wait before retrying.' });
    }

    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Registered email and password are required.' });
    }

    const user = adminUsers.find((u) => u.email.toLowerCase() === email);
    if (!user || user.status !== 'active') {
      return res.status(401).json({
        error: 'Invalid credentials or account not registered by Admin.',
      });
    }

    if (!user.passwordHash || !user.passwordSalt) {
      return res.status(401).json({
        error: 'No portal password is set for this account yet. Ask Admin to set one or sign in with Google.',
      });
    }

    if (!verifyAdminPasscode(password, { salt: user.passwordSalt, hash: user.passwordHash })) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    user.lastActiveAt = new Date().toISOString();
    writeJsonStore(ADMIN_USERS_FILE, adminUsers);

    const sid = `mrc_${crypto.randomBytes(8).toString('hex')}`;
    const { token, expiresAt } = createMerchantPortalToken({
      sid,
      uid: user.id,
      email: user.email,
      role: user.role,
    });

    return res.json({
      ok: true,
      token,
      expiresAt,
      user: sanitizeAdminUser(user),
    });
  });

  app.post('/api/merchant-auth/google-login', async (req, res) => {
    const rate = adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({ error: 'Too many sign-in attempts.' });
    }

    const idToken = String(req.body?.idToken || '').trim();
    if (!idToken) {
      return res.status(400).json({ error: 'Firebase Google ID token is required.' });
    }

    const verified = await verifyFirebaseGoogleIdToken(idToken, firebaseProjectId);
    if (!verified.ok) {
      return res.status(401).json({ error: verified.error });
    }

    const user = adminUsers.find((u) => u.email.toLowerCase() === verified.email.toLowerCase());
    if (!user || user.status !== 'active') {
      return res.status(403).json({
        error: `Account ${verified.email} must be registered and active in Admin Console first.`,
      });
    }

    user.lastActiveAt = new Date().toISOString();
    writeJsonStore(ADMIN_USERS_FILE, adminUsers);

    const sid = `mrc_${crypto.randomBytes(8).toString('hex')}`;
    const { token, expiresAt } = createMerchantPortalToken({
      sid,
      uid: user.id,
      email: user.email,
      role: user.role,
    });

    return res.json({
      ok: true,
      token,
      expiresAt,
      user: sanitizeAdminUser(user),
    });
  });

  app.get('/api/merchant-portal/overview', (req, res) => {
    const authCheck = requireMerchantPortalAuth(req, res);
    if (!authCheck.ok) return;

    const me = authCheck.user;
    const myDomain = me.defaultMerchantDomain?.toLowerCase() || '';
    const isSharedSandbox = myDomain === 'demo.local';

    const myKeys = merchantKeys.filter((k) => k.userId === me.id).map(sanitizeMerchantKey);
    const mySessions = paymentSessions.filter(
      (s) =>
        s.createdByUserId === me.id ||
        (!isSharedSandbox && myDomain && s.merchantDomain.toLowerCase() === myDomain)
    );
    const mySessionIds = new Set(mySessions.map((s) => s.uniqueId.toLowerCase()));
    const myPayments = ledger.filter(
      (p) =>
        p.createdByUserId === me.id ||
        mySessionIds.has(p.uniqueId.toLowerCase()) ||
        (!isSharedSandbox && myDomain && p.merchantDomain.toLowerCase() === myDomain)
    );

    const settledVolume = myPayments.reduce((sum, item) => {
      const n = Number(item.amount);
      return Number.isFinite(n) ? sum + n : sum;
    }, 0);

    return res.json({
      me: sanitizeAdminUser(me),
      googleSignInEnabled: Boolean(firebaseProjectId),
      domainWhitelisted: myDomain ? isHostWhitelisted(myDomain, domainWhitelist) : false,
      stats: {
        activeKeys: myKeys.filter((k) => k.status === 'active').length,
        totalVerifiedOrders: myPayments.length,
        settledVolume: settledVolume.toFixed(2),
        activeSessions: mySessions.filter((s) => new Date(s.expiresAt).getTime() > Date.now()).length,
      },
      keys: myKeys,
      payments: myPayments,
      sessions: mySessions.slice(0, 50).map((s) => ({
        sid: s.sid,
        uniqueId: s.uniqueId,
        receiverAddress: s.receiverAddress,
        amount: s.amount,
        token: s.token,
        merchantName: s.merchantName,
        merchantDomain: s.merchantDomain,
        payUrl: `/pay/s/${encodeURIComponent(s.sessionToken)}`,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        verifiedInLedger: ledger.some(
          (r) => r.uniqueId.trim().toLowerCase() === s.uniqueId.trim().toLowerCase()
        ),
      })),
    });
  });

  app.patch('/api/merchant-portal/profile', (req, res) => {
    const authCheck = requireMerchantPortalAuth(req, res);
    if (!authCheck.ok) return;

    const me = authCheck.user;
    const nextMerchantName =
      req.body?.merchantName !== undefined ? String(req.body.merchantName).trim() : me.merchantName;
    const nextName = req.body?.name !== undefined ? String(req.body.name).trim() : me.name;

    if (!nextName || nextName.length < 2 || nextName.length > 80) {
      return res.status(400).json({ error: 'Display name must be 2-80 characters.' });
    }
    if (!nextMerchantName || nextMerchantName.length < 2 || nextMerchantName.length > 80) {
      return res.status(400).json({ error: 'Merchant Name must be 2-80 characters.' });
    }

    if (req.body?.receiverBscAddress !== undefined) {
      const addr = String(req.body.receiverBscAddress).trim();
      if (addr && !isValidBscAddress(addr)) {
        return res.status(400).json({
          error: 'Receiver BSC (BEP-20) wallet must be a valid 42-char 0x address.',
        });
      }
      me.receiverBscAddress = addr || undefined;
    }

    if (req.body?.defaultMerchantDomain !== undefined) {
      const rawDom = String(req.body.defaultMerchantDomain).trim();
      if (rawDom) {
        const domCheck = sanitizeDomain(rawDom);
        if (!domCheck.ok) {
          return res.status(400).json({ error: domCheck.error });
        }
        me.defaultMerchantDomain = domCheck.domain;
      } else {
        me.defaultMerchantDomain = undefined;
      }
    }

    if (req.body?.newPassword !== undefined && String(req.body.newPassword).length > 0) {
      const pw = String(req.body.newPassword);
      if (pw.length < 8 || pw.length > 128) {
        return res.status(400).json({ error: 'New password must be 8-128 characters.' });
      }
      const hashed = hashAdminPasscode(pw);
      me.passwordSalt = hashed.salt;
      me.passwordHash = hashed.hash;
    }

    me.name = nextName;
    me.merchantName = nextMerchantName;
    me.lastActiveAt = new Date().toISOString();
    writeJsonStore(ADMIN_USERS_FILE, adminUsers);

    // Sync pending checkout sessions created by this merchant so active links show new Merchant Name
    let sessionsUpdated = false;
    paymentSessions = paymentSessions.map((s) => {
      if (s.createdByUserId === me.id) {
        sessionsUpdated = true;
        return { ...s, merchantName: nextMerchantName };
      }
      return s;
    });
    if (sessionsUpdated) {
      writeJsonStore(PAYMENT_SESSIONS_FILE, paymentSessions);
    }

    return res.json({ user: sanitizeAdminUser(me) });
  });

  app.post('/api/merchant-portal/keys', (req, res) => {
    const authCheck = requireMerchantPortalAuth(req, res);
    if (!authCheck.ok) return;

    const me = authCheck.user;
    if (me.role === 'viewer') {
      return res.status(403).json({ error: 'Viewer accounts cannot issue Merchant API keys.' });
    }

    const label = String(req.body?.label || '').trim();
    const rawDomain = String(req.body?.allowedDomain || me.defaultMerchantDomain || '').trim();
    if (!label || label.length < 2 || label.length > 80) {
      return res.status(400).json({ error: 'Key label must be 2-80 characters.' });
    }

    let allowedDomain: string | undefined;
    if (rawDomain) {
      const domCheck = normalizeWhitelistDomain(rawDomain);
      if (!domCheck.ok) {
        return res.status(400).json({ error: domCheck.error });
      }
      allowedDomain = domCheck.domain;
    }

    const generated = generateMerchantApiKey();
    const keyRecord: MerchantKeyRecord = {
      id: `key_${crypto.randomBytes(6).toString('hex')}`,
      label,
      userId: me.id,
      userEmail: me.email,
      keyPrefix: generated.keyPrefix,
      keyMasked: generated.keyMasked,
      keyHash: generated.keyHash,
      allowedDomain,
      status: 'active',
      usageCount: 0,
      createdAt: new Date().toISOString(),
    };

    merchantKeys = [keyRecord, ...merchantKeys];
    writeJsonStore(MERCHANT_KEYS_FILE, merchantKeys);

    return res.status(201).json({
      key: sanitizeMerchantKey(keyRecord),
      plainKey: generated.plainKey,
    });
  });

  app.patch('/api/merchant-portal/keys/:id', (req, res) => {
    const authCheck = requireMerchantPortalAuth(req, res);
    if (!authCheck.ok) return;

    const key = merchantKeys.find((k) => k.id === req.params.id && k.userId === authCheck.user.id);
    if (!key) {
      return res.status(404).json({ error: 'Merchant key not found for your account.' });
    }
    const nextStatus = String(req.body?.status || 'revoked');
    if (nextStatus !== 'revoked') {
      return res.status(400).json({ error: 'Merchants can revoke keys; contact Admin to restore.' });
    }
    key.status = 'revoked';
    writeJsonStore(MERCHANT_KEYS_FILE, merchantKeys);
    return res.json({ key: sanitizeMerchantKey(key) });
  });

  app.post('/api/merchant-portal/orders', (req, res) => {
    const authCheck = requireMerchantPortalAuth(req, res);
    if (!authCheck.ok) return;

    const me = authCheck.user;
    const uniqueId = String(req.body?.uniqueId || '').trim();
    const amountRaw = String(req.body?.amount || '').trim();
    const token = String(req.body?.token || 'USDT (BEP-20)').trim();
    const receiverAddress = String(
      req.body?.receiverAddress || me.receiverBscAddress || DEMO_RECEIVER_ADDRESS
    ).trim();
    const rawDomain = String(
      req.body?.merchantDomain || me.defaultMerchantDomain || 'demo.local'
    ).trim();
    const rawCb = String(req.body?.callbackUrl || '').trim();
    const rawRet = String(req.body?.returnUrl || '').trim();

    if (!uniqueId || !/^[a-zA-Z0-9_-]{2,64}$/.test(uniqueId)) {
      return res.status(400).json({ error: 'Order ID must be 2-64 alphanumeric/dash characters.' });
    }
    const amountNum = Number(amountRaw);
    if (!amountRaw || !Number.isFinite(amountNum) || amountNum <= 0) {
      return res.status(400).json({ error: 'Enter a valid positive amount.' });
    }
    if (!isValidBscAddress(receiverAddress)) {
      return res.status(400).json({ error: 'Enter a valid 42-char 0x BSC receiver address.' });
    }
    const domCheck = sanitizeDomain(rawDomain);
    if (!domCheck.ok) {
      return res.status(400).json({ error: domCheck.error });
    }
    const cbCheck = validateCallbackUrl(rawCb);
    if (!cbCheck.ok) {
      return res.status(400).json({ error: cbCheck.error });
    }
    const retCheck = validateCallbackUrl(rawRet);
    if (!retCheck.ok) {
      return res.status(400).json({ error: retCheck.error });
    }

    if (adminSettings.enforceRedirectWhitelist && !isHostWhitelisted(domCheck.domain, domainWhitelist)) {
      return res.status(403).json({
        error: `Domain "${domCheck.domain}" must be approved in Admin Domain Whitelist first.`,
      });
    }
    if (ledger.some((r) => r.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase())) {
      return res.status(409).json({ error: `Order ${uniqueId} is already verified in the ledger.` });
    }

    const sid = `ses_${crypto.randomBytes(8).toString('hex')}`;
    const { token: sessionToken, expiresAt } = createSignedSessionToken({ sid, uid: uniqueId }, 3600);
    const merchantName = me.merchantName || me.name || domCheck.domain;

    const sessionRecord: PaymentSessionRecord = {
      sid,
      uniqueId,
      receiverAddress,
      amount: amountNum.toFixed(2),
      token: token || 'USDT (BEP-20)',
      merchantName,
      merchantDomain: domCheck.domain,
      callbackUrl: cbCheck.url || undefined,
      returnUrl: retCheck.url || undefined,
      createdByUserId: me.id,
      isDemo: domCheck.domain === 'demo.local',
      sessionToken,
      createdAt: new Date().toISOString(),
      expiresAt,
    };

    paymentSessions = [sessionRecord, ...paymentSessions.filter((s) => s.uniqueId !== uniqueId)].slice(
      0,
      500
    );
    writeJsonStore(PAYMENT_SESSIONS_FILE, paymentSessions);

    return res.status(201).json({
      ok: true,
      pay_url: `/pay/s/${encodeURIComponent(sessionToken)}`,
      expires_at: expiresAt,
      merchantName,
    });
  });

  // ==================== MERCHANT CHECKOUT SESSION CREATE ====================

  const verifyMerchantKeyForRequest = (
    req: express.Request,
    merchantDomain: string,
    isSandboxDemoRequest: boolean
  ): { ok: true; userId?: string } | { ok: false; status: number; error: string } => {
    const bearer = extractBearerToken(req);
    const envMerchantKey = process.env.JAHID_X_MERCHANT_KEY?.trim();

    if (bearer) {
      if (envMerchantKey && timingSafeCompareStrings(bearer, envMerchantKey)) {
        return { ok: true };
      }
      const hashed = hashMerchantApiKey(bearer);
      const keyRecord = merchantKeys.find((k) => constantTimeHashMatch(k.keyHash, hashed));
      if (!keyRecord || keyRecord.status !== 'active') {
        return {
          ok: false,
          status: 401,
          error: 'Unauthorized: Merchant API key is invalid or revoked.',
        };
      }
      const keyOwner = adminUsers.find((u) => u.id === keyRecord.userId);
      if (keyOwner && keyOwner.status !== 'active') {
        return {
          ok: false,
          status: 401,
          error: 'Unauthorized: Merchant user account is suspended.',
        };
      }
      if (
        keyRecord.allowedDomain &&
        merchantDomain.toLowerCase() !== keyRecord.allowedDomain.toLowerCase() &&
        !merchantDomain.toLowerCase().endsWith(`.${keyRecord.allowedDomain.toLowerCase()}`)
      ) {
        return {
          ok: false,
          status: 403,
          error: `Merchant API key is restricted to ${keyRecord.allowedDomain}.`,
        };
      }
      keyRecord.usageCount += 1;
      keyRecord.lastUsedAt = new Date().toISOString();
      writeJsonStore(MERCHANT_KEYS_FILE, merchantKeys);
      return { ok: true, userId: keyRecord.userId };
    }

    if (isSandboxDemoRequest) {
      return { ok: true };
    }

    if (adminSettings.requireMerchantKey || Boolean(envMerchantKey)) {
      return {
        ok: false,
        status: 401,
        error: 'Unauthorized: active Merchant Bearer API key required.',
      };
    }

    return { ok: true };
  };

  // Merchant-initiated Checkout Session Create (Server -> Vercel Gateway -> Signed pay_url)
  const handleCreatePaymentSession = (req: express.Request, res: express.Response) => {
    const ip = getClientIp(req);
    const rate = createRateLimiter.check(ip);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({ error: 'Too many payment creation requests. Slow down.' });
    }

    const uniqueId = String(req.body?.unique_id || req.body?.uniqueId || '').trim();
    const receiverAddress = String(
      req.body?.receiver_bsc_address || req.body?.receiverAddress || ''
    ).trim();
    const amountRaw = String(req.body?.amount || '').trim();
    const token = String(req.body?.token || 'USDT (BEP-20)').trim();
    const rawDomain = String(
      req.body?.merchant_domain || req.body?.merchantDomain || 'merchant.app'
    ).trim();
    const merchantName = String(
      req.body?.merchant_name || req.body?.merchantName || rawDomain || 'Merchant Store'
    ).trim();
    const rawCallbackUrl = String(req.body?.callback_url || req.body?.callbackUrl || '').trim();
    const rawReturnUrl = String(req.body?.return_url || req.body?.returnUrl || '').trim();
    const isDemo = Boolean(req.body?.is_demo) || rawDomain.toLowerCase() === 'demo.local';

    if (!uniqueId || !/^[a-zA-Z0-9_-]{2,64}$/.test(uniqueId)) {
      return res.status(400).json({
        error: 'unique_id must be 2-64 alphanumeric, dash, or underscore characters.',
      });
    }
    if (!isValidBscAddress(receiverAddress)) {
      return res.status(400).json({
        error: 'receiver_bsc_address must be a valid 42-character 0x BEP-20 address.',
      });
    }
    const amountNum = Number(amountRaw);
    if (!amountRaw || !Number.isFinite(amountNum) || amountNum <= 0) {
      return res.status(400).json({ error: 'amount must be a positive number.' });
    }

    const domainCheck = sanitizeDomain(rawDomain);
    if (!domainCheck.ok) {
      return res.status(400).json({ error: domainCheck.error });
    }

    const cbCheck = validateCallbackUrl(rawCallbackUrl);
    if (!cbCheck.ok) {
      return res.status(400).json({ error: cbCheck.error });
    }
    const retCheck = validateCallbackUrl(rawReturnUrl);
    if (!retCheck.ok) {
      return res.status(400).json({ error: retCheck.error });
    }

    const isSandboxDemoRequest =
      Boolean(req.body?.sandboxSimulator) &&
      isDemo &&
      (!cbCheck.url || cbCheck.isInternalSandbox);

    const keyAuth = verifyMerchantKeyForRequest(req, domainCheck.domain, isSandboxDemoRequest);
    if (!keyAuth.ok) {
      return res.status(keyAuth.status).json({ error: keyAuth.error });
    }

    if (adminSettings.enforceRedirectWhitelist) {
      if (!isHostWhitelisted(domainCheck.domain, domainWhitelist)) {
        return res.status(403).json({
          error: `Merchant domain "${domainCheck.domain}" is not in the Redirect Domain Whitelist.`,
        });
      }
      if (cbCheck.url && !isHostWhitelisted(cbCheck.url, domainWhitelist, { allowInternalDemoPath: true })) {
        const host = extractHostnameFromTarget(cbCheck.url) || cbCheck.url;
        return res.status(403).json({
          error: `Callback host "${host}" is not approved in the Redirect Domain Whitelist.`,
        });
      }
      if (retCheck.url && !isHostWhitelisted(retCheck.url, domainWhitelist)) {
        const host = extractHostnameFromTarget(retCheck.url) || retCheck.url;
        return res.status(403).json({
          error: `Return URL host "${host}" is not approved in the Redirect Domain Whitelist.`,
        });
      }
    }

    const alreadyVerified = ledger.some(
      (r) => r.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase()
    );
    if (alreadyVerified) {
      return res.status(409).json({
        error: `Order ${uniqueId} is already verified and locked against replay.`,
      });
    }

    const sid = `ses_${crypto.randomBytes(8).toString('hex')}`;
    const { token: sessionToken, expiresAt } = createSignedSessionToken({ sid, uid: uniqueId }, 3600);

    const keyOwnerUser = keyAuth.userId
      ? adminUsers.find((u) => u.id === keyAuth.userId)
      : adminUsers.find(
          (u) => u.defaultMerchantDomain?.toLowerCase() === domainCheck.domain.toLowerCase()
        );
    const resolvedMerchantName =
      String(req.body?.merchant_name || req.body?.merchantName || '').trim() ||
      keyOwnerUser?.merchantName ||
      domainCheck.domain;

    const sessionRecord: PaymentSessionRecord = {
      sid,
      uniqueId,
      receiverAddress,
      amount: amountNum.toFixed(2),
      token: token || 'USDT (BEP-20)',
      merchantName: resolvedMerchantName,
      merchantDomain: domainCheck.domain,
      callbackUrl: cbCheck.url || undefined,
      returnUrl: retCheck.url || undefined,
      createdByUserId: keyAuth.userId || keyOwnerUser?.id,
      isDemo,
      sessionToken,
      createdAt: new Date().toISOString(),
      expiresAt,
    };

    paymentSessions = [sessionRecord, ...paymentSessions.filter((s) => s.uniqueId !== uniqueId)].slice(
      0,
      500
    );
    writeJsonStore(PAYMENT_SESSIONS_FILE, paymentSessions);

    const payPath = `/pay/s/${encodeURIComponent(sessionToken)}`;
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
    const fullPayUrl = `${proto}://${host}${payPath}`;

    return res.status(201).json({
      ok: true,
      engine: 'JAHID-X API v2',
      session_token: sessionToken,
      unique_id: uniqueId,
      pay_url: payPath,
      full_pay_url: fullPayUrl,
      expires_at: expiresAt,
    });
  };

  app.post('/api/payments/create', handleCreatePaymentSession);
  app.post('/api/v2/orders/create', handleCreatePaymentSession);

  // Resolve a Signed Checkout Session Token (/pay/s/:token) — omits private callback_url from public checkout browser
  app.post('/api/payments/session', (req, res) => {
    const rate = readRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return res.status(429).json({ error: 'Rate limit exceeded.' });
    }

    const sessionToken = String(req.body?.sessionToken || '').trim();
    const verified = verifySignedSessionToken(sessionToken);
    if (!verified.ok) {
      return res.status(401).json({ error: verified.error });
    }

    const session = paymentSessions.find((s) => s.sid === verified.claims.sid);
    if (!session) {
      return res.status(404).json({
        error: 'Payment session not found or server restarted. Create a new checkout link.',
      });
    }

    const existingOrder = ledger.find(
      (r) => r.uniqueId.trim().toLowerCase() === session.uniqueId.trim().toLowerCase()
    );

    const invoice: MerchantInvoice = {
      unique_id: session.uniqueId,
      receiver_bsc_address: session.receiverAddress,
      amount: session.amount,
      token: session.token,
      merchant_name: session.merchantName,
      merchant_domain: session.merchantDomain,
      return_url: session.returnUrl,
      session_token: sessionToken,
      expires_at: session.expiresAt,
      is_demo: session.isDemo,
      already_verified: Boolean(existingOrder),
      existing_record: existingOrder ? stripCheckoutPrivateFields(existingOrder) : undefined,
    };

    return res.json(invoice);
  });

  // Sandbox Callback Receiver (simulates merchant webhook endpoint)
  app.get('/api/demo/callbacks', (_req, res) => {
    return res.json({ callbacks: demoCallbacks });
  });

  app.post('/api/demo/callback-receiver', (req, res) => {
    const payload = req.body as CallbackWebhookPayload;
    if (!payload || !payload.unique_id || payload.status !== 'VERIFIED') {
      return res.status(400).json({ error: 'Invalid callback payload.' });
    }
    const entry: DemoCallbackLogEntry = {
      id: `cb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      receivedAt: new Date().toISOString(),
      target: '/api/demo/callback-receiver',
      httpCode: 200,
      signed: Boolean(req.headers['x-jahid-x-signature']),
      payload,
    };
    demoCallbacks = [entry, ...demoCallbacks].slice(0, 50);
    writeJsonStore(DEMO_CALLBACKS_FILE, demoCallbacks);
    return res.json({ ok: true, receivedAt: entry.receivedAt, orderId: payload.unique_id });
  });

  // Demo Order Management Endpoints
  app.get('/api/demo/orders', (_req, res) => {
    const verifiedIds = new Set(ledger.map((r) => r.uniqueId.trim().toLowerCase()));
    const enriched = demoOrders.map((order) => ({
      ...order,
      verified: verifiedIds.has(order.uniqueId.trim().toLowerCase()),
      checkoutPath: order.sessionToken
        ? `/pay/s/${encodeURIComponent(order.sessionToken)}`
        : `/pay/demo.local/${encodeURIComponent(order.uniqueId)}`,
    }));
    return res.json({
      defaultReceiverAddress: DEMO_RECEIVER_ADDRESS,
      orders: enriched,
    });
  });

  app.post('/api/demo/orders', (req, res) => {
    const uniqueId = String(req.body?.uniqueId || '').trim();
    const amountRaw = String(req.body?.amount || '').trim();
    const token = String(req.body?.token || 'USDT (BEP-20)').trim();
    const merchantName = String(req.body?.merchantName || 'Demo Digital Store').trim();
    const receiverAddress = String(
      req.body?.receiverAddress || DEMO_RECEIVER_ADDRESS
    ).trim();
    const rawCallbackUrl = String(req.body?.callbackUrl ?? '/api/demo/callback-receiver').trim();
    const rawReturnUrl = String(req.body?.returnUrl || '').trim();

    if (!uniqueId || !/^[a-zA-Z0-9_-]{2,48}$/.test(uniqueId)) {
      return res.status(400).json({
        error: 'Unique Order ID must be 2-48 alphanumeric, dash, or underscore characters.',
      });
    }
    const amountNum = Number(amountRaw);
    if (!amountRaw || !Number.isFinite(amountNum) || amountNum <= 0) {
      return res.status(400).json({ error: 'Amount must be a positive number.' });
    }
    if (!isValidBscAddress(receiverAddress)) {
      return res.status(400).json({
        error: 'Receiver BSC address must be a valid 42-character 0x BEP-20 address.',
      });
    }

    const cbCheck = validateCallbackUrl(rawCallbackUrl);
    if (!cbCheck.ok) {
      return res.status(400).json({ error: cbCheck.error });
    }
    const retCheck = validateCallbackUrl(rawReturnUrl);
    if (!retCheck.ok) {
      return res.status(400).json({ error: retCheck.error });
    }

    const alreadyVerified = ledger.some(
      (r) => r.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase()
    );
    if (alreadyVerified) {
      return res.status(409).json({
        error: `Order ID ${uniqueId} is already verified in the ledger. Use a new unique ID.`,
      });
    }

    const existingDemo = demoOrders.some(
      (o) => o.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase()
    );
    if (existingDemo) {
      return res.status(409).json({
        error: `Demo order ${uniqueId} already exists. Choose another Order ID.`,
      });
    }

    const sid = `ses_${crypto.randomBytes(8).toString('hex')}`;
    const { token: sessionToken, expiresAt } = createSignedSessionToken({ sid, uid: uniqueId }, 3600);

    const sessionRecord: PaymentSessionRecord = {
      sid,
      uniqueId,
      receiverAddress,
      amount: amountNum.toFixed(2),
      token: token || 'USDT (BEP-20)',
      merchantName: merchantName || 'Demo Digital Store',
      merchantDomain: 'demo.local',
      callbackUrl: cbCheck.url || undefined,
      returnUrl: retCheck.url || undefined,
      isDemo: true,
      sessionToken,
      createdAt: new Date().toISOString(),
      expiresAt,
    };
    paymentSessions = [sessionRecord, ...paymentSessions].slice(0, 500);
    writeJsonStore(PAYMENT_SESSIONS_FILE, paymentSessions);

    const newOrder: DemoOrderRecord = {
      uniqueId,
      receiverAddress,
      amount: amountNum.toFixed(2),
      token: token || 'USDT (BEP-20)',
      merchantName: merchantName || 'Demo Digital Store',
      callbackUrl: cbCheck.url || undefined,
      returnUrl: retCheck.url || undefined,
      sessionToken,
      createdAt: sessionRecord.createdAt,
    };

    demoOrders = [newOrder, ...demoOrders];
    writeJsonStore(DEMO_ORDERS_FILE, demoOrders);

    return res.status(201).json({
      order: {
        ...newOrder,
        verified: false,
        checkoutPath: `/pay/s/${encodeURIComponent(sessionToken)}`,
      },
    });
  });

  // Demo merchant /api.php endpoint for legacy Block-1 compatibility
  app.post('/api/demo/api.php', (req, res) => {
    const uniqueId = String(req.body?.unique_id || req.body?.uniqueId || '').trim();
    if (!uniqueId) {
      return res.status(400).json({ error: 'unique_id is required' });
    }
    return res.json(buildDemoInvoice(uniqueId, demoOrders));
  });

  // Fetch invoice by merchant domain + uniqueId
  app.post('/api/merchant/invoice', async (req, res) => {
    const rate = readRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return res.status(429).json({ error: 'Rate limit exceeded.' });
    }

    const rawDomain = String(req.body?.merchantDomain || '').trim();
    const uniqueId = String(req.body?.uniqueId || '').trim();

    if (!uniqueId) {
      return res.status(400).json({ error: 'Unique Order ID is required.' });
    }

    const domainCheck = sanitizeDomain(rawDomain);
    if (!domainCheck.ok) {
      return res.status(400).json({ error: domainCheck.error });
    }

    const existingOrder = ledger.find(
      (r) => r.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase()
    );

    if (domainCheck.domain === 'demo.local') {
      const invoice = buildDemoInvoice(uniqueId, demoOrders);
      const { callback_url: _omitCb, ...publicInvoice } = invoice;
      return res.json({
        ...publicInvoice,
        already_verified: Boolean(existingOrder),
        existing_record: existingOrder ? stripCheckoutPrivateFields(existingOrder) : undefined,
      });
    }

    const fetched = await fetchMerchantDomainInvoice(domainCheck.domain, uniqueId);
    if (!fetched.ok) {
      return res.status(fetched.status).json({ error: fetched.error });
    }

    const { callback_url: _omitCb, ...publicFetchedInvoice } = fetched.invoice;
    return res.json({
      ...publicFetchedInvoice,
      already_verified: Boolean(existingOrder),
      existing_record: existingOrder ? stripCheckoutPrivateFields(existingOrder) : undefined,
    });
  });

  // Verify BSC transaction via JAHID-X API v2 and lock in server ledger + signed callback webhook
  app.post('/api/verify-payment', async (req, res) => {
    const rate = verifyRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: 'Too many verification attempts. Please wait a few seconds before retrying.',
      });
    }

    const sessionToken = String(req.body?.sessionToken || '').trim();
    const txHash = String(req.body?.txHash || '').trim();

    if (!isValidTxHash(txHash)) {
      return res.status(400).json({
        error: 'Enter a valid 66-character BSC transaction hash starting with 0x.',
      });
    }

    // Resolve authoritative server-side invoice (NEVER trust browser-supplied amount/receiver!)
    let authDomain = '';
    let authUniqueId = '';
    let authReceiver = '';
    let authAmount = '';
    let authToken = 'USDT (BEP-20)';
    let authCallbackUrl = '';
    let authReturnUrl = '';
    let authCreatedByUserId: string | undefined;
    let allowDemoSandboxHash = false;

    if (sessionToken) {
      const verified = verifySignedSessionToken(sessionToken);
      if (!verified.ok) {
        return res.status(401).json({ error: verified.error });
      }
      const session = paymentSessions.find((s) => s.sid === verified.claims.sid);
      if (!session) {
        return res.status(404).json({ error: 'Payment session expired or missing.' });
      }
      authDomain = session.merchantDomain;
      authUniqueId = session.uniqueId;
      authReceiver = session.receiverAddress;
      authAmount = session.amount;
      authToken = session.token;
      authCallbackUrl = session.callbackUrl || '';
      authReturnUrl = session.returnUrl || '';
      authCreatedByUserId = session.createdByUserId;
      allowDemoSandboxHash = session.isDemo;
    } else {
      const rawDomain = String(req.body?.merchantDomain || '').trim();
      const uniqueId = String(req.body?.uniqueId || '').trim();
      if (!uniqueId) {
        return res.status(400).json({ error: 'Unique Order ID or signed session token is required.' });
      }
      const domainCheck = sanitizeDomain(rawDomain);
      if (!domainCheck.ok) {
        return res.status(400).json({ error: domainCheck.error });
      }
      authDomain = domainCheck.domain;
      authUniqueId = uniqueId;

      if (authDomain === 'demo.local') {
        const inv = buildDemoInvoice(uniqueId, demoOrders);
        authReceiver = inv.receiver_bsc_address;
        authAmount = inv.amount;
        authToken = inv.token;
        authCallbackUrl = inv.callback_url || '';
        authReturnUrl = inv.return_url || '';
        allowDemoSandboxHash = true;
      } else {
        const fetched = await fetchMerchantDomainInvoice(authDomain, uniqueId);
        if (!fetched.ok) {
          return res.status(fetched.status).json({ error: fetched.error });
        }
        authReceiver = fetched.invoice.receiver_bsc_address;
        authAmount = fetched.invoice.amount;
        authToken = fetched.invoice.token;
        authCallbackUrl = fetched.invoice.callback_url || '';
        authReturnUrl = fetched.invoice.return_url || '';
        allowDemoSandboxHash = false;
      }
    }

    // 1. Server-side Anti-Replay Check
    const dupCheck = checkDuplicateOrderOrTx(ledger, authUniqueId, txHash);
    if (dupCheck.isDuplicate) {
      return res.status(409).json({
        error: dupCheck.message,
        conflictType: dupCheck.conflictType,
        existingRecord: dupCheck.existingRecord
          ? stripCheckoutPrivateFields(dupCheck.existingRecord)
          : undefined,
      });
    }

    // 2. Verify on BNB Smart Chain via JAHID-X API v2 (sandbox hashes strictly restricted to demo orders)
    let matchedAmount = authAmount;
    let matchedToken = authToken;
    let senderAddress = '';
    let blockNumber = '';
    const verificationEngine = 'JAHID-X API v2';

    const isDemoSandboxHash =
      allowDemoSandboxHash &&
      (txHash.toLowerCase().startsWith('0xde00') || txHash.toLowerCase().startsWith('0xdead'));

    if (isDemoSandboxHash) {
      if (txHash.toLowerCase().startsWith('0xdead')) {
        return res.status(422).json({
          error:
            'JAHID-X API v2 verification failed: receiver address or amount mismatch on BNB Smart Chain.',
        });
      }
      senderAddress = '0x8b4c92d10a3f4e5c6b7a8d9e0f1a2b3c4d5e6f70';
      blockNumber = '45012980';
    } else {
      try {
        const netResult = await fetchBscTransactionViaJahidX(txHash);
        if (!netResult.receipt) {
          return res.status(404).json({
            error:
              'Transaction hash not found yet on BNB Smart Chain (or pending confirmation) via JAHID-X API v2.',
          });
        }

        const match = verifyBscTransactionMatch({
          expectedReceiver: authReceiver,
          expectedAmount: authAmount,
          expectedToken: authToken,
          txStatus: String(netResult.receipt.status || '0x0'),
          logs: netResult.receipt.logs || [],
          nativeTo: netResult.tx?.to || null,
          nativeValueWei: netResult.tx?.value || null,
        });

        if (!match.verified) {
          return res.status(422).json({
            error: match.reason || 'Transaction did not match locked invoice requirements.',
          });
        }

        matchedAmount = match.matchedAmount || authAmount;
        matchedToken = match.matchedToken || authToken;
        senderAddress = match.senderAddress || 'Verified BSC Sender';
        blockNumber = netResult.receipt.blockNumber
          ? parseInt(netResult.receipt.blockNumber, 16).toString()
          : 'Confirmed';
      } catch (err) {
        return res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to communicate with JAHID-X API v2.',
        });
      }
    }

    const cbValidation = validateCallbackUrl(authCallbackUrl);
    const retValidation = validateCallbackUrl(authReturnUrl);

    // Defense-in-depth Redirect Domain Whitelist guard before return URL / webhook dispatch
    const allowedReturnUrl =
      retValidation.ok &&
      retValidation.url &&
      (!adminSettings.enforceRedirectWhitelist ||
        isHostWhitelisted(retValidation.url, domainWhitelist))
        ? retValidation.url
        : undefined;

    const record: VerifiedPaymentRecord = {
      id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      verifiedAt: new Date().toISOString(),
      uniqueId: authUniqueId,
      merchantDomain: authDomain,
      txHash: txHash.toLowerCase(),
      receiverAddress: authReceiver,
      senderAddress,
      amount: matchedAmount,
      token: matchedToken,
      blockNumber,
      status: 'VERIFIED',
      verificationEngine,
      callbackStatus: 'none',
      callbackSigned: false,
      returnUrl: allowedReturnUrl,
      createdByUserId: authCreatedByUserId,
    };

    // 3. Dispatch HMAC-SHA256 Signed Callback Webhook
    let callbackPayload: CallbackWebhookPayload | undefined;
    let callbackSignatureHeader = '';
    const cbWhitelisted =
      cbValidation.ok &&
      cbValidation.url &&
      (!adminSettings.enforceRedirectWhitelist ||
        isHostWhitelisted(cbValidation.url, domainWhitelist, { allowInternalDemoPath: true }));

    if (cbValidation.ok && cbValidation.url && !cbWhitelisted) {
      record.callbackTarget = cbValidation.url;
      record.callbackStatus = 'failed';
      record.callbackError = 'Callback host blocked by Redirect Domain Whitelist.';
    } else if (cbValidation.ok && cbValidation.url) {
      callbackPayload = buildCallbackPayload(record);
      const rawBody = JSON.stringify(callbackPayload);
      const ts = String(Date.now());
      callbackSignatureHeader = signWebhookPayload(rawBody, ts);
      record.callbackTarget = cbValidation.url;
      record.callbackSigned = true;

      if (cbValidation.isInternalSandbox) {
        const entry: DemoCallbackLogEntry = {
          id: `cb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          receivedAt: new Date().toISOString(),
          target: cbValidation.url,
          httpCode: 200,
          signed: true,
          payload: callbackPayload,
        };
        demoCallbacks = [entry, ...demoCallbacks].slice(0, 50);
        writeJsonStore(DEMO_CALLBACKS_FILE, demoCallbacks);
        record.callbackStatus = 'delivered';
        record.callbackHttpCode = 200;
        record.callbackDeliveredAt = entry.receivedAt;
      } else {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 8000);
          const cbRes = await fetch(cbValidation.url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-JAHID-X-Event': 'payment.verified',
              'X-JAHID-X-Timestamp': ts,
              'X-JAHID-X-Signature': callbackSignatureHeader,
            },
            body: rawBody,
            signal: controller.signal,
          });
          clearTimeout(timer);
          record.callbackHttpCode = cbRes.status;
          record.callbackDeliveredAt = new Date().toISOString();
          record.callbackStatus = cbRes.ok ? 'delivered' : 'failed';
          if (!cbRes.ok) {
            record.callbackError = `Callback endpoint returned HTTP ${cbRes.status}`;
          }
        } catch (cbErr) {
          record.callbackStatus = 'failed';
          record.callbackError =
            cbErr instanceof Error ? cbErr.message : 'Callback webhook request failed.';
        }
      }
    }

    ledger = [record, ...ledger];
    writeJsonStore(LEDGER_FILE, ledger);

    return res.json({
      verified: true,
      verificationEngine,
      record: stripCheckoutPrivateFields(record),
      callbackPayload,
      callbackSigned: Boolean(callbackSignatureHeader),
    });
  });

  // Public anti-scrape ledger listing (masks full TxHash & omits private callback URLs)
  app.get('/api/ledger', (req, res) => {
    const rate = readRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return res.status(429).json({ error: 'Rate limit exceeded.' });
    }

    const search = String(req.query.search || '').trim().toLowerCase();
    const filtered = search
      ? ledger.filter(
          (r) =>
            r.uniqueId.toLowerCase().includes(search) ||
            r.txHash.toLowerCase().includes(search) ||
            r.merchantDomain.toLowerCase().includes(search) ||
            r.receiverAddress.toLowerCase().includes(search)
        )
      : ledger;

    const sanitizedRecords = filtered.map((r) => ({
      ...r,
      txHash: maskHexIdentifier(r.txHash, 10, 8),
      receiverAddress: maskHexIdentifier(r.receiverAddress, 8, 6),
      senderAddress: maskHexIdentifier(r.senderAddress, 8, 6),
      callbackTarget: undefined,
      createdByUserId: undefined,
    }));

    return res.json({ records: sanitizedRecords, totalCount: ledger.length });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BSC PayGate · JAHID-X API v2 running on http://localhost:${PORT}`);
  });
}

startServer();
