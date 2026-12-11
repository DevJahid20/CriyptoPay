import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import {
  isValidBscAddress,
  sanitizeDomain,
  validateCallbackUrl,
  type CallbackWebhookPayload,
  type MerchantInvoice,
  type VerifiedPaymentRecord,
} from './bscVerifier';
import {
  constantTimeHashMatch,
  extractHostnameFromTarget,
  hashMerchantApiKey,
  isHostWhitelisted,
  type AdminPasscodeRecord,
  type AdminUserRecord,
  type GatewayPolicySettings,
  type GatewayRequestLogEntry,
  type MerchantKeyRecord,
  type RedirectWhitelistEntry,
} from './adminStore';
import {
  createSignedSessionToken,
  SlidingWindowRateLimiter,
  verifyAdminSessionToken,
  verifyMerchantPortalToken,
  type AdminSessionClaims,
  type MerchantPortalClaims,
} from './security';
import {
  clearFirestoreRequestLogs,
  deleteFirestoreKey,
  deleteFirestoreUser,
  deleteFirestoreWhitelist,
  ensureFirestoreInitialized,
  getFirestoreSyncStatus,
  loadGatewaySnapshotFromFirestore,
  saveFirestoreAdminAuth,
  saveFirestoreAdminSettings,
  upsertFirestoreDemoCallback,
  upsertFirestoreDemoOrder,
  upsertFirestoreKey,
  upsertFirestoreLedger,
  upsertFirestoreRequestLog,
  upsertFirestoreSession,
  upsertFirestoreUser,
  upsertFirestoreWhitelist,
} from './firebaseAdminStore';

export { getFirestoreSyncStatus };

export const REPO_DATA_DIR = path.resolve(process.cwd(), 'data');

function isDirectoryWritable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write_probe_${process.pid}_${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf-8');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function resolveWritableDataDir(): string {
  const candidates = [
    process.env.JAHID_X_DATA_DIR?.trim(),
    path.resolve('/workspace', 'data'),
    REPO_DATA_DIR,
    path.join(os.tmpdir(), 'bsc-paygate-data'),
  ].filter((v): v is string => Boolean(v));

  for (const dir of candidates) {
    if (isDirectoryWritable(dir)) {
      if (dir !== REPO_DATA_DIR && fs.existsSync(REPO_DATA_DIR)) {
        try {
          for (const entry of fs.readdirSync(REPO_DATA_DIR)) {
            if (!entry.endsWith('.json')) continue;
            const src = path.join(REPO_DATA_DIR, entry);
            const dest = path.join(dir, entry);
            if (!fs.existsSync(dest) && fs.statSync(src).isFile()) {
              fs.copyFileSync(src, dest);
            }
          }
        } catch {
          // ignore seed copy errors
        }
      }
      return dir;
    }
  }
  return REPO_DATA_DIR;
}

export const DATA_DIR = resolveWritableDataDir();
export const LEDGER_FILE = path.join(DATA_DIR, 'verified_ledger.json');
export const DEMO_ORDERS_FILE = path.join(DATA_DIR, 'demo_orders.json');
export const DEMO_CALLBACKS_FILE = path.join(DATA_DIR, 'demo_callbacks.json');
export const PAYMENT_SESSIONS_FILE = path.join(DATA_DIR, 'payment_sessions.json');
export const ADMIN_USERS_FILE = path.join(DATA_DIR, 'admin_users.json');
export const MERCHANT_KEYS_FILE = path.join(DATA_DIR, 'merchant_keys.json');
export const DOMAIN_WHITELIST_FILE = path.join(DATA_DIR, 'domain_whitelist.json');
export const ADMIN_SETTINGS_FILE = path.join(DATA_DIR, 'admin_settings.json');
export const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'admin_auth.json');
export const REQUEST_LOGS_FILE = path.join(DATA_DIR, 'request_logs.json');

export const FIREBASE_CONFIG_FILE = path.resolve(process.cwd(), 'firebase-applet-config.json');
export const OWNER_ADMIN_EMAIL = 'sj.pay.bd@gmail.com';
export const SECONDARY_ADMIN_EMAIL = 'mdjaed820@gmail.com';

const BSC_RPC_URLS = [
  'https://bsc-dataseed.binance.org/',
  'https://bsc-dataseed1.defibit.io/',
];

