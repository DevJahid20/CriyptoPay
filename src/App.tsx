import type { User } from 'firebase/auth';
import { useCallback, useEffect, useState } from 'react';
import { AdminPanel } from './components/AdminPanel';
import { CheckoutPage } from './components/CheckoutPage';
import { DevProfilePage } from './components/DevProfilePage';
import { DocsHome } from './components/DocsHome';
import { MerchantPortal } from './components/MerchantPortal';
import { Navbar } from './components/Navbar';
import {
  parseCheckoutPath,
  type CheckoutRouteState,
  type VerifiedPaymentRecord,
} from './lib/bscVerifier';
import {
  backupPaymentRecordsToFirestore,
  buildPaymentBackupId,
  connectFirebaseBackupVault,
  deleteBackedUpPayment,
  disconnectFirebaseBackupVault,
  listBackedUpPayments,
  subscribeBackupAuth,
  type FirestorePaymentBackupDoc,
} from './lib/firebaseBackup';

export default function App() {
  const [routeState, setRouteState] = useState<CheckoutRouteState>(() =>
    parseCheckoutPath(window.location.pathname, window.location.search)
  );

  // Verified ledger state
  const [ledger, setLedger] = useState<VerifiedPaymentRecord[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Firebase Firestore payment history backup state
  const [backupUser, setBackupUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [backupConnectBusy, setBackupConnectBusy] = useState(false);
  const [backupSyncBusy, setBackupSyncBusy] = useState(false);
  const [backupItems, setBackupItems] = useState<FirestorePaymentBackupDoc[]>([]);
  const [backupStatusMsg, setBackupStatusMsg] = useState('');
  const [backupErrorMsg, setBackupErrorMsg] = useState('');

  const navigate = useCallback((path: string) => {
    window.history.pushState({}, '', path);
    const parsed = parseCheckoutPath(window.location.pathname, window.location.search);
    setRouteState(parsed);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRouteState(parseCheckoutPath(window.location.pathname, window.location.search));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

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
      if (res.ok) {
        const data = await res.json();
        const records = Array.isArray(data.records)
          ? (data.records as VerifiedPaymentRecord[])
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
          // Non-fatal auto-backup error; user can manually retry in Ledger section
        }
      }
    }
  }, [fetchLedger, searchQuery, backupUser, backupItems, refreshCloudBackups]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      <Navbar currentRoute={routeState.route} onNavigate={navigate} />

      {routeState.route === 'pay' ? (
        <CheckoutPage
          mode={routeState.mode}
          sessionToken={routeState.sessionToken}
          merchantDomain={routeState.merchantDomain}
          uniqueId={routeState.uniqueId}
          onNavigate={navigate}
          onPaymentVerified={() => void handlePaymentVerified()}
        />
      ) : routeState.route === 'admin' ? (
        <AdminPanel
          onNavigate={navigate}
          onRefreshLedger={() => void fetchLedger(searchQuery)}
        />
      ) : routeState.route === 'dev' ? (
        <DevProfilePage onNavigate={navigate} />
      ) : routeState.route === 'merchant' ? (
        <MerchantPortal onNavigate={navigate} />
      ) : (
        <DocsHome
          onNavigate={navigate}
          ledger={ledger}
          ledgerLoading={ledgerLoading}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onRefreshLedger={() => void fetchLedger(searchQuery)}
          backupUser={backupUser}
          backupConnectBusy={backupConnectBusy}
          backupSyncBusy={backupSyncBusy}
          backupItems={backupItems}
          backupStatusMsg={backupStatusMsg}
          backupErrorMsg={backupErrorMsg}
          onConnectBackup={handleConnectBackup}
          onDisconnectBackup={handleDisconnectBackup}
          onBackupNow={() => void handleBackupNow()}
          onRefreshBackups={() => void refreshCloudBackups()}
          onDeleteBackup={(id) => void handleDeleteBackup(id)}
        />
      )}
    </div>
  );
}
