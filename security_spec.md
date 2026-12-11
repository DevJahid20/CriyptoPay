# Security Specification & Dirty Dozen Audit (`payment_backups`)

## Data Invariants
1. Every document in `/payment_backups/{backupId}` MUST have `ownerId == request.auth.uid` and `request.auth.token.email_verified == true`.
2. Backup records represent verified payment history snapshots (`status == "VERIFIED"`), so they are **immutable after creation** (`allow update: if false`).
3. List queries MUST enforce `resource.data.ownerId == request.auth.uid` inside security rules so no user can scrape another operator's payment backups.
4. Every string field has strict `.size()` bounds and `keys().hasAll` + `keys().hasOnly` validation to prevent shadow fields and payload exhaustion.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read/list on `/payment_backups`.
2. Unverified email (`email_verified: false`) attempting to write `/payment_backups/{id}`.
3. Identity spoofing: setting `ownerId` to another user's UID on create.
4. Cross-tenant `get` on another user's `/payment_backups/{id}`.
5. Cross-tenant unbounded `list` query without `where('ownerId', '==', auth.uid)`.
6. Shadow field injection: adding an extra `isAdmin: true` or `tampered: true` property on create.
7. Missing required fields (`amount`, `txHash`, or `uniqueId` omitted).
8. Forged client timestamp: passing `createdAt` != `request.time`.
9. State corruption: setting `status` to `"PENDING"` instead of `"VERIFIED"`.
10. Update tampering: attempting to modify `amount` or `receiverAddress` on an existing backup.
11. Resource poisoning: injecting a 1KB junk `backupId` path or invalid characters like `../evil`.
12. Cross-tenant `delete`: attempting to delete another user's payment backup document.