export const DEMO_RECEIVER_ADDRESS = '0xEd9aEfc822042c7D7036d502E829497AD1122C6D';

export interface DemoOrderRecord {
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

export interface PaymentSessionRecord {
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

export interface DemoCallbackLogEntry {
  id: string;
  receivedAt: string;
  target: string;
  httpCode: number;
  signed: boolean;
  payload: CallbackWebhookPayload;
}

export interface GatewayServerState {
  ledger: VerifiedPaymentRecord[];
  demoOrders: DemoOrderRecord[];
  paymentSessions: PaymentSessionRecord[];
  demoCallbacks: DemoCallbackLogEntry[];
  adminUsers: AdminUserRecord[];
  merchantKeys: MerchantKeyRecord[];
  domainWhitelist: RedirectWhitelistEntry[];
  adminSettings: GatewayPolicySettings;
  adminAuthRecord: AdminPasscodeRecord | null;
  requestLogs: GatewayRequestLogEntry[];
  createRateLimiter: SlidingWindowRateLimiter;
  verifyRateLimiter: SlidingWindowRateLimiter;
  readRateLimiter: SlidingWindowRateLimiter;
  adminAuthRateLimiter: SlidingWindowRateLimiter;
  cachedGoogleCerts: { certs: Record<string, string>; expiresAtMs: number } | null;
  firebaseProjectId: string;
  firestoreInitialized: boolean;
  lastFirestoreSyncMs: number;
}

const globalForGateway = globalThis as typeof globalThis & {
  __jahidXGatewayState?: GatewayServerState;
  __jahidXSyncInFlight?: Promise<GatewayServerState>;
};

function readJsonStore<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) {
      const repoFallbackPath = path.join(REPO_DATA_DIR, path.basename(filePath));
      if (repoFallbackPath !== filePath && fs.existsSync(repoFallbackPath)) {
        const repoRaw = fs.readFileSync(repoFallbackPath, 'utf-8');
        if (repoRaw.trim()) {
          return JSON.parse(repoRaw) as T;
        }
      }
      try {
        if (!fs.existsSync(DATA_DIR)) {
          fs.mkdirSync(DATA_DIR, { recursive: true });
        }
        fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2), 'utf-8');
      } catch {
        // Ignore read-only write errors when initializing defaults
      }
      return fallback;
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    if (!raw.trim()) return fallback;
    const parsed = JSON.parse(raw);
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writeJsonStore(filePath: string, value: unknown): void {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf-8');
  } catch (err) {
    console.warn(
      `[BSC PayGate] Unable to persist ${path.basename(filePath)} to disk:`,
      err instanceof Error ? err.message : String(err)
    );
  }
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

function readAdminAuthRecord(): AdminPasscodeRecord | null {
  const candidates = [ADMIN_AUTH_FILE, path.join(REPO_DATA_DIR, 'admin_auth.json')];
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const raw = fs.readFileSync(candidate, 'utf-8');
      if (!raw.trim()) continue;
      const parsed = JSON.parse(raw) as AdminPasscodeRecord;
      if (parsed && parsed.salt && parsed.hash) return parsed;
    } catch {
      // try next candidate
    }
  }
  return null;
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

export function getGatewayState(): GatewayServerState {
  if (!globalForGateway.__jahidXGatewayState) {
    globalForGateway.__jahidXGatewayState = {
      ledger: ensureDataStore(),
      demoOrders: ensureDemoOrdersStore(),
      paymentSessions: ensurePaymentSessionsStore(),
      demoCallbacks: ensureDemoCallbacksStore(),
      adminUsers: ensureAdminUsersStore(),
      merchantKeys: ensureMerchantKeysStore(),
      domainWhitelist: ensureDomainWhitelistStore(),
      adminSettings: ensureAdminSettingsStore(),
      adminAuthRecord: readAdminAuthRecord(),
      requestLogs: ensureRequestLogsStore(),
      createRateLimiter: new SlidingWindowRateLimiter(30, 60_000),
      verifyRateLimiter: new SlidingWindowRateLimiter(20, 60_000),
      readRateLimiter: new SlidingWindowRateLimiter(90, 60_000),
      adminAuthRateLimiter: new SlidingWindowRateLimiter(12, 60_000),
      cachedGoogleCerts: null,
      firebaseProjectId: getFirebaseProjectId(),
      firestoreInitialized: false,
      lastFirestoreSyncMs: 0,
    };
  }
  return globalForGateway.__jahidXGatewayState;
}

