'use client';

import type { User } from 'firebase/auth';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { VerifiedPaymentRecord } from '@/lib/bscVerifier';
import {
  backupPaymentRecordsToFirestore,
  buildPaymentBackupId,
  connectFirebaseBackupVault,
  deleteBackedUpPayment,
  disconnectFirebaseBackupVault,
  listBackedUpPayments,
  subscribeBackupAuth,
  type FirestorePaymentBackupDoc,
} from '@/lib/firebaseBackup';
import { parseJsonResponse } from '@/lib/httpClient';
import { ErrorBoundary } from './ErrorBoundary';
import { Navbar } from './Navbar';

interface GatewayContextValue {
  ledger: VerifiedPaymentRecord[];
  ledgerLoading: boolean;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  refreshLedger: () => Promise<VerifiedPaymentRecord[]>;
  handlePaymentVerified: () => Promise<void>;
  backupUser: User | null;
  backupConnectBusy: boolean;
  backupSyncBusy: boolean;
  backupItems: FirestorePaymentBackupDoc[];
  backupStatusMsg: string;
  backupErrorMsg: string;
  handleConnectBackup: () => Promise<void>;
  handleDisconnectBackup: () => Promise<void>;
  handleBackupNow: (recordsOverride?: VerifiedPaymentRecord[]) => Promise<void>;
  refreshCloudBackups: (userOverride?: User | null) => Promise<FirestorePaymentBackupDoc[]>;
  handleDeleteBackup: (backupId: string) => Promise<void>;
  adminToken: string;
  setAdminToken: (token: string) => void;
  merchantToken: string;
  setMerchantToken: (token: string) => void;
}

const GatewayContext = createContext<GatewayContextValue | null>(null);

export function useGateway(): GatewayContextValue {
  const ctx = useContext(GatewayContext);
  if (!ctx) {
    throw new Error('useGateway must be used inside GatewayProvider.');
  }
  return ctx;
}

