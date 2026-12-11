import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  AdminPasscodeRecord,
  AdminUserRecord,
  GatewayPolicySettings,
  GatewayRequestLogEntry,
  MerchantKeyRecord,
  RedirectWhitelistEntry,
} from './adminStore';
import type { VerifiedPaymentRecord } from './bscVerifier';
import type {
  DemoCallbackLogEntry,
  DemoOrderRecord,
  PaymentSessionRecord,
} from './gatewayServer';
import {
  getCurrentFallbackSessionSecret,
  setRuntimeSessionSecret,
} from './security';

export const FS_COLLECTIONS = {
  users: 'gateway_users',
  keys: 'gateway_keys',
  whitelist: 'gateway_whitelist',
  ledger: 'gateway_ledger',
  sessions: 'gateway_sessions',
  demoOrders: 'gateway_demo_orders',
  demoCallbacks: 'gateway_demo_callbacks',
  requestLogs: 'gateway_request_logs',
  config: 'gateway_config',
} as const;

export const FS_CONFIG_DOCS = {
  settings: 'settings',
  adminAuth: 'admin_auth',
  sessionSecret: 'session_secret',
} as const;

export interface FirestoreSyncStatus {
  connected: boolean;
  projectId: string;
  databaseId: string;
  lastSyncAt?: string;
  lastError?: string;
  permissionDenied: boolean;
}

export interface FirestoreSeedPayload {
  adminUsers: AdminUserRecord[];
  merchantKeys: MerchantKeyRecord[];
  domainWhitelist: RedirectWhitelistEntry[];
  ledger: VerifiedPaymentRecord[];
  paymentSessions: PaymentSessionRecord[];
  demoOrders: DemoOrderRecord[];
  demoCallbacks: DemoCallbackLogEntry[];
  requestLogs: GatewayRequestLogEntry[];
  adminSettings: GatewayPolicySettings;
  adminAuthRecord: AdminPasscodeRecord | null;
}

export interface FirestoreGatewaySnapshot {
  adminUsers: AdminUserRecord[];
  merchantKeys: MerchantKeyRecord[];
  domainWhitelist: RedirectWhitelistEntry[];
  ledger: VerifiedPaymentRecord[];
  paymentSessions: PaymentSessionRecord[];
  demoOrders: DemoOrderRecord[];
  demoCallbacks: DemoCallbackLogEntry[];
  requestLogs: GatewayRequestLogEntry[];
  adminSettings: GatewayPolicySettings | null;
  adminAuthRecord: AdminPasscodeRecord | null;
}

const globalForAdminFs = globalThis as typeof globalThis & {
  __jahidXAdminApp?: App;
  __jahidXAdminDb?: Firestore;
  __jahidXFirestoreStatus?: FirestoreSyncStatus;
  __jahidXSeedDone?: boolean;
};

function getInitialStatus(): FirestoreSyncStatus {
  if (!globalForAdminFs.__jahidXFirestoreStatus) {
    globalForAdminFs.__jahidXFirestoreStatus = {
      connected: false,
      projectId: firebaseConfig.projectId,
      databaseId: firebaseConfig.firestoreDatabaseId,
      permissionDenied: false,
    };
  }
  return globalForAdminFs.__jahidXFirestoreStatus;
}

export function getFirestoreSyncStatus(): FirestoreSyncStatus {
  return { ...getInitialStatus() };
}

function getAdminFirestore(): Firestore {
  if (!globalForAdminFs.__jahidXAdminApp) {
    globalForAdminFs.__jahidXAdminApp = getApps().length
      ? getApp()
      : initializeApp({ projectId: firebaseConfig.projectId });
  }
  if (!globalForAdminFs.__jahidXAdminDb) {
    globalForAdminFs.__jahidXAdminDb = getFirestore(
      globalForAdminFs.__jahidXAdminApp,
      firebaseConfig.firestoreDatabaseId
    );
  }
  return globalForAdminFs.__jahidXAdminDb;
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? (err as { code?: unknown }).code : undefined;
  const message =
    'message' in err ? String((err as { message?: unknown }).message || '') : '';
  return (
    code === 7 ||
    code === 'permission-denied' ||
    code === 'PERMISSION_DENIED' ||
    message.includes('PERMISSION_DENIED') ||
    message.includes('Missing or insufficient permissions')
  );
}

function isAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? (err as { code?: unknown }).code : undefined;
  const message =
    'message' in err ? String((err as { message?: unknown }).message || '') : '';
  return code === 6 || code === 'already-exists' || message.includes('ALREADY_EXISTS');
}

function recordSuccess(): void {
  const status = getInitialStatus();
  status.connected = true;
  status.permissionDenied = false;
  status.lastError = undefined;
  status.lastSyncAt = new Date().toISOString();
}

function recordFailure(err: unknown): { permissionDenied: boolean; error: string } {
  const denied = isPermissionDeniedError(err);
  const rawMessage = err instanceof Error ? err.message : String(err || 'Firestore error');
  const message = denied
    ? 'Firestore IAM permission denied (roles/datastore.user required on the server service account).'
    : rawMessage;
  const status = getInitialStatus();
  status.connected = false;
  status.permissionDenied = denied;
  status.lastError = message;
  return { permissionDenied: denied, error: message };
}

function sanitizeDocId(rawId: string): string {
  const cleaned = rawId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const trimmed = cleaned.slice(0, 128);
  return trimmed || `doc_${Date.now()}`;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        out[key] = stripUndefinedDeep(val);
      }
    }
    return out as T;
  }
  return value;
}

function sortByIsoDesc<T>(items: T[], selector: (item: T) => string | undefined): T[] {
  return [...items].sort((a, b) => (selector(b) || '').localeCompare(selector(a) || ''));
}

async function createDocIfMissing(
  db: Firestore,
  collectionName: string,
  docId: string,
  payload: unknown
): Promise<void> {
  try {
    await db
      .collection(collectionName)
      .doc(sanitizeDocId(docId))
      .create(stripUndefinedDeep(payload) as Record<string, unknown>);
  } catch (err) {
    if (!isAlreadyExistsError(err)) {
      throw err;
    }
  }
}

export async function ensureFirestoreInitialized(
  seed: FirestoreSeedPayload
): Promise<{ ok: boolean; permissionDenied: boolean; error?: string }> {
  const db = getAdminFirestore();
  try {
    // 1. Ensure shared HMAC fallback secret is synced across instances
    const secretRef = db.collection(FS_COLLECTIONS.config).doc(FS_CONFIG_DOCS.sessionSecret);
    const secretSnap = await secretRef.get();
    if (secretSnap.exists) {
      const secretVal = String(secretSnap.data()?.secret || '').trim();
      if (secretVal.length >= 32) {
        setRuntimeSessionSecret(secretVal);
      }
    } else {
      const fallback = getCurrentFallbackSessionSecret();
      try {
        await secretRef.create({
          secret: fallback,
          createdAt: new Date().toISOString(),
        });
        setRuntimeSessionSecret(fallback);
      } catch (err) {
        if (isAlreadyExistsError(err)) {
          const retrySnap = await secretRef.get();
          const retrySecret = String(retrySnap.data()?.secret || '').trim();
          if (retrySecret.length >= 32) {
            setRuntimeSessionSecret(retrySecret);
          }
        } else {
          throw err;
        }
      }
    }

    if (!globalForAdminFs.__jahidXSeedDone) {
      // 2. Ensure super_admin accounts exist (non-destructive: never overwrites existing users)
      const usersSnap = await db.collection(FS_COLLECTIONS.users).limit(500).get();
      const existingUsers = usersSnap.docs.map((d) => d.data() as AdminUserRecord);
      const existingIds = new Set(existingUsers.map((u) => u.id));
      const existingEmails = new Set(existingUsers.map((u) => u.email.toLowerCase()));

      if (usersSnap.empty) {
        for (const user of seed.adminUsers) {
          await createDocIfMissing(db, FS_COLLECTIONS.users, user.id, user);
        }
      } else {
        for (const seedUser of seed.adminUsers) {
          if (
            seedUser.role === 'super_admin' &&
            !existingIds.has(seedUser.id) &&
            !existingEmails.has(seedUser.email.toLowerCase())
          ) {
            await createDocIfMissing(db, FS_COLLECTIONS.users, seedUser.id, seedUser);
          }
        }
      }

      // 3. Config docs (settings + admin_auth) — only create if missing
      await createDocIfMissing(
        db,
        FS_COLLECTIONS.config,
        FS_CONFIG_DOCS.settings,
        seed.adminSettings
      );
      if (seed.adminAuthRecord) {
        await createDocIfMissing(
          db,
          FS_COLLECTIONS.config,
          FS_CONFIG_DOCS.adminAuth,
          seed.adminAuthRecord
        );
      }

      // 4. Collection seeds — only run when collection is completely empty
      const seedCollectionIfEmpty = async <T>(
        colName: string,
        rows: T[],
        getId: (row: T) => string
      ) => {
        if (rows.length === 0) return;
        const probe = await db.collection(colName).limit(1).get();
        if (!probe.empty) return;
        for (const row of rows) {
          await createDocIfMissing(db, colName, getId(row), row);
        }
      };

      await Promise.all([
        seedCollectionIfEmpty(FS_COLLECTIONS.whitelist, seed.domainWhitelist, (d) => d.id),
        seedCollectionIfEmpty(FS_COLLECTIONS.ledger, seed.ledger, (r) => r.id),
        seedCollectionIfEmpty(FS_COLLECTIONS.demoOrders, seed.demoOrders, (o) => o.uniqueId),
        seedCollectionIfEmpty(FS_COLLECTIONS.keys, seed.merchantKeys, (k) => k.id),
        seedCollectionIfEmpty(FS_COLLECTIONS.sessions, seed.paymentSessions, (s) => s.sid),
        seedCollectionIfEmpty(
          FS_COLLECTIONS.demoCallbacks,
          seed.demoCallbacks,
          (c) => c.id
        ),
        seedCollectionIfEmpty(FS_COLLECTIONS.requestLogs, seed.requestLogs, (l) => l.id),
      ]);

      globalForAdminFs.__jahidXSeedDone = true;
    }

    recordSuccess();
    return { ok: true, permissionDenied: false };
  } catch (err) {
    const info = recordFailure(err);
    return { ok: false, permissionDenied: info.permissionDenied, error: info.error };
  }
}