const FIRESTORE_SYNC_TTL_MS = 3_000;

export async function ensureGatewayState(options?: {
  force?: boolean;
}): Promise<GatewayServerState> {
  const state = getGatewayState();
  const force = Boolean(options?.force);
  const ageMs = Date.now() - state.lastFirestoreSyncMs;

  if (!force && state.firestoreInitialized && ageMs < FIRESTORE_SYNC_TTL_MS) {
    return state;
  }

  if (globalForGateway.__jahidXSyncInFlight) {
    return globalForGateway.__jahidXSyncInFlight;
  }

  const syncPromise = (async (): Promise<GatewayServerState> => {
    try {
      const initResult = await ensureFirestoreInitialized({
        adminUsers: state.adminUsers,
        merchantKeys: state.merchantKeys,
        domainWhitelist: state.domainWhitelist,
        ledger: state.ledger,
        paymentSessions: state.paymentSessions,
        demoOrders: state.demoOrders,
        demoCallbacks: state.demoCallbacks,
        requestLogs: state.requestLogs,
        adminSettings: state.adminSettings,
        adminAuthRecord: state.adminAuthRecord,
      });

      if (!initResult.ok) {
        state.lastFirestoreSyncMs = Date.now();
        return state;
      }

      const snap = await loadGatewaySnapshotFromFirestore();
      if (snap.ok) {
        if (snap.data.adminUsers.length > 0) {
          state.adminUsers = snap.data.adminUsers;
        }
        state.merchantKeys = snap.data.merchantKeys;
        if (snap.data.domainWhitelist.length > 0) {
          state.domainWhitelist = snap.data.domainWhitelist;
        }
        if (snap.data.ledger.length > 0) {
          state.ledger = snap.data.ledger;
        }
        state.paymentSessions = snap.data.paymentSessions;
        if (snap.data.demoOrders.length > 0) {
          state.demoOrders = snap.data.demoOrders;
        }
        state.demoCallbacks = snap.data.demoCallbacks;
        state.requestLogs = snap.data.requestLogs;
        if (snap.data.adminSettings) {
          state.adminSettings = snap.data.adminSettings;
        }
        if (snap.data.adminAuthRecord) {
          state.adminAuthRecord = snap.data.adminAuthRecord;
        }
        state.firestoreInitialized = true;
      }
      state.lastFirestoreSyncMs = Date.now();
    } catch (err) {
      console.warn(
        '[BSC PayGate] Firestore sync warning:',
        err instanceof Error ? err.message : String(err)
      );
      state.lastFirestoreSyncMs = Date.now();
    } finally {
      globalForGateway.__jahidXSyncInFlight = undefined;
    }
    return state;
  })();

  globalForGateway.__jahidXSyncInFlight = syncPromise;
  return syncPromise;
}

export function saveLedger(state: GatewayServerState): void {
  writeJsonStore(LEDGER_FILE, state.ledger);
}

export function saveDemoOrders(state: GatewayServerState): void {
  writeJsonStore(DEMO_ORDERS_FILE, state.demoOrders);
}

export function savePaymentSessions(state: GatewayServerState): void {
  writeJsonStore(PAYMENT_SESSIONS_FILE, state.paymentSessions);
}

export function saveDemoCallbacks(state: GatewayServerState): void {
  writeJsonStore(DEMO_CALLBACKS_FILE, state.demoCallbacks);
}

export function saveAdminUsers(state: GatewayServerState): void {
  writeJsonStore(ADMIN_USERS_FILE, state.adminUsers);
}

export function saveMerchantKeys(state: GatewayServerState): void {
  writeJsonStore(MERCHANT_KEYS_FILE, state.merchantKeys);
}

export function saveDomainWhitelist(state: GatewayServerState): void {
  writeJsonStore(DOMAIN_WHITELIST_FILE, state.domainWhitelist);
}

export function saveAdminSettings(state: GatewayServerState): void {
  writeJsonStore(ADMIN_SETTINGS_FILE, state.adminSettings);
}

export function saveAdminAuthRecord(state: GatewayServerState): void {
  if (state.adminAuthRecord) {
    writeJsonStore(ADMIN_AUTH_FILE, state.adminAuthRecord);
  }
}

