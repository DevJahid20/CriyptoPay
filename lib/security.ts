import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface SignedSessionClaims {
  sid: string;
  uid: string;
  iat: number;
  exp: number;
}

const globalForSecret = globalThis as typeof globalThis & {
  __jahidXRuntimeFallbackSecret?: string;
};

function loadOrCreatePersistentFallbackSecret(): string {
  if (globalForSecret.__jahidXRuntimeFallbackSecret) {
    return globalForSecret.__jahidXRuntimeFallbackSecret;
  }

  const candidateDirs = [
    process.env.JAHID_X_DATA_DIR?.trim(),
    path.resolve(process.cwd(), 'data'),
    path.join(os.tmpdir(), 'bsc-paygate-data'),
  ].filter((v): v is string => Boolean(v));

  for (const dir of candidateDirs) {
    try {
      const secretFile = path.join(dir, '.gateway_secret');
      if (fs.existsSync(secretFile)) {
        const existing = fs.readFileSync(secretFile, 'utf8').trim();
        if (existing.length >= 32) {
          globalForSecret.__jahidXRuntimeFallbackSecret = existing;
          return existing;
        }
      }
    } catch {
      // try next candidate
    }
  }

  const generated = crypto.randomBytes(32).toString('hex');
  for (const dir of candidateDirs) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const secretFile = path.join(dir, '.gateway_secret');
      fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
      break;
    } catch {
      // try next candidate
    }
  }

  globalForSecret.__jahidXRuntimeFallbackSecret = generated;
  return generated;
}

export function setRuntimeSessionSecret(secret: string): void {
  const clean = secret.trim();
  if (clean.length >= 32) {
    globalForSecret.__jahidXRuntimeFallbackSecret = clean;
  }
}

export function getCurrentFallbackSessionSecret(): string {
  return loadOrCreatePersistentFallbackSecret();
}

function getSessionSecret(): string {
  return (
    process.env.JAHID_X_SESSION_SECRET?.trim() ||
    loadOrCreatePersistentFallbackSecret()
  );
}

export function getWebhookSigningSecret(orderSecret?: string): string {
  return (
    orderSecret?.trim() ||
    process.env.JAHID_X_WEBHOOK_SECRET?.trim() ||
    getSessionSecret()
  );
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  const fixed = mod === 0 ? padded : padded + '='.repeat(4 - mod);
  return Buffer.from(fixed, 'base64');
}

export function createSignedSessionToken(
  claims: Omit<SignedSessionClaims, 'iat' | 'exp'>,
  ttlSeconds = 3600,
  secretOverride?: string
): { token: string; expiresAt: string } {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const fullClaims: SignedSessionClaims = {
    sid: claims.sid,
    uid: claims.uid,
    iat,
    exp,
  };
  const body = base64UrlEncode(JSON.stringify(fullClaims));
  const sig = crypto
    .createHmac('sha256', secretOverride || getSessionSecret())
    .update(body)
    .digest();
  return {
    token: `jxd_${body}.${base64UrlEncode(sig)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifySignedSessionToken(
  token: string,
  secretOverride?: string
): { ok: true; claims: SignedSessionClaims } | { ok: false; error: string } {
  const trimmed = token.trim();
  if (!trimmed.startsWith('jxd_')) {
    return { ok: false, error: 'Invalid payment session token format.' };
  }
  const withoutPrefix = trimmed.slice(4);
  const parts = withoutPrefix.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: 'Malformed payment session token.' };
  }

  const [body, sigPart] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secretOverride || getSessionSecret())
    .update(body)
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = base64UrlDecode(sigPart);
  } catch {
    return { ok: false, error: 'Corrupted session signature.' };
  }

  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return { ok: false, error: 'Session signature mismatch — tampered link rejected.' };
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(body).toString('utf8')) as SignedSessionClaims;
    if (!parsed.sid || !parsed.uid || !parsed.exp) {
      return { ok: false, error: 'Incomplete session claims.' };
    }
    const now = Math.floor(Date.now() / 1000);
    if (now > parsed.exp) {
      return { ok: false, error: 'This payment session link has expired.' };
    }
    return { ok: true, claims: parsed };
  } catch {
    return { ok: false, error: 'Unable to parse payment session.' };
  }
}

export interface AdminSessionClaims {
  sid: string;
  uid: string;
  email: string;
  role: 'super_admin' | 'merchant' | 'viewer';
  iat: number;
  exp: number;
}

export function createAdminSessionToken(
  claims: Omit<AdminSessionClaims, 'iat' | 'exp'>,
  ttlSeconds = 43_200,
  secretOverride?: string
): { token: string; expiresAt: string } {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const fullClaims: AdminSessionClaims = {
    sid: claims.sid,
    uid: claims.uid,
    email: claims.email,
    role: claims.role,
    iat,
    exp,
  };
  const body = base64UrlEncode(JSON.stringify(fullClaims));
  const sig = crypto
    .createHmac('sha256', secretOverride || getSessionSecret())
    .update(`adm:${body}`)
    .digest();
  return {
    token: `adm_${body}.${base64UrlEncode(sig)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyAdminSessionToken(
  token: string,
  secretOverride?: string
): { ok: true; claims: AdminSessionClaims } | { ok: false; error: string } {
  const trimmed = token.trim();
  if (!trimmed.startsWith('adm_')) {
    return { ok: false, error: 'Invalid admin session token format.' };
  }
  const withoutPrefix = trimmed.slice(4);
  const parts = withoutPrefix.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: 'Malformed admin session token.' };
  }

  const [body, sigPart] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secretOverride || getSessionSecret())
    .update(`adm:${body}`)
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = base64UrlDecode(sigPart);
  } catch {
    return { ok: false, error: 'Corrupted admin session signature.' };
  }

  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return { ok: false, error: 'Admin session signature mismatch.' };
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(body).toString('utf8')) as AdminSessionClaims;
    if (!parsed.sid || !parsed.uid || !parsed.email || !parsed.role || !parsed.exp) {
      return { ok: false, error: 'Incomplete admin session claims.' };
    }
    const now = Math.floor(Date.now() / 1000);
    if (now > parsed.exp) {
      return { ok: false, error: 'Admin session has expired. Sign in again.' };
    }
    return { ok: true, claims: parsed };
  } catch {
    return { ok: false, error: 'Unable to parse admin session.' };
  }
}

