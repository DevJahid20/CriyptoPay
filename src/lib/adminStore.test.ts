import assert from 'node:assert/strict';
import test from 'node:test';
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
  type RedirectWhitelistEntry,
} from './adminStore.ts';

test('hashAdminPasscode and verifyAdminPasscode validate correct passcodes and reject wrong ones', () => {
  const hashed = hashAdminPasscode('SuperSecure#2026');
  assert.equal(verifyAdminPasscode('SuperSecure#2026', hashed), true);
  assert.equal(verifyAdminPasscode('WrongPasscode', hashed), false);
  assert.equal(verifyAdminPasscode('', hashed), false);
});

test('generateMerchantApiKey produces jxk_live_ keys matching constant-time SHA-256 hash', () => {
  const generated = generateMerchantApiKey();
  assert.equal(generated.plainKey.startsWith('jxk_live_'), true);
  assert.equal(generated.keyMasked.includes('...'), true);
  const recomputed = hashMerchantApiKey(generated.plainKey);
  assert.equal(constantTimeHashMatch(recomputed, generated.keyHash), true);
  assert.equal(
    constantTimeHashMatch(hashMerchantApiKey('jxk_live_tampered'), generated.keyHash),
    false
  );
});

test('normalizeWhitelistDomain sanitizes wildcards and blocks private/loopback hosts', () => {
  const valid = normalizeWhitelistDomain('https://Checkout.MyShop.com/callback');
  assert.equal(valid.ok, true);
  assert.equal(valid.domain, 'checkout.myshop.com');
  assert.equal(valid.allowSubdomains, false);

  const wildcard = normalizeWhitelistDomain('*.myshop.com');
  assert.equal(wildcard.ok, true);
  assert.equal(wildcard.domain, 'myshop.com');
  assert.equal(wildcard.allowSubdomains, true);

  const blockedLocal = normalizeWhitelistDomain('http://127.0.0.1:8080');
  assert.equal(blockedLocal.ok, false);

  const blockedPrivate = normalizeWhitelistDomain('192.168.1.50');
  assert.equal(blockedPrivate.ok, false);
});

test('sanitizeAdminUser strips passwordHash and passwordSalt while preserving hasPassword', () => {
  const hashed = hashAdminPasscode('MerchantPass#2026');
  const sanitized = sanitizeAdminUser({
    id: 'usr_1',
    name: 'Test Merchant',
    email: 'merchant@example.com',
    role: 'merchant',
    status: 'active',
    merchantName: 'Alpha Digital',
    passwordSalt: hashed.salt,
    passwordHash: hashed.hash,
    createdAt: '2026-12-10T00:00:00Z',
  });

  assert.equal(sanitized.hasPassword, true);
  assert.equal(sanitized.merchantName, 'Alpha Digital');
  assert.equal('passwordHash' in sanitized, false);
  assert.equal('passwordSalt' in sanitized, false);
});

test('isHostWhitelisted enforces exact, wildcard subdomain, and active status checks', () => {
  const entries: RedirectWhitelistEntry[] = [
    {
      id: 'wl-1',
      domain: 'myshop.com',
      allowSubdomains: true,
      status: 'active',
      addedBy: 'admin',
      createdAt: '2026-12-09T00:00:00Z',
    },
    {
      id: 'wl-2',
      domain: 'disabled-store.com',
      allowSubdomains: false,
      status: 'disabled',
      addedBy: 'admin',
      createdAt: '2026-12-09T00:00:00Z',
    },
  ];

  assert.equal(extractHostnameFromTarget('https://pay.myshop.com/webhook'), 'pay.myshop.com');
  assert.equal(isHostWhitelisted('https://myshop.com/return', entries), true);
  assert.equal(isHostWhitelisted('https://sub.myshop.com/callback', entries), true);
  assert.equal(isHostWhitelisted('https://disabled-store.com/callback', entries), false);
  assert.equal(isHostWhitelisted('https://evil-phish.com/steal', entries), false);
  assert.equal(
    isHostWhitelisted('/api/demo/callback-receiver', entries, { allowInternalDemoPath: true }),
    true
  );
});