export function saveRequestLogs(state: GatewayServerState): void {
  writeJsonStore(REQUEST_LOGS_FILE, state.requestLogs);
}

export async function persistUserUpsert(
  state: GatewayServerState,
  user: AdminUserRecord
): Promise<void> {
  saveAdminUsers(state);
  await upsertFirestoreUser(user);
}

export async function persistUserDelete(
  state: GatewayServerState,
  userId: string
): Promise<void> {
  saveAdminUsers(state);
  await deleteFirestoreUser(userId);
}

export async function persistKeyUpsert(
  state: GatewayServerState,
  key: MerchantKeyRecord
): Promise<void> {
  saveMerchantKeys(state);
  await upsertFirestoreKey(key);
}

export async function persistKeyDelete(
  state: GatewayServerState,
  keyId: string
): Promise<void> {
  saveMerchantKeys(state);
  await deleteFirestoreKey(keyId);
}

export async function persistWhitelistUpsert(
  state: GatewayServerState,
  entry: RedirectWhitelistEntry
): Promise<void> {
  saveDomainWhitelist(state);
  await upsertFirestoreWhitelist(entry);
}

export async function persistWhitelistDelete(
  state: GatewayServerState,
  entryId: string
): Promise<void> {
  saveDomainWhitelist(state);
  await deleteFirestoreWhitelist(entryId);
}

export async function persistLedgerRecord(
  state: GatewayServerState,
  record: VerifiedPaymentRecord
): Promise<void> {
  saveLedger(state);
  await upsertFirestoreLedger(record);
}

export async function persistSessionRecord(
  state: GatewayServerState,
  session: PaymentSessionRecord
): Promise<void> {
  savePaymentSessions(state);
  await upsertFirestoreSession(session);
}

export async function persistDemoOrderRecord(
  state: GatewayServerState,
  order: DemoOrderRecord
): Promise<void> {
  saveDemoOrders(state);
  await upsertFirestoreDemoOrder(order);
}

export async function persistDemoCallbackRecord(
  state: GatewayServerState,
  entry: DemoCallbackLogEntry
): Promise<void> {
  saveDemoCallbacks(state);
  await upsertFirestoreDemoCallback(entry);
}

export async function persistRequestLogRecord(
  state: GatewayServerState,
  entry: GatewayRequestLogEntry
): Promise<void> {
  saveRequestLogs(state);
  await upsertFirestoreRequestLog(entry);
}

export async function persistClearRequestLogs(
  state: GatewayServerState
): Promise<void> {
  saveRequestLogs(state);
  await clearFirestoreRequestLogs();
}

export async function persistAdminSettings(
  state: GatewayServerState
): Promise<void> {
  saveAdminSettings(state);
  await saveFirestoreAdminSettings(state.adminSettings);
}

export async function persistAdminAuthRecord(
  state: GatewayServerState
): Promise<void> {
  if (state.adminAuthRecord) {
    saveAdminAuthRecord(state);
    await saveFirestoreAdminAuth(state.adminAuthRecord);
  }
}

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  const realIp = req.headers.get('x-real-ip');
  if (realIp && realIp.trim()) {
    return realIp.trim();
  }
  return 'unknown';
}

export function extractBearerToken(req: NextRequest): string {
  const authHeader = String(req.headers.get('authorization') || '').trim();
  if (!authHeader.toLowerCase().startsWith('bearer ')) return '';
  return authHeader.slice(7).trim();
}