export interface MerchantPortalClaims {
  sid: string;
  uid: string;
  email: string;
  role: 'super_admin' | 'merchant' | 'viewer';
  iat: number;
  exp: number;
}

export function createMerchantPortalToken(
  claims: Omit<MerchantPortalClaims, 'iat' | 'exp'>,
  ttlSeconds = 43_200,
  secretOverride?: string
): { token: string; expiresAt: string } {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const fullClaims: MerchantPortalClaims = {
    sid: claims.sid,
    uid: claims.uid,
    email: claims.email,
    role: claims.role,
    iat,
    exp,
  };
  const body = base64UrlEncode(JSON.stringify(fullClaims));
  const sig = crypto
    .createHmac('sha256', secretOverride || getSessionSecret())
    .update(`mrc:${body}`)
    .digest();
  return {
    token: `mrc_${body}.${base64UrlEncode(sig)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyMerchantPortalToken(
  token: string,
  secretOverride?: string
): { ok: true; claims: MerchantPortalClaims } | { ok: false; error: string } {
  const trimmed = token.trim();
  if (!trimmed.startsWith('mrc_')) {
    return { ok: false, error: 'Invalid merchant portal token format.' };
  }
  const withoutPrefix = trimmed.slice(4);
  const parts = withoutPrefix.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: 'Malformed merchant portal token.' };
  }

  const [body, sigPart] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secretOverride || getSessionSecret())
    .update(`mrc:${body}`)
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = base64UrlDecode(sigPart);
  } catch {
    return { ok: false, error: 'Corrupted merchant portal signature.' };
  }

  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return { ok: false, error: 'Merchant portal session signature mismatch.' };
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(body).toString('utf8')) as MerchantPortalClaims;
    if (!parsed.sid || !parsed.uid || !parsed.email || !parsed.role || !parsed.exp) {
      return { ok: false, error: 'Incomplete merchant portal session claims.' };
    }
    const now = Math.floor(Date.now() / 1000);
    if (now > parsed.exp) {
      return { ok: false, error: 'Merchant session has expired. Sign in again.' };
    }
    return { ok: true, claims: parsed };
  } catch {
    return { ok: false, error: 'Unable to parse merchant session.' };
  }
}

export function signWebhookPayload(
  rawBody: string,
  timestampMs: string,
  secretOverride?: string
): string {
  const secret = getWebhookSigningSecret(secretOverride);
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${timestampMs}.${rawBody}`)
    .digest('hex');
  return `sha256=${digest}`;
}

export function verifyWebhookSignature(
  rawBody: string,
  timestampMs: string,
  signatureHeader: string,
  secretOverride?: string,
  maxSkewMs = 300_000
): boolean {
  const tsNum = Number(timestampMs);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > maxSkewMs) {
    return false;
  }
  const expected = signWebhookPayload(rawBody, timestampMs, secretOverride);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function maskHexIdentifier(hex: string, prefixLen = 10, suffixLen = 6): string {
  const clean = hex.trim();
  if (clean.length <= prefixLen + suffixLen + 3) return clean;
  return `${clean.slice(0, prefixLen)}...${clean.slice(-suffixLen)}`;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number
  ) {}

  check(key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.buckets.set(key, recent);
      return { allowed: false, retryAfterSec };
    }
    recent.push(nowMs);
    this.buckets.set(key, recent);
    return { allowed: true, retryAfterSec: 0 };
  }
}