export async function loadGatewaySnapshotFromFirestore(): Promise<
  | { ok: true; data: FirestoreGatewaySnapshot }
  | { ok: false; permissionDenied: boolean; error: string }
> {
  const db = getAdminFirestore();
  try {
    const [
      usersSnap,
      keysSnap,
      whitelistSnap,
      ledgerSnap,
      sessionsSnap,
      demoOrdersSnap,
      demoCallbacksSnap,
      requestLogsSnap,
      settingsSnap,
      adminAuthSnap,
      secretSnap,
    ] = await Promise.all([
      db.collection(FS_COLLECTIONS.users).limit(500).get(),
      db.collection(FS_COLLECTIONS.keys).limit(500).get(),
      db.collection(FS_COLLECTIONS.whitelist).limit(500).get(),
      db.collection(FS_COLLECTIONS.ledger).limit(1000).get(),
      db.collection(FS_COLLECTIONS.sessions).limit(500).get(),
      db.collection(FS_COLLECTIONS.demoOrders).limit(300).get(),
      db.collection(FS_COLLECTIONS.demoCallbacks).limit(100).get(),
      db.collection(FS_COLLECTIONS.requestLogs).limit(300).get(),
      db.collection(FS_COLLECTIONS.config).doc(FS_CONFIG_DOCS.settings).get(),
      db.collection(FS_COLLECTIONS.config).doc(FS_CONFIG_DOCS.adminAuth).get(),
      db.collection(FS_COLLECTIONS.config).doc(FS_CONFIG_DOCS.sessionSecret).get(),
    ]);

    if (secretSnap.exists) {
      const secretVal = String(secretSnap.data()?.secret || '').trim();
      if (secretVal.length >= 32) {
        setRuntimeSessionSecret(secretVal);
      }
    }

    const adminUsers = sortByIsoDesc(
      usersSnap.docs.map((d) => d.data() as AdminUserRecord),
      (u) => u.createdAt
    );
    const merchantKeys = sortByIsoDesc(
      keysSnap.docs.map((d) => d.data() as MerchantKeyRecord),
      (k) => k.createdAt
    );
    const domainWhitelist = sortByIsoDesc(
      whitelistSnap.docs.map((d) => d.data() as RedirectWhitelistEntry),
      (w) => w.createdAt
    );
    const ledger = sortByIsoDesc(
      ledgerSnap.docs.map((d) => d.data() as VerifiedPaymentRecord),
      (r) => r.verifiedAt
    );
    const paymentSessions = sortByIsoDesc(
      sessionsSnap.docs.map((d) => d.data() as PaymentSessionRecord),
      (s) => s.createdAt
    ).slice(0, 500);
    const demoOrders = sortByIsoDesc(
      demoOrdersSnap.docs.map((d) => d.data() as DemoOrderRecord),
      (o) => o.createdAt
    );
    const demoCallbacks = sortByIsoDesc(
      demoCallbacksSnap.docs.map((d) => d.data() as DemoCallbackLogEntry),
      (c) => c.receivedAt
    ).slice(0, 50);
    const requestLogs = sortByIsoDesc(
      requestLogsSnap.docs.map((d) => d.data() as GatewayRequestLogEntry),
      (l) => l.timestamp
    ).slice(0, 300);

    const adminSettings = settingsSnap.exists
      ? (settingsSnap.data() as GatewayPolicySettings)
      : null;
    const rawAdminAuth = adminAuthSnap.exists
      ? (adminAuthSnap.data() as AdminPasscodeRecord)
      : null;
    const adminAuthRecord =
      rawAdminAuth && rawAdminAuth.salt && rawAdminAuth.hash ? rawAdminAuth : null;

    recordSuccess();
    return {
      ok: true,
      data: {
        adminUsers,
        merchantKeys,
        domainWhitelist,
        ledger,
        paymentSessions,
        demoOrders,
        demoCallbacks,
        requestLogs,
        adminSettings,
        adminAuthRecord,
      },
    };
  } catch (err) {
    const info = recordFailure(err);
    return { ok: false, permissionDenied: info.permissionDenied, error: info.error };
  }
}