export function maskClientIp(ip: string): string {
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

export function timingSafeCompareStrings(aStr: string, bStr: string): boolean {
  const ha = crypto.createHash('sha256').update(aStr, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(bStr, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function sanitizeMerchantKey(key: MerchantKeyRecord) {
  const { keyHash: _omit, ...rest } = key;
  return rest;
}

export function stripCheckoutPrivateFields(record: VerifiedPaymentRecord): VerifiedPaymentRecord {
  const { callbackTarget: _omitTarget, createdByUserId: _omitOwner, ...rest } = record;
  return rest;
}

export function buildDemoInvoice(uniqueId: string, customOrders: DemoOrderRecord[]): MerchantInvoice {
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

async function fetchGoogleSecureTokenCerts(
  state: GatewayServerState
): Promise<Record<string, string>> {
  if (state.cachedGoogleCerts && Date.now() < state.cachedGoogleCerts.expiresAtMs) {
    return state.cachedGoogleCerts.certs;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
      { signal: controller.signal }
    );
    if (!res.ok) {
      throw new Error(`Unable to fetch Google Auth certificates (HTTP ${res.status}).`);
    }
    const raw = await res.text();
    const certs = (raw.trim() ? JSON.parse(raw) : {}) as Record<string, string>;
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
    const ttlMs = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]) * 1000, 3_600_000) : 600_000;
    state.cachedGoogleCerts = { certs, expiresAtMs: Date.now() + ttlMs };
    return certs;
  } finally {
    clearTimeout(timer);
  }
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  const fixed = mod === 0 ? padded : padded + '='.repeat(4 - mod);
  return JSON.parse(Buffer.from(fixed, 'base64').toString('utf8')) as T;
}

export async function verifyFirebaseGoogleIdToken(
  idToken: string,
  state: GatewayServerState
): Promise<{ ok: true; email: string; uid: string; name?: string } | { ok: false; error: string }> {
  const expectedProjectId = state.firebaseProjectId;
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

    const certs = await fetchGoogleSecureTokenCerts(state);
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

async function parseUpstreamJsonSafe<T = any>(
  res: Response,
  label: string
): Promise<T> {
  const raw = await res.text();
  if (!raw.trim()) {
    throw new Error(`${label} returned an empty response (HTTP ${res.status}).`);
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(`${label} returned an invalid non-JSON response (HTTP ${res.status}).`);
  }
}

async function callBscRpc(method: string, params: unknown[]): Promise<any> {
  let lastError: Error | null = null;
  for (const url of BSC_RPC_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`JAHID-X API v2 node HTTP ${res.status}`);
      }
      const data = await parseUpstreamJsonSafe(res, 'JAHID-X API v2 node');
      if (data.error) {
        throw new Error(data.error.message || 'JAHID-X API v2 node returned an error');
      }
      return data.result;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('JAHID-X API v2 request failed');
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('Unable to reach BNB Smart Chain via JAHID-X API v2.');
}

export async function fetchBscTransactionViaJahidX(txHash: string): Promise<{
  receipt: { status: string; blockNumber: string; logs: any[] } | null;
  tx: { to?: string; value?: string } | null;
  engine: 'JAHID-X API v2';
}> {
  const apiKey = (process.env.JAHID_X_API_KEY || process.env.BSCSCAN_API_KEY || '').trim();

  if (apiKey) {
    const base = `https://api.bscscan.com/v2/api?chainid=56&module=proxy&apikey=${encodeURIComponent(
      apiKey
    )}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const [receiptRes, txRes] = await Promise.all([
        fetch(`${base}&action=eth_getTransactionReceipt&txhash=${encodeURIComponent(txHash)}`, {
          signal: controller.signal,
        }),
        fetch(`${base}&action=eth_getTransactionByHash&txhash=${encodeURIComponent(txHash)}`, {
          signal: controller.signal,
        }),
      ]);
      if (receiptRes.ok && txRes.ok) {
        const receiptJson = await parseUpstreamJsonSafe(receiptRes, 'Explorer receipt');
        const txJson = await parseUpstreamJsonSafe(txRes, 'Explorer tx');
        if (receiptJson?.result && typeof receiptJson.result === 'object') {
          return {
            receipt: receiptJson.result,
            tx: txJson?.result || null,
            engine: 'JAHID-X API v2',
          };
        }
      }
    } catch {
      // Fall through cleanly to direct BNB Smart Chain JSON-RPC nodes
    } finally {
      clearTimeout(timer);
    }
  }

  const [receipt, tx] = await Promise.all([
    callBscRpc('eth_getTransactionReceipt', [txHash]),
    callBscRpc('eth_getTransactionByHash', [txHash]),
  ]);

  return { receipt, tx, engine: 'JAHID-X API v2' };
}

export async function fetchMerchantDomainInvoice(
  domain: string,
  uniqueId: string
): Promise<
  | { ok: true; invoice: MerchantInvoice }
  | { ok: false; status: number; error: string }
> {
  const targetUrl = `https://${domain}/api.php`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const upstream = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unique_id: uniqueId }),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      return {
        ok: false,
        status: 502,
        error: `Merchant API at ${targetUrl} responded with HTTP ${upstream.status}.`,
      };
    }

    const data = await parseUpstreamJsonSafe(upstream, `Merchant API (${targetUrl})`);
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
  } finally {
    clearTimeout(timer);
  }
}

