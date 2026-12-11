import test from 'node:test';
import assert from 'node:assert/strict';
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
  verifyWebhookSignature,
} from './security';

test('signed payment session token verifies valid claims and rejects tampered or expired tokens', () => {
  const secret = 'test-session-secret-key-32bytes!';
  const { token } = createSignedSessionToken({ sid: 'ses_123', uid: 'ORD-777' }, 600, secret);

  const valid = verifySignedSessionToken(token, secret);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.claims.sid, 'ses_123');
    assert.equal(valid.claims.uid, 'ORD-777');
  }

  // Tamper payload character
  const tampered = token.slice(0, 8) + (token[8] === 'a' ? 'b' : 'a') + token.slice(9);
  const rejected = verifySignedSessionToken(tampered, secret);
  assert.equal(rejected.ok, false);

  // Wrong secret
  assert.equal(verifySignedSessionToken(token, 'wrong-secret').ok, false);

  // Expired token
  const expired = createSignedSessionToken({ sid: 'ses_old', uid: 'ORD-1' }, -10, secret);
  const expCheck = verifySignedSessionToken(expired.token, secret);
  assert.equal(expCheck.ok, false);
});

test('admin session token verifies valid super_admin claims and rejects tampering or expiry', () => {
  const secret = 'admin-session-secret-test-32bytes!';
  const { token } = createAdminSessionToken(
    { sid: 'adm_1', uid: 'usr_owner', email: 'mdjaed820@gmail.com', role: 'super_admin' },
    600,
    secret
  );

  const valid = verifyAdminSessionToken(token, secret);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.claims.email, 'mdjaed820@gmail.com');
    assert.equal(valid.claims.role, 'super_admin');
  }

  // Tamper signature
  const tampered = token.slice(0, -4) + 'XXXX';
  assert.equal(verifyAdminSessionToken(tampered, secret).ok, false);

  // Wrong prefix (payment token must not validate as admin token)
  const payTok = createSignedSessionToken({ sid: 'ses_1', uid: 'ORD-1' }, 600, secret).token;
  assert.equal(verifyAdminSessionToken(payTok, secret).ok, false);

  // Expired admin token
  const expired = createAdminSessionToken(
    { sid: 'adm_old', uid: 'usr_owner', email: 'mdjaed820@gmail.com', role: 'super_admin' },
    -10,
    secret
  );
  assert.equal(verifyAdminSessionToken(expired.token, secret).ok, false);
});

test('merchant portal token verifies valid merchant claims and is strictly isolated from admin tokens', () => {
  const secret = 'merchant-session-secret-test-32!';
  const { token } = createMerchantPortalToken(
    { sid: 'mrc_1', uid: 'usr_m1', email: 'shop@example.com', role: 'merchant' },
    600,
    secret
  );

  const valid = verifyMerchantPortalToken(token, secret);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.claims.email, 'shop@example.com');
    assert.equal(valid.claims.role, 'merchant');
  }

  // Must NOT authenticate as an adm_ Admin token
  assert.equal(verifyAdminSessionToken(token, secret).ok, false);

  // Admin token must NOT validate as mrc_ Merchant token
  const admTok = createAdminSessionToken(
    { sid: 'adm_1', uid: 'usr_owner', email: 'sj.pay.bd@gmail.com', role: 'super_admin' },
    600,
    secret
  ).token;
  assert.equal(verifyMerchantPortalToken(admTok, secret).ok, false);
});

test('webhook HMAC signature verification validates authentic payloads and rejects forged payloads', () => {
  const secret = 'webhook-shared-secret';
  const ts = String(Date.now());
  const rawBody = JSON.stringify({ event: 'payment.verified', unique_id: 'ORD-1', amount: '50.00' });

  const sig = signWebhookPayload(rawBody, ts, secret);
  assert.equal(verifyWebhookSignature(rawBody, ts, sig, secret), true);

  // Tamper amount -> reject
  const forgedBody = JSON.stringify({ event: 'payment.verified', unique_id: 'ORD-1', amount: '9999.00' });
  assert.equal(verifyWebhookSignature(forgedBody, ts, sig, secret), false);

  // Stale timestamp -> reject
  const staleTs = String(Date.now() - 10 * 60 * 1000);
  const staleSig = signWebhookPayload(rawBody, staleTs, secret);
  assert.equal(verifyWebhookSignature(rawBody, staleTs, staleSig, secret), false);
});

test('maskHexIdentifier obscures middle bytes and rate limiter throttles bursts', () => {
  const masked = maskHexIdentifier('0xEd9aEfc822042c7D7036d502E829497AD1122C6D');
  assert.equal(masked, '0xEd9aEfc8...122C6D');

  const limiter = new SlidingWindowRateLimiter(2, 1000);
  assert.equal(limiter.check('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 1100).allowed, true);
  const blocked = limiter.check('1.2.3.4', 1200);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec >= 1, true);
});
