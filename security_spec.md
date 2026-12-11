# Security Specification & Dirty Dozen Audit

## Scope & Architecture
1. **`/payment_backups/{backupId}` (Client SDK, Owner-Scoped)**:
   - Every document MUST have `ownerId == request.auth.uid` and `request.auth.token.email_verified == true`.
   - Backup records represent verified payment history snapshots (`status == "VERIFIED"`), so they are **immutable after creation** (`allow update: if false`).
   - List queries MUST enforce `resource.data.ownerId == request.auth.uid` inside security rules so no user can scrape another operator's payment backups.
   - Every string field has strict `.size()` bounds and `keys().hasAll` + `keys().hasOnly` validation to prevent shadow fields and payload exhaustion.

2. **Server-Managed Gateway Collections (`gateway_*`, Firebase Admin SDK Only)**:
   - `/gateway_users/{userId}`
   - `/gateway_keys/{keyId}`
   - `/gateway_whitelist/{entryId}`
   - `/gateway_ledger/{paymentId}`
   - `/gateway_sessions/{sessionId}`
   - `/gateway_demo_orders/{orderId}`
   - `/gateway_demo_callbacks/{callbackId}`
   - `/gateway_request_logs/{logId}`
   - `/gateway_config/{configId}` (contains `settings`, `admin_auth` scrypt hash, and `session_secret` HMAC key)
   - All 9 collections contain sensitive gateway credentials, hashes, callback targets, or authoritative financial state. Therefore **ALL client SDK reads and writes are unconditionally denied (`allow read, write: if false;`)**. Access is exclusively via server-side Next.js API routes using `firebase-admin` after verifying Admin (`adm_`), Merchant (`mrc_`), or signed checkout (`jxd_`) credentials.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read/list on `/payment_backups` or any `/gateway_*` collection.
2. Unverified email (`email_verified: false`) attempting to write `/payment_backups/{id}`.
3. Identity spoofing: setting `ownerId` to another user's UID on `/payment_backups/{id}` create.
4. Cross-tenant `get` on another user's `/payment_backups/{id}`.
5. Cross-tenant unbounded `list` query on `/payment_backups` without `where('ownerId', '==', auth.uid)`.
6. Shadow field injection: adding an extra `isAdmin: true` or `tampered: true` property on `/payment_backups/{id}` create.
7. Missing required fields (`amount`, `txHash`, or `uniqueId` omitted) on `/payment_backups/{id}`.
8. Forged client timestamp: passing `createdAt` != `request.time` on `/payment_backups/{id}`.
9. State corruption: setting `status` to `"PENDING"` instead of `"VERIFIED"` on `/payment_backups/{id}`.
10. Update tampering: attempting to modify `amount` or `receiverAddress` on an existing `/payment_backups/{id}`.
11. Resource poisoning: injecting a 1KB junk `backupId` path or invalid characters like `../evil`.
12. Privilege escalation / secret exfiltration: any authenticated or unauthenticated client SDK attempt to read `/gateway_users`, `/gateway_keys`, `/gateway_config/admin_auth`, `/gateway_config/session_secret`, or write directly to `/gateway_ledger` or `/gateway_whitelist`.