export function requireAdminAuth(
  req: NextRequest,
  state: GatewayServerState
):
  | { ok: true; claims: AdminSessionClaims; user: AdminUserRecord }
  | { ok: false; response: NextResponse } {
  const token = extractBearerToken(req);
  if (!token) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Admin authorization token required.' },
        { status: 401 }
      ),
    };
  }
  const verified = verifyAdminSessionToken(token);
  if (!verified.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: verified.error }, { status: 401 }),
    };
  }
  const user = state.adminUsers.find(
    (u) =>
      u.id === verified.claims.uid ||
      u.email.toLowerCase() === verified.claims.email.toLowerCase()
  );
  if (!user || user.status !== 'active' || user.role !== 'super_admin') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Admin privileges revoked or user suspended.' },
        { status: 403 }
      ),
    };
  }
  return { ok: true, claims: verified.claims, user };
}

export function requireMerchantPortalAuth(
  req: NextRequest,
  state: GatewayServerState
):
  | { ok: true; claims: MerchantPortalClaims; user: AdminUserRecord }
  | { ok: false; response: NextResponse } {
  const token = extractBearerToken(req);
  if (!token) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Merchant sign-in token required.' },
        { status: 401 }
      ),
    };
  }
  const verified = verifyMerchantPortalToken(token);
  if (!verified.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: verified.error }, { status: 401 }),
    };
  }
  const user = state.adminUsers.find(
    (u) =>
      u.id === verified.claims.uid ||
      u.email.toLowerCase() === verified.claims.email.toLowerCase()
  );
  if (!user || user.status !== 'active') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Merchant account is suspended or removed.' },
        { status: 403 }
      ),
    };
  }
  return { ok: true, claims: verified.claims, user };
}

export async function verifyMerchantKeyForRequest(
  req: NextRequest,
  state: GatewayServerState,
  merchantDomain: string,
  isSandboxDemoRequest: boolean
): Promise<{ ok: true; userId?: string } | { ok: false; status: number; error: string }> {
  const bearer = extractBearerToken(req);
  const envMerchantKey = process.env.JAHID_X_MERCHANT_KEY?.trim();

  if (bearer) {
    if (envMerchantKey && timingSafeCompareStrings(bearer, envMerchantKey)) {
      return { ok: true };
    }
    const hashed = hashMerchantApiKey(bearer);
    const keyRecord = state.merchantKeys.find((k) => constantTimeHashMatch(k.keyHash, hashed));
    if (!keyRecord || keyRecord.status !== 'active') {
      return {
        ok: false,
        status: 401,
        error: 'Unauthorized: Merchant API key is invalid or revoked.',
      };
    }
    const keyOwner = state.adminUsers.find((u) => u.id === keyRecord.userId);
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
    await persistKeyUpsert(state, keyRecord);
    return { ok: true, userId: keyRecord.userId };
  }

  if (isSandboxDemoRequest) {
    return { ok: true };
  }

  if (state.adminSettings.requireMerchantKey || Boolean(envMerchantKey)) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized: active Merchant Bearer API key required.',
    };
  }

  return { ok: true };
}

export async function parseJsonBodySafe(
  req: NextRequest
): Promise<Record<string, any>> {
  try {
    const raw = await req.text();
    if (!raw || Buffer.byteLength(raw, 'utf8') > 65_536) {
      return {};
    }
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : {};
  } catch {
    return {};
  }
}