export function GatewayProvider({ children }: { children: ReactNode }) {
  const [ledger, setLedger] = useState<VerifiedPaymentRecord[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // In-memory auth tokens (never stored in localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState('');
  const [merchantToken, setMerchantToken] = useState('');

  // Firebase Firestore payment history backup state
  const [backupUser, setBackupUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [backupConnectBusy, setBackupConnectBusy] = useState(false);
  const [backupSyncBusy, setBackupSyncBusy] = useState(false);
  const [backupItems, setBackupItems] = useState<FirestorePaymentBackupDoc[]>([]);
  const [backupStatusMsg, setBackupStatusMsg] = useState('');
  const [backupErrorMsg, setBackupErrorMsg] = useState('');

  useEffect(() => {
    const unsub = subscribeBackupAuth((user) => {
      setBackupUser(user);
      setAuthReady(true);
      if (!user) {
        setBackupItems([]);
        setBackupStatusMsg('');
      }
    });
    return () => unsub();
  }, []);

  const refreshCloudBackups = useCallback(
    async (userOverride?: User | null) => {
      const targetUser = userOverride ?? backupUser;
      if (!authReady && !userOverride) return [];
      if (!targetUser) {
        setBackupItems([]);
        return [];
      }
      try {
        const list = await listBackedUpPayments(targetUser);
        setBackupItems(list);
        setBackupErrorMsg('');
        return list;
      } catch (err) {
        setBackupErrorMsg(
          err instanceof Error ? err.message : 'Unable to load Firebase backups.'
        );
        return [];
      }
    },
    [authReady, backupUser]
  );

  useEffect(() => {
    if (authReady && backupUser) {
      void refreshCloudBackups(backupUser);
    }
  }, [authReady, backupUser, refreshCloudBackups]);

  const fetchLedger = useCallback(async (query = ''): Promise<VerifiedPaymentRecord[]> => {
    setLedgerLoading(true);
    try {
      const url = query
        ? `/api/ledger?search=${encodeURIComponent(query)}`
        : '/api/ledger';
      const res = await fetch(url);
      const parsed = await parseJsonResponse<{ records?: VerifiedPaymentRecord[] }>(
        res,
        'Unable to load verified ledger.'
      );
      if (parsed.ok && parsed.data) {
        const records = Array.isArray(parsed.data.records)
          ? parsed.data.records
          : [];
        setLedger(records);
        return records;
      }
    } catch {
      // Keep current ledger on transient network error
    } finally {
      setLedgerLoading(false);
    }
    return [];
  }, []);

  useEffect(() => {
    void fetchLedger(searchQuery);
  }, [fetchLedger, searchQuery]);

  const refreshLedger = useCallback(
    () => fetchLedger(searchQuery),
    [fetchLedger, searchQuery]
  );

  const handleConnectBackup = useCallback(async () => {
    setBackupConnectBusy(true);
    setBackupErrorMsg('');
    setBackupStatusMsg('');
    try {
      const user = await connectFirebaseBackupVault();
      setBackupUser(user);
      const existing = await refreshCloudBackups(user);
      setBackupStatusMsg(
        `Connected Firebase backup vault (${existing.length} archived record${
          existing.length === 1 ? '' : 's'
        }).`
      );
    } catch (err) {
      setBackupErrorMsg(
        err instanceof Error ? err.message : 'Could not connect Firebase backup vault.'
      );
    } finally {
      setBackupConnectBusy(false);
    }
  }, [refreshCloudBackups]);

  const handleDisconnectBackup = useCallback(async () => {
    setBackupErrorMsg('');
    setBackupStatusMsg('');
    await disconnectFirebaseBackupVault();
  }, []);

  const handleBackupNow = useCallback(
    async (recordsOverride?: VerifiedPaymentRecord[]) => {
      if (!backupUser) return;
      setBackupSyncBusy(true);
      setBackupErrorMsg('');
      setBackupStatusMsg('');
      try {
        const sourceRecords = recordsOverride ?? ledger;
        const existingSet = new Set(backupItems.map((b) => b.backupId));
        const written = await backupPaymentRecordsToFirestore(
          sourceRecords,
          backupUser,
          existingSet
        );
        const updatedList = await refreshCloudBackups(backupUser);
        setBackupStatusMsg(
          written > 0
            ? `Backed up ${written} payment record(s) to Firebase Firestore (${updatedList.length} total).`
            : `All ${sourceRecords.length} ledger records are already backed up in Firebase Firestore.`
        );
      } catch (err) {
        setBackupErrorMsg(
          err instanceof Error ? err.message : 'Firebase backup failed.'
        );
      } finally {
        setBackupSyncBusy(false);
      }
    },
    [backupUser, backupItems, ledger, refreshCloudBackups]
  );

  const handleDeleteBackup = useCallback(
    async (backupId: string) => {
      if (!backupUser) return;
      setBackupErrorMsg('');
      try {
        await deleteBackedUpPayment(backupId);
        await refreshCloudBackups(backupUser);
        setBackupStatusMsg('Removed backup snapshot from Firestore.');
      } catch (err) {
        setBackupErrorMsg(
          err instanceof Error ? err.message : 'Unable to delete backup record.'
        );
      }
    },
    [backupUser, refreshCloudBackups]
  );

  const handlePaymentVerified = useCallback(async () => {
    const freshRecords = await fetchLedger(searchQuery);
    if (backupUser && freshRecords.length > 0) {
      const existingIds = new Set(backupItems.map((b) => b.backupId));
      const newPending = freshRecords.filter(
        (r) => !existingIds.has(buildPaymentBackupId(backupUser.uid, r.uniqueId))
      );
      if (newPending.length > 0) {
        try {
          await backupPaymentRecordsToFirestore(newPending, backupUser, existingIds);
          await refreshCloudBackups(backupUser);
        } catch {
          // Non-fatal auto-backup error
        }
      }
    }
  }, [fetchLedger, searchQuery, backupUser, backupItems, refreshCloudBackups]);

  return (
    <GatewayContext.Provider
      value={{
        ledger,
        ledgerLoading,
        searchQuery,
        setSearchQuery,
        refreshLedger,
        handlePaymentVerified,
        backupUser,
        backupConnectBusy,
        backupSyncBusy,
        backupItems,
        backupStatusMsg,
        backupErrorMsg,
        handleConnectBackup,
        handleDisconnectBackup,
        handleBackupNow,
        refreshCloudBackups,
        handleDeleteBackup,
        adminToken,
        setAdminToken,
        merchantToken,
        setMerchantToken,
      }}
    >
      <ErrorBoundary>
        <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
          <Navbar />
          {children}
        </div>
      </ErrorBoundary>
    </GatewayContext.Provider>
  );
}
