import crypto from 'crypto';

export type AdminUserRole = 'super_admin' | 'merchant' | 'viewer';
export type AdminUserStatus = 'active' | 'suspended';

export interface AdminUserRecord {
  id: string;
  name: string;
  email: string;
  role: AdminUserRole;
  status: AdminUserStatus;
  merchantName?: string;
  receiverBscAddress?: string;
  defaultMerchantDomain?: string;
  passwordSalt?: string;
  passwordHash?: string;
  hasPassword?: boolean;
  createdAt: string;
  lastActiveAt?: string;
}

export type SanitizedAdminUser = Omit<AdminUserRecord, 'passwordSalt' | 'passwordHash'> & {
  hasPassword: boolean;
};

export function sanitizeAdminUser(user: AdminUserRecord): SanitizedAdminUser {
  const { passwordSalt: _salt, passwordHash, ...rest } = user;
  return {
    ...rest,
    hasPassword: Boolean(passwordHash),
  };
}

export interface MerchantKeyRecord {
  id: string;
  label: string;
  userId: string;
  userEmail: string;
  keyPrefix: string;
  keyMasked: string;
  keyHash: string;
  allowedDomain?: string;
  status: 'active' | 'revoked';
  usageCount: number;
  createdAt: string;
  lastUsedAt?: string;
}

export interface RedirectWhitelistEntry {
  id: string;
  domain: string;
  allowSubdomains: boolean;
  status: 'active' | 'disabled';
  notes?: string;
  addedBy: string;
  createdAt: string;
}

export interface GatewayPolicySettings {
  enforceRedirectWhitelist: boolean;
  requireMerchantKey: boolean;
  updatedAt: string;
}

export interface AdminPasscodeRecord {
  salt: string;
  hash: string;
  claimedAt: string;
  claimedBy: string;
}

export interface GatewayRequestLogEntry {
  id: string;
  timestamp: string;
  method: string;
  endpoint: string;
  httpStatus: number;
  outcome: 'allowed' | 'blocked' | 'error';
  uniqueId?: string;
  merchantDomain?: string;
  receiverAddress?: string;
  amount?: string;
  token?: string;
  txHash?: string;
  authMode: 'merchant_key' | 'env_key' | 'sandbox_demo' | 'public';
  keyPrefix?: string;
  clientIpMasked: string;
  detail: string;
}

export function hashAdminPasscode(
  passcode: string,
  existingSalt?: string
): { salt: string; hash: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hash: derived };
}

export function verifyAdminPasscode(
  passcode: string,
  record: { salt: string; hash: string }
): boolean {
  if (!passcode || !record?.salt || !record?.hash) return false;
  try {
    const derived = crypto.scryptSync(passcode, record.salt, 64);
    const stored = Buffer.from(record.hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export function generateMerchantApiKey(): {
  plainKey: string;
  keyPrefix: string;
  keyMasked: string;
  keyHash: string;
} {
  const secret = crypto.randomBytes(24).toString('hex');
  const plainKey = `jxk_live_${secret}`;
  const keyPrefix = plainKey.slice(0, 15);
  const keyMasked = `${plainKey.slice(0, 14)}...${plainKey.slice(-6)}`;
  const keyHash = hashMerchantApiKey(plainKey);
  return { plainKey, keyPrefix, keyMasked, keyHash };
}

export function hashMerchantApiKey(plainKey: string): string {
  return crypto.createHash('sha256').update(plainKey.trim(), 'utf8').digest('hex');
}

export function constantTimeHashMatch(aHex: string, bHex: string): boolean {
  if (!aHex || !bHex || aHex.length !== bHex.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
  } catch {
    return false;
  }
}

export function normalizeWhitelistDomain(raw: string): {
  ok: boolean;
  domain: string;
  allowSubdomains: boolean;
  error?: string;
} {
  let trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return { ok: false, domain: '', allowSubdomains: false, error: 'Domain is required.' };
  }

  let wildcardSub = false;
  if (trimmed.startsWith('*.')) {
    wildcardSub = true;
    trimmed = trimmed.slice(2);
  }

  trimmed = trimmed.replace(/^https?:\/\//i, '').split('/')[0].split('?')[0].split(':')[0].trim();

  if (!trimmed) {
    return { ok: false, domain: '', allowSubdomains: false, error: 'Invalid domain format.' };
  }

  if (trimmed === 'demo.local') {
    return { ok: true, domain: 'demo.local', allowSubdomains: false };
  }

  if (
    trimmed === 'localhost' ||
    trimmed === '127.0.0.1' ||
    trimmed === '0.0.0.0' ||
    trimmed === '::1' ||
    trimmed.startsWith('10.') ||
    trimmed.startsWith('192.168.') ||
    trimmed.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(trimmed) ||
    trimmed.endsWith('.internal')
  ) {
    return {
      ok: false,
      domain: '',
      allowSubdomains: false,
      error: 'Private or local network hosts cannot be whitelisted.',
    };
  }

  if (trimmed.includes('..') || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(trimmed)) {
    return {
      ok: false,
      domain: '',
      allowSubdomains: false,
      error: 'Enter a valid domain name (e.g. myshop.com or *.myshop.com).',
    };
  }

  return { ok: true, domain: trimmed, allowSubdomains: wildcardSub };
}

export function extractHostnameFromTarget(domainOrUrl: string): string {
  const trimmed = domainOrUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    return 'demo.local';
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  return trimmed.split('/')[0].split('?')[0].split(':')[0].toLowerCase();
}

export function isHostWhitelisted(
  hostOrUrl: string,
  entries: RedirectWhitelistEntry[],
  options?: { allowInternalDemoPath?: boolean }
): boolean {
  const trimmed = hostOrUrl.trim();
  if (!trimmed) return true;
  if (options?.allowInternalDemoPath && trimmed === '/api/demo/callback-receiver') {
    return true;
  }

  const hostname = extractHostnameFromTarget(trimmed);
  if (!hostname) return false;

  for (const entry of entries) {
    if (entry.status !== 'active') continue;
    const target = entry.domain.toLowerCase();
    if (hostname === target) return true;
    if (entry.allowSubdomains && hostname.endsWith(`.${target}`)) {
      return true;
    }
  }
  return false;
}