async function upsertDoc(
  collectionName: string,
  docId: string,
  payload: unknown
): Promise<boolean> {
  const db = getAdminFirestore();
  try {
    await db
      .collection(collectionName)
      .doc(sanitizeDocId(docId))
      .set(stripUndefinedDeep(payload) as Record<string, unknown>);
    recordSuccess();
    return true;
  } catch (err) {
    recordFailure(err);
    return false;
  }
}

async function deleteDocById(collectionName: string, docId: string): Promise<boolean> {
  const db = getAdminFirestore();
  try {
    await db.collection(collectionName).doc(sanitizeDocId(docId)).delete();
    recordSuccess();
    return true;
  } catch (err) {
    recordFailure(err);
    return false;
  }
}

export async function upsertFirestoreUser(user: AdminUserRecord): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.users, user.id, user);
}

export async function deleteFirestoreUser(userId: string): Promise<boolean> {
  return deleteDocById(FS_COLLECTIONS.users, userId);
}

export async function upsertFirestoreKey(key: MerchantKeyRecord): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.keys, key.id, key);
}

export async function deleteFirestoreKey(keyId: string): Promise<boolean> {
  return deleteDocById(FS_COLLECTIONS.keys, keyId);
}

export async function upsertFirestoreWhitelist(
  entry: RedirectWhitelistEntry
): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.whitelist, entry.id, entry);
}

export async function deleteFirestoreWhitelist(entryId: string): Promise<boolean> {
  return deleteDocById(FS_COLLECTIONS.whitelist, entryId);
}

export async function upsertFirestoreLedger(
  record: VerifiedPaymentRecord
): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.ledger, record.id, record);
}

export async function upsertFirestoreSession(
  session: PaymentSessionRecord
): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.sessions, session.sid, session);
}

export async function upsertFirestoreDemoOrder(
  order: DemoOrderRecord
): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.demoOrders, order.uniqueId, order);
}

export async function upsertFirestoreDemoCallback(
  entry: DemoCallbackLogEntry
): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.demoCallbacks, entry.id, entry);
}

export async function upsertFirestoreRequestLog(
  entry: GatewayRequestLogEntry
): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.requestLogs, entry.id, entry);
}

export async function clearFirestoreRequestLogs(): Promise<boolean> {
  const db = getAdminFirestore();
  try {
    const snap = await db.collection(FS_COLLECTIONS.requestLogs).limit(400).get();
    if (!snap.empty) {
      const batch = db.batch();
      for (const d of snap.docs) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
    recordSuccess();
    return true;
  } catch (err) {
    recordFailure(err);
    return false;
  }
}

export async function saveFirestoreAdminSettings(
  settings: GatewayPolicySettings
): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.config, FS_CONFIG_DOCS.settings, settings);
}

export async function saveFirestoreAdminAuth(
  record: AdminPasscodeRecord
): Promise<boolean> {
  return upsertDoc(FS_COLLECTIONS.config, FS_CONFIG_DOCS.adminAuth, record);
}