export async function handleCreatePaymentSession(
  req: NextRequest,
  body: Record<string, any>,
  state: GatewayServerState
): Promise<NextResponse> {
  const ip = getClientIp(req);
  const rate = state.createRateLimiter.check(ip);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many payment creation requests. Slow down.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }

  const uniqueId = String(body?.unique_id || body?.uniqueId || '').trim();
  const receiverAddress = String(
    body?.receiver_bsc_address || body?.receiverAddress || ''
  ).trim();
  const amountRaw = String(body?.amount || '').trim();
  const token = String(body?.token || 'USDT (BEP-20)').trim();
  const rawDomain = String(
    body?.merchant_domain || body?.merchantDomain || 'merchant.app'
  ).trim();
  const rawCallbackUrl = String(body?.callback_url || body?.callbackUrl || '').trim();
  const rawReturnUrl = String(body?.return_url || body?.returnUrl || '').trim();
  const isDemo = Boolean(body?.is_demo) || rawDomain.toLowerCase() === 'demo.local';

  if (!uniqueId || !/^[a-zA-Z0-9_-]{2,64}$/.test(uniqueId)) {
    return NextResponse.json(
      { error: 'unique_id must be 2-64 alphanumeric, dash, or underscore characters.' },
      { status: 400 }
    );
  }
  if (!isValidBscAddress(receiverAddress)) {
    return NextResponse.json(
      { error: 'receiver_bsc_address must be a valid 42-character 0x BEP-20 address.' },
      { status: 400 }
    );
  }
  const amountNum = Number(amountRaw);
  if (!amountRaw || !Number.isFinite(amountNum) || amountNum <= 0) {
    return NextResponse.json({ error: 'amount must be a positive number.' }, { status: 400 });
  }

  const domainCheck = sanitizeDomain(rawDomain);
  if (!domainCheck.ok) {
    return NextResponse.json({ error: domainCheck.error }, { status: 400 });
  }

  const cbCheck = validateCallbackUrl(rawCallbackUrl);
  if (!cbCheck.ok) {
    return NextResponse.json({ error: cbCheck.error }, { status: 400 });
  }
  const retCheck = validateCallbackUrl(rawReturnUrl);
  if (!retCheck.ok) {
    return NextResponse.json({ error: retCheck.error }, { status: 400 });
  }

  const isSandboxDemoRequest =
    Boolean(body?.sandboxSimulator) &&
    isDemo &&
    (!cbCheck.url || cbCheck.isInternalSandbox);

  const keyAuth = await verifyMerchantKeyForRequest(req, state, domainCheck.domain, isSandboxDemoRequest);
  if (!keyAuth.ok) {
    return NextResponse.json({ error: keyAuth.error }, { status: keyAuth.status });
  }

  if (state.adminSettings.enforceRedirectWhitelist) {
    if (!isHostWhitelisted(domainCheck.domain, state.domainWhitelist)) {
      return NextResponse.json(
        {
          error: `Merchant domain "${domainCheck.domain}" is not in the Redirect Domain Whitelist.`,
        },
        { status: 403 }
      );
    }
    if (
      cbCheck.url &&
      !isHostWhitelisted(cbCheck.url, state.domainWhitelist, { allowInternalDemoPath: true })
    ) {
      const host = extractHostnameFromTarget(cbCheck.url) || cbCheck.url;
      return NextResponse.json(
        {
          error: `Callback host "${host}" is not approved in the Redirect Domain Whitelist.`,
        },
        { status: 403 }
      );
    }
    if (retCheck.url && !isHostWhitelisted(retCheck.url, state.domainWhitelist)) {
      const host = extractHostnameFromTarget(retCheck.url) || retCheck.url;
      return NextResponse.json(
        {
          error: `Return URL host "${host}" is not approved in the Redirect Domain Whitelist.`,
        },
        { status: 403 }
      );
    }
  }

  const alreadyVerified = state.ledger.some(
    (r) => r.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase()
  );
  if (alreadyVerified) {
    return NextResponse.json(
      { error: `Order ${uniqueId} is already verified and locked against replay.` },
      { status: 409 }
    );
  }

  const sid = `ses_${crypto.randomBytes(8).toString('hex')}`;
  const { token: sessionToken, expiresAt } = createSignedSessionToken({ sid, uid: uniqueId }, 3600);

  const keyOwnerUser = keyAuth.userId
    ? state.adminUsers.find((u) => u.id === keyAuth.userId)
    : state.adminUsers.find(
        (u) => u.defaultMerchantDomain?.toLowerCase() === domainCheck.domain.toLowerCase()
      );
  const resolvedMerchantName =
    String(body?.merchant_name || body?.merchantName || '').trim() ||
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

  state.paymentSessions = [
    sessionRecord,
    ...state.paymentSessions.filter((s) => s.uniqueId !== uniqueId),
  ].slice(0, 500);
  await persistSessionRecord(state, sessionRecord);

  const payPath = `/pay/s/${encodeURIComponent(sessionToken)}`;
  const proto =
    req.headers.get('x-forwarded-proto') ||
    req.nextUrl.protocol.replace(':', '') ||
    'http';
  const host =
    req.headers.get('x-forwarded-host') ||
    req.headers.get('host') ||
    `localhost:${Number(process.env.PORT) || 3000}`;
  const fullPayUrl = `${proto}://${host}${payPath}`;

  return NextResponse.json(
    {
      ok: true,
      engine: 'JAHID-X API v2',
      session_token: sessionToken,
      unique_id: uniqueId,
      pay_url: payPath,
      full_pay_url: fullPayUrl,
      expires_at: expiresAt,
    },
    { status: 201 }
  );
}

