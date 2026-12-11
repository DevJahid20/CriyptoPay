'use client';

import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { VerifiedPaymentRecord } from './bscVerifier';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export interface FirestorePaymentBackupDoc {
  backupId: string;
  ownerId: string;
  uniqueId: string;
  merchantDomain: string;
  txHash: string;
  receiverAddress: string;
  senderAddress: string;
  amount: string;
  token: string;
  blockNumber: string;
  status: 'VERIFIED';
  verificationEngine: string;
  callbackStatus: 'delivered' | 'failed' | 'none';
  verifiedAt: string;
  createdAtIso?: string;
}

function clampField(value: string, minLen: number, maxLen: number, fallback: string): string {
  const trimmed = (value || '').trim();
  if (trimmed.length < minLen) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeIdPart(raw: string, maxLen: number): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  const sliced = cleaned.slice(0, maxLen);
  return sliced.length >= 2 ? sliced : `id_${sliced || '01'}`;
}

export function buildPaymentBackupId(ownerUid: string, uniqueId: string): string {
  const safeUid = sanitizeIdPart(ownerUid, 48);
  const safeOrder = sanitizeIdPart(uniqueId, 72);
  return `${safeUid}_${safeOrder}`.slice(0, 128);
}

export function subscribeBackupAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

export interface ParsedFirebaseAuthError {
  message: string;
  code: string;
  isUnauthorizedDomain: boolean;
  unauthorizedHost: string;
  projectId: string;
  authorizedDomainsUrl: string;
}

export function parseFirebaseAuthError(err: unknown): ParsedFirebaseAuthError {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err || 'Authentication failed.');
  const host =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'this domain';
  const projectId = firebaseConfig.projectId;
  const authorizedDomainsUrl = `https://console.firebase.google.com/project/${encodeURIComponent(
    projectId
  )}/authentication/settings`;

  const isUnauthorizedDomain =
    code === 'auth/unauthorized-domain' ||
    msg.includes('auth/unauthorized-domain') ||
    msg.includes('not yet authorized in Firebase Authentication');

  if (isUnauthorizedDomain) {
    return {
      code: 'auth/unauthorized-domain',
      isUnauthorizedDomain: true,
      unauthorizedHost: host,
      projectId,
      authorizedDomainsUrl,
      message: `Domain "${host}" is not yet authorized in Firebase Authentication. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains (project ${projectId}).`,
    };
  }
  if (code === 'auth/popup-blocked' || msg.includes('auth/popup-blocked')) {
    return {
      code: 'auth/popup-blocked',
      isUnauthorizedDomain: false,
      unauthorizedHost: host,
      projectId,
      authorizedDomainsUrl,
      message:
        'Browser blocked the Google sign-in popup. Please allow popups for this site and try again.',
    };
  }
  if (code === 'auth/popup-closed-by-user' || msg.includes('auth/popup-closed-by-user')) {
    return {
      code: 'auth/popup-closed-by-user',
      isUnauthorizedDomain: false,
      unauthorizedHost: host,
      projectId,
      authorizedDomainsUrl,
      message: 'Google sign-in popup was closed before completing.',
    };
  }
  return {
    code,
    isUnauthorizedDomain: false,
    unauthorizedHost: host,
    projectId,
    authorizedDomainsUrl,
    message: msg,
  };
}

export function formatFirebaseAuthError(err: unknown): string {
  return parseFirebaseAuthError(err).message;
}

export async function connectFirebaseBackupVault(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, provider);
    return cred.user;
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function disconnectFirebaseBackupVault(): Promise<void> {
  await signOut(auth);
}

export async function listBackedUpPayments(
  user: User
): Promise<FirestorePaymentBackupDoc[]> {
  const path = 'payment_backups';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', user.uid),
      limit(50)
    );
    const snap = await getDocs(q);
    const items: FirestorePaymentBackupDoc[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      const createdAtTs = data.createdAt as Timestamp | undefined;
      items.push({
        backupId: docSnap.id,
        ownerId: String(data.ownerId || ''),
        uniqueId: String(data.uniqueId || ''),
        merchantDomain: String(data.merchantDomain || ''),
        txHash: String(data.txHash || ''),
        receiverAddress: String(data.receiverAddress || ''),
        senderAddress: String(data.senderAddress || ''),
        amount: String(data.amount || ''),
        token: String(data.token || ''),
        blockNumber: String(data.blockNumber || ''),
        status: 'VERIFIED',
        verificationEngine: String(data.verificationEngine || 'JAHID-X API v2'),
        callbackStatus:
          data.callbackStatus === 'delivered' || data.callbackStatus === 'failed'
            ? data.callbackStatus
            : 'none',
        verifiedAt: String(data.verifiedAt || ''),
        createdAtIso: createdAtTs?.toDate ? createdAtTs.toDate().toISOString() : undefined,
      });
    });
    return items.sort((a, b) => (b.verifiedAt || '').localeCompare(a.verifiedAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function backupPaymentRecordsToFirestore(
  records: VerifiedPaymentRecord[],
  user: User,
  existingIds: Set<string>
): Promise<number> {
  if (!user.emailVerified) {
    throw new Error('Verified email account is required to write to Firebase backup.');
  }

  let written = 0;
  for (const record of records) {
    const backupId = buildPaymentBackupId(user.uid, record.uniqueId);
    if (existingIds.has(backupId)) {
      continue;
    }

    const safeUniqueId = sanitizeIdPart(record.uniqueId, 64);
    const safeOwnerId = sanitizeIdPart(user.uid, 128);
    const cbStatus: 'delivered' | 'failed' | 'none' =
      record.callbackStatus === 'delivered' || record.callbackStatus === 'failed'
        ? record.callbackStatus
        : 'none';

    const docPath = `payment_backups/${backupId}`;
    try {
      await setDoc(doc(db, 'payment_backups', backupId), {
        ownerId: safeOwnerId,
        uniqueId: safeUniqueId,
        merchantDomain: clampField(record.merchantDomain, 2, 128, 'demo.local'),
        txHash: clampField(record.txHash, 10, 96, '0x0000000000'),
        receiverAddress: clampField(record.receiverAddress, 10, 64, '0x0000000000'),
        senderAddress: clampField(record.senderAddress, 4, 64, '0x0000'),
        amount: clampField(record.amount, 1, 32, '0.00'),
        token: clampField(record.token, 2, 32, 'USDT (BEP-20)'),
        blockNumber: clampField(record.blockNumber, 1, 32, '0'),
        status: 'VERIFIED',
        verificationEngine: clampField(
          record.verificationEngine || 'JAHID-X API v2',
          2,
          48,
          'JAHID-X API v2'
        ),
        callbackStatus: cbStatus,
        verifiedAt: clampField(record.verifiedAt, 10, 40, new Date().toISOString()),
        createdAt: serverTimestamp(),
      });
      existingIds.add(backupId);
      written += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  }

  return written;
}

export async function deleteBackedUpPayment(backupId: string): Promise<void> {
  const docPath = `payment_backups/${backupId}`;
  try {
    await deleteDoc(doc(db, 'payment_backups', backupId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