export async function withApiErrorGuard(
  handler: () => Promise<NextResponse> | NextResponse
): Promise<NextResponse> {
  try {
    return await handler();
  } catch (err) {
    console.error('[BSC PayGate API Error]', err);
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Unexpected internal server error.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function runWithGatewayAudit(
  req: NextRequest,
  endpointPath: string,
  handler: (body: Record<string, any>, state: GatewayServerState) => Promise<NextResponse> | NextResponse
): Promise<NextResponse> {
  const state = await ensureGatewayState();
  const body = await parseJsonBodySafe(req);
  let res: NextResponse;
  try {
    res = await handler(body, state);
  } catch (err) {
    console.error(`[BSC PayGate ${endpointPath}]`, err);
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Unexpected internal gateway error.';
    res = NextResponse.json({ error: message }, { status: 500 });
  }

  try {
    let resJson: Record<string, any> | null = null;
    try {
      resJson = (await res.clone().json()) as Record<string, any>;
    } catch {
      resJson = null;
    }

    const bearer = extractBearerToken(req);
    const isSandbox = Boolean(body?.sandboxSimulator);
    const status = res.status;

    let authMode: GatewayRequestLogEntry['authMode'] = 'public';
    let keyPrefix: string | undefined;
    if (bearer) {
      authMode =
        process.env.JAHID_X_MERCHANT_KEY?.trim() &&
        timingSafeCompareStrings(bearer, process.env.JAHID_X_MERCHANT_KEY.trim())
          ? 'env_key'
          : 'merchant_key';
      keyPrefix = bearer.length > 14 ? `${bearer.slice(0, 14)}...` : '***';
    } else if (isSandbox || endpointPath === '/api/demo/orders') {
      authMode = 'sandbox_demo';
    }

    const outcome: GatewayRequestLogEntry['outcome'] =
      status >= 200 && status < 300
        ? 'allowed'
        : status === 401 || status === 403 || status === 409 || status === 429
        ? 'blocked'
        : 'error';

    const rec = resJson?.record && typeof resJson.record === 'object' ? resJson.record : undefined;

    const uniqueId =
      rec?.uniqueId ||
      String(body?.unique_id || body?.uniqueId || '').trim() ||
      undefined;
    const merchantDomain =
      rec?.merchantDomain ||
      String(body?.merchant_domain || body?.merchantDomain || '').trim() ||
      undefined;
    const receiverAddress =
      rec?.receiverAddress ||
      String(body?.receiver_bsc_address || body?.receiverAddress || '').trim() ||
      undefined;
    const amount =
      rec?.amount ||
      (body?.amount !== undefined ? String(body.amount).trim() : undefined);
    const token =
      rec?.token ||
      (body?.token !== undefined ? String(body.token).trim() : undefined);
    const txHash =
      rec?.txHash ||
      (body?.txHash !== undefined ? String(body.txHash).trim() : undefined);

    let detail = typeof resJson?.error === 'string' ? resJson.error.trim() : '';
    if (!detail) {
      if (status >= 200 && status < 300) {
        detail =
          endpointPath === '/api/verify-payment'
            ? 'Payment verified via JAHID-X API v2'
            : endpointPath === '/api/payments/create' ||
              endpointPath === '/api/v2/orders/create'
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
      endpoint: endpointPath,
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

    state.requestLogs = [entry, ...state.requestLogs].slice(0, 300);
    await persistRequestLogRecord(state, entry);
  } catch {
    // Audit logging failure must not fail the response itself
  }

  return res;
}
