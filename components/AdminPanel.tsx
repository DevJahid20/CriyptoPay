'use client';

import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Sliders,
  Trash2,
  Users,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdminUserRole,
  GatewayPolicySettings,
  GatewayRequestLogEntry,
  MerchantKeyRecord,
  RedirectWhitelistEntry,
  SanitizedAdminUser,
} from '@/lib/adminStore';
import type { VerifiedPaymentRecord } from '@/lib/bscVerifier';
import { auth, formatFirebaseAuthError } from '@/lib/firebaseBackup';
import { parseJsonResponse } from '@/lib/httpClient';
import { FirebaseAuthAlert } from './FirebaseAuthAlert';
import { useGateway } from './GatewayProvider';

interface AdminSessionSummary {
  sid: string;
  uniqueId: string;
  receiverAddress: string;
  amount: string;
  token: string;
  merchantName: string;
  merchantDomain: string;
  callbackUrl?: string;
  returnUrl?: string;
  isDemo: boolean;
  createdAt: string;
  expiresAt: string;
  sessionTokenMasked: string;
  verifiedInLedger: boolean;
}

interface AdminOverviewResponse {
  me: SanitizedAdminUser;
  settings: GatewayPolicySettings;
  stats: {
    totalUsers: number;
    activeUsers: number;
    activeKeys: number;
    revokedKeys: number;
    activeDomains: number;
    totalVerifiedOrders: number;
    deliveredCallbacks: number;
    settledVolume: string;
    totalRequests: number;
    blockedRequests: number;
    activeSessions: number;
  };
  users: SanitizedAdminUser[];
  keys: Omit<MerchantKeyRecord, 'keyHash'>[];
  whitelist: RedirectWhitelistEntry[];
  payments: VerifiedPaymentRecord[];
  sessions: AdminSessionSummary[];
  requestLogs: GatewayRequestLogEntry[];
  firestoreStatus?: {
    connected: boolean;
    projectId: string;
    databaseId: string;
    permissionDenied: boolean;
    lastError?: string;
  };
}

type AdminTab = 'payments' | 'requests' | 'users' | 'keys' | 'whitelist' | 'policy';

export function AdminPanel() {
  const router = useRouter();
  const { adminToken, setAdminToken, refreshLedger } = useGateway();

  const onNavigate = (path: string) => {
    router.push(path);
  };

  const [statusLoading, setStatusLoading] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);

  // Auth inputs
  const [adminEmailInput, setAdminEmailInput] = useState('sj.pay.bd@gmail.com');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // Overview state
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [overviewBusy, setOverviewBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [activeTab, setActiveTab] = useState<AdminTab>('payments');

  // Payments History Inspector filters
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentCbFilter, setPaymentCbFilter] = useState<
    'all' | 'delivered' | 'failed' | 'none'
  >('all');
  const [expandedPaymentId, setExpandedPaymentId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Request Logs filters
  const [requestSearch, setRequestSearch] = useState('');
  const [requestOutcomeFilter, setRequestOutcomeFilter] = useState<
    'all' | 'allowed' | 'blocked' | 'error'
  >('all');
  const [expandedRequestId, setExpandedRequestId] = useState<string | null>(null);

  // Users CRUD form & inline merchant editor
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState<AdminUserRole>('merchant');
  const [newUserMerchantName, setNewUserMerchantName] = useState('');
  const [newUserDomain, setNewUserDomain] = useState('');
  const [newUserReceiver, setNewUserReceiver] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [userBusy, setUserBusy] = useState(false);

  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editMerchantName, setEditMerchantName] = useState('');
  const [editUserDomain, setEditUserDomain] = useState('');
  const [editUserReceiver, setEditUserReceiver] = useState('');
  const [editUserPassword, setEditUserPassword] = useState('');
  const [editUserBusy, setEditUserBusy] = useState(false);

  // Keys CRUD form
  const [newKeyLabel, setNewKeyLabel] = useState('');
  const [newKeyUserId, setNewKeyUserId] = useState('');
  const [newKeyDomain, setNewKeyDomain] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [newlyIssuedPlainKey, setNewlyIssuedPlainKey] = useState<{
    label: string;
    plainKey: string;
  } | null>(null);

  // Whitelist CRUD form
  const [newDomainInput, setNewDomainInput] = useState('');
  const [newDomainSubdomains, setNewDomainSubdomains] = useState(false);
  const [newDomainNotes, setNewDomainNotes] = useState('');
  const [whitelistBusy, setWhitelistBusy] = useState(false);

  // Policy busy
  const [policyBusy, setPolicyBusy] = useState(false);

  // Bio copy state
  const [copiedBioTelegram, setCopiedBioTelegram] = useState(false);

  const copyText = async (text: string, tag: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(tag);
      setTimeout(() => setCopiedId((cur) => (cur === tag ? null : cur)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const loadAdminStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await fetch('/api/admin/status');
      const parsed = await parseJsonResponse<{
        setupRequired?: boolean;
        googleSignInEnabled?: boolean;
      }>(res, 'Unable to check admin configuration.');
      if (parsed.ok && parsed.data) {
        setSetupRequired(Boolean(parsed.data.setupRequired));
        setGoogleEnabled(Boolean(parsed.data.googleSignInEnabled));
      } else {
        setAuthError(parsed.error || 'Unable to reach admin status endpoint.');
      }
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to reach admin status endpoint.'
      );
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAdminStatus();
  }, [loadAdminStatus]);

  const fetchOverview = useCallback(
    async (tokenOverride?: string) => {
      const tok = tokenOverride || adminToken;
      if (!tok) return;
      setOverviewBusy(true);
      setActionError('');
      try {
        const res = await fetch('/api/admin/overview', {
          headers: { Authorization: `Bearer ${tok}` },
        });
        const parsed = await parseJsonResponse<AdminOverviewResponse>(
          res,
          'Unable to load admin overview.'
        );
        if (!parsed.ok || !parsed.data) {
          if (res.status === 401 || res.status === 403) {
            setAdminToken('');
            setOverview(null);
            setAuthError(parsed.error || 'Admin session expired.');
            return;
          }
          throw new Error(parsed.error || 'Unable to load admin overview.');
        }
        const typed = parsed.data;
        setOverview(typed);
        if (typed.users.length > 0) {
          const firstActive =
            typed.users.find((u) => u.status === 'active') || typed.users[0];
          setNewKeyUserId((prev) => prev || firstActive.id);
        }
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Failed to load admin console.'
        );
      } finally {
        setOverviewBusy(false);
      }
    },
    [adminToken, setAdminToken]
  );

  useEffect(() => {
    if (adminToken) {
      void fetchOverview(adminToken);
    }
  }, [adminToken, fetchOverview]);

  const handlePasscodeSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminEmailInput.trim()) {
      setAuthError('Enter your super_admin email address.');
      return;
    }
    if (passcodeInput.length < 8) {
      setAuthError('Admin passcode must be at least 8 characters.');
      return;
    }
    if (passcodeInput !== confirmPasscodeInput) {
      setAuthError('Passcodes do not match.');
      return;
    }
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await fetch('/api/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminEmailInput.trim(),
          passcode: passcodeInput,
        }),
      });
      const parsed = await parseJsonResponse<{ token?: string }>(
        res,
        'Failed to initialize admin passcode.'
      );
      if (!parsed.ok || !parsed.data?.token) {
        if (res.status === 409) {
          setSetupRequired(false);
        }
        throw new Error(parsed.error || 'Failed to initialize admin passcode.');
      }
      setPasscodeInput('');
      setConfirmPasscodeInput('');
      setSetupRequired(false);
      setAdminToken(String(parsed.data.token));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasscodeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminEmailInput.trim()) {
      setAuthError('Enter your admin email address.');
      return;
    }
    if (!passcodeInput) {
      setAuthError('Enter your admin passcode.');
      return;
    }
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminEmailInput.trim(),
          passcode: passcodeInput,
        }),
      });
      const parsed = await parseJsonResponse<{
        token?: string;
        setupRequired?: boolean;
      }>(res, 'Invalid admin credentials.');
      if (!parsed.ok || !parsed.data?.token) {
        if (res.status === 403 && parsed.data?.setupRequired) {
          setSetupRequired(true);
        }
        throw new Error(parsed.error || 'Invalid admin credentials.');
      }
      setPasscodeInput('');
      setAdminToken(String(parsed.data.token));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleAdminLogin = async () => {
    setGoogleBusy(true);
    setAuthError('');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/admin/google-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      const parsed = await parseJsonResponse<{ token?: string }>(
        res,
        'Google Admin sign-in denied.'
      );
      if (!parsed.ok || !parsed.data?.token) {
        throw new Error(parsed.error || 'Google Admin sign-in denied.');
      }
      setAdminToken(String(parsed.data.token));
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserBusy(true);
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          name: newUserName.trim(),
          email: newUserEmail.trim(),
          role: newUserRole,
          merchantName: newUserMerchantName.trim() || undefined,
          defaultMerchantDomain: newUserDomain.trim() || undefined,
          receiverBscAddress: newUserReceiver.trim() || undefined,
          password: newUserPassword || undefined,
        }),
      });
      const parsed = await parseJsonResponse<{ user?: SanitizedAdminUser }>(
        res,
        'Unable to register user.'
      );
      if (!parsed.ok || !parsed.data?.user) {
        throw new Error(parsed.error || 'Unable to register user.');
      }
      const createdUser = parsed.data.user;
      setNewUserName('');
      setNewUserEmail('');
      setNewUserMerchantName('');
      setNewUserDomain('');
      setNewUserReceiver('');
      setNewUserPassword('');
      setActionNotice(
        `Registered user ${createdUser.email} (${createdUser.role})${
          createdUser.hasPassword ? ' with /merchant portal password' : ''
        }.`
      );
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to register user.');
    } finally {
      setUserBusy(false);
    }
  };

  const handleUpdateUser = async (
    id: string,
    patch: {
      role?: AdminUserRole;
      status?: 'active' | 'suspended';
      merchantName?: string;
      defaultMerchantDomain?: string;
      receiverBscAddress?: string;
      password?: string;
    }
  ) => {
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(patch),
      });
      const parsed = await parseJsonResponse<{ user?: SanitizedAdminUser }>(
        res,
        'Unable to update user.'
      );
      if (!parsed.ok || !parsed.data?.user) {
        throw new Error(parsed.error || 'Unable to update user.');
      }
      setActionNotice(`Updated ${parsed.data.user.email}.`);
      await fetchOverview();
      return true;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update user.');
      return false;
    }
  };

  const startEditUser = (u: SanitizedAdminUser) => {
    if (editingUserId === u.id) {
      setEditingUserId(null);
      return;
    }
    setEditingUserId(u.id);
    setEditMerchantName(u.merchantName || u.name || '');
    setEditUserDomain(u.defaultMerchantDomain || '');
    setEditUserReceiver(u.receiverBscAddress || '');
    setEditUserPassword('');
  };

  const handleSaveUserEdit = async (e: React.FormEvent, userId: string) => {
    e.preventDefault();
    setEditUserBusy(true);
    const ok = await handleUpdateUser(userId, {
      merchantName: editMerchantName.trim(),
      defaultMerchantDomain: editUserDomain.trim(),
      receiverBscAddress: editUserReceiver.trim(),
      password: editUserPassword || undefined,
    });
    setEditUserBusy(false);
    if (ok) {
      setEditingUserId(null);
      setEditUserPassword('');
    }
  };

  const handleDeleteUser = async (id: string, email: string) => {
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const parsed = await parseJsonResponse(res, 'Unable to delete user.');
      if (!parsed.ok) throw new Error(parsed.error || 'Unable to delete user.');
      setActionNotice(`Removed user ${email} and revoked active keys.`);
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete user.');
    }
  };

  const handleIssueKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setKeyBusy(true);
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch('/api/admin/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          label: newKeyLabel.trim(),
          userId: newKeyUserId,
          allowedDomain: newKeyDomain.trim() || undefined,
        }),
      });
      const parsed = await parseJsonResponse<{
        key?: { label: string };
        plainKey?: string;
      }>(res, 'Unable to issue merchant key.');
      if (!parsed.ok || !parsed.data?.key || !parsed.data.plainKey) {
        throw new Error(parsed.error || 'Unable to issue merchant key.');
      }
      setNewlyIssuedPlainKey({
        label: parsed.data.key.label,
        plainKey: parsed.data.plainKey,
      });
      setNewKeyLabel('');
      setNewKeyDomain('');
      setActionNotice(
        `Issued live key "${parsed.data.key.label}". Copy the secret key below now.`
      );
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to issue merchant key.');
    } finally {
      setKeyBusy(false);
    }
  };

  const handleToggleKeyStatus = async (id: string, nextStatus: 'active' | 'revoked') => {
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch(`/api/admin/keys/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const parsed = await parseJsonResponse<{
        key?: { label: string; status: string };
      }>(res, 'Unable to update key status.');
      if (!parsed.ok || !parsed.data?.key) {
        throw new Error(parsed.error || 'Unable to update key status.');
      }
      setActionNotice(
        `Key "${parsed.data.key.label}" is now ${parsed.data.key.status}.`
      );
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update key.');
    }
  };

  const handleDeleteKey = async (id: string) => {
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch(`/api/admin/keys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const parsed = await parseJsonResponse(res, 'Unable to delete key.');
      if (!parsed.ok) throw new Error(parsed.error || 'Unable to delete key.');
      setActionNotice('Deleted merchant API key.');
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete key.');
    }
  };

  const handleAddWhitelistDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    setWhitelistBusy(true);
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch('/api/admin/whitelist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          domain: newDomainInput.trim(),
          allowSubdomains: newDomainSubdomains,
          notes: newDomainNotes.trim(),
        }),
      });
      const parsed = await parseJsonResponse<{ entry?: { domain: string } }>(
        res,
        'Unable to whitelist domain.'
      );
      if (!parsed.ok || !parsed.data?.entry) {
        throw new Error(parsed.error || 'Unable to whitelist domain.');
      }
      setNewDomainInput('');
      setNewDomainNotes('');
      setNewDomainSubdomains(false);
      setActionNotice(
        `Added ${parsed.data.entry.domain} to Redirect Domain Whitelist.`
      );
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to whitelist domain.');
    } finally {
      setWhitelistBusy(false);
    }
  };

  const handleToggleWhitelist = async (
    id: string,
    patch: { status?: 'active' | 'disabled'; allowSubdomains?: boolean }
  ) => {
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch(`/api/admin/whitelist/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(patch),
      });
      const parsed = await parseJsonResponse<{ entry?: { domain: string } }>(
        res,
        'Unable to update whitelist domain.'
      );
      if (!parsed.ok || !parsed.data?.entry) {
        throw new Error(parsed.error || 'Unable to update whitelist domain.');
      }
      setActionNotice(`Updated whitelist rules for ${parsed.data.entry.domain}.`);
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update domain.');
    }
  };

  const handleDeleteWhitelist = async (id: string, domain: string) => {
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch(`/api/admin/whitelist/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const parsed = await parseJsonResponse(res, 'Unable to remove domain.');
      if (!parsed.ok) throw new Error(parsed.error || 'Unable to remove domain.');
      setActionNotice(`Removed ${domain} from Redirect Domain Whitelist.`);
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to remove domain.');
    }
  };

  const handleClearRequestLogs = async () => {
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch('/api/admin/requests', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const parsed = await parseJsonResponse(res, 'Unable to clear logs.');
      if (!parsed.ok) throw new Error(parsed.error || 'Unable to clear logs.');
      setActionNotice('Cleared gateway request audit logs.');
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to clear logs.');
    }
  };

  const handleUpdateSettings = async (patch: Partial<GatewayPolicySettings>) => {
    setPolicyBusy(true);
    setActionError('');
    setActionNotice('');
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(patch),
      });
      const parsed = await parseJsonResponse(res, 'Unable to save gateway policy.');
      if (!parsed.ok) throw new Error(parsed.error || 'Unable to save gateway policy.');
      setActionNotice('Updated gateway security policy.');
      await fetchOverview();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update settings.');
    } finally {
      setPolicyBusy(false);
    }
  };

  const filteredPayments = useMemo(() => {
    if (!overview) return [];
    const q = paymentSearch.trim().toLowerCase();
    return overview.payments.filter((p) => {
      if (paymentCbFilter !== 'all' && p.callbackStatus !== paymentCbFilter) return false;
      if (!q) return true;
      return (
        p.uniqueId.toLowerCase().includes(q) ||
        p.txHash.toLowerCase().includes(q) ||
        p.merchantDomain.toLowerCase().includes(q) ||
        p.receiverAddress.toLowerCase().includes(q) ||
        p.senderAddress.toLowerCase().includes(q)
      );
    });
  }, [overview, paymentSearch, paymentCbFilter]);

  const filteredRequests = useMemo(() => {
    if (!overview) return [];
    const q = requestSearch.trim().toLowerCase();
    return overview.requestLogs.filter((r) => {
      if (requestOutcomeFilter !== 'all' && r.outcome !== requestOutcomeFilter) return false;
      if (!q) return true;
      return (
        r.endpoint.toLowerCase().includes(q) ||
        (r.uniqueId || '').toLowerCase().includes(q) ||
        (r.merchantDomain || '').toLowerCase().includes(q) ||
        (r.txHash || '').toLowerCase().includes(q) ||
        r.detail.toLowerCase().includes(q)
      );
    });
  }, [overview, requestSearch, requestOutcomeFilter]);

  // ==================== AUTH SCREEN ====================
  if (!adminToken || !overview) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Gateway Home
        </button>

        <section className="mt-6 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-start gap-3.5 border-b border-slate-200 pb-5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-amber-400">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                {setupRequired ? 'Initialize Gateway Admin Console' : 'Gateway Admin Console'}
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                {setupRequired
                  ? 'First-run setup: claim your Admin Passcode (8+ characters) or sign in with your verified owner Google account.'
                  : 'Inspect full payment history, gateway API requests, user accounts, Merchant API keys, and the Redirect Domain Whitelist.'}
              </p>
            </div>
          </div>

          {statusLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Checking admin security configuration...
            </div>
          ) : (
            <div className="mt-6 space-y-6">
              {setupRequired ? (
                <form onSubmit={handlePasscodeSetup} className="space-y-4">
                  <p className="rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                    Enter an authorized owner email (for example{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      sj.pay.bd@gmail.com
                    </span>
                    ) and choose your 8+ character Admin Passcode to lock the console.
                  </p>
                  <div>
                    <label
                      htmlFor="admin-setup-email"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Super Admin Email
                    </label>
                    <input
                      id="admin-setup-email"
                      type="email"
                      required
                      value={adminEmailInput}
                      onChange={(e) => setAdminEmailInput(e.target.value)}
                      placeholder="sj.pay.bd@gmail.com"
                      autoComplete="email"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="admin-setup-passcode"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Set Super Admin Passcode
                    </label>
                    <input
                      id="admin-setup-passcode"
                      type="password"
                      value={passcodeInput}
                      onChange={(e) => setPasscodeInput(e.target.value)}
                      placeholder="Minimum 8 characters"
                      autoComplete="new-password"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="admin-setup-confirm"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Confirm Passcode
                    </label>
                    <input
                      id="admin-setup-confirm"
                      type="password"
                      value={confirmPasscodeInput}
                      onChange={(e) => setConfirmPasscodeInput(e.target.value)}
                      placeholder="Re-enter passcode"
                      autoComplete="new-password"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {authBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Claiming Admin Console...
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 text-amber-400" />
                        Claim Passcode &amp; Enter Console
                      </>
                    )}
                  </button>
                </form>
              ) : (
                <form onSubmit={handlePasscodeLogin} className="space-y-4">
                  <div>
                    <label
                      htmlFor="admin-login-email"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Super Admin Email
                    </label>
                    <input
                      id="admin-login-email"
                      type="email"
                      required
                      value={adminEmailInput}
                      onChange={(e) => setAdminEmailInput(e.target.value)}
                      placeholder="sj.pay.bd@gmail.com"
                      autoComplete="email"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="admin-login-passcode"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Admin Passcode
                    </label>
                    <input
                      id="admin-login-passcode"
                      type="password"
                      value={passcodeInput}
                      onChange={(e) => setPasscodeInput(e.target.value)}
                      placeholder="Enter super_admin passcode"
                      autoComplete="current-password"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {authBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Verifying Passcode...
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 text-amber-400" />
                        Sign In with Passcode
                      </>
                    )}
                  </button>
                </form>
              )}

              {googleEnabled && (
                <div className="border-t border-slate-200 pt-5">
                  <button
                    type="button"
                    disabled={googleBusy}
                    onClick={() => void handleGoogleAdminLogin()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                  >
                    {googleBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Verifying Google Account...
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4 text-emerald-700" />
                        Sign In with Owner Google Account
                      </>
                    )}
                  </button>
                </div>
              )}

              {authError && (
                <FirebaseAuthAlert
                  error={authError}
                  alternativeHint="Super Admin Email + Passcode sign-in above works immediately without Google Sign-In."
                />
              )}
            </div>
          )}
        </section>

        {/* Developer Profile Mini Bio Card */}
        <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 font-display text-sm font-bold text-amber-400">
              JX
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Jahid ·{' '}
                <a
                  href="/dev"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/dev');
                  }}
                  className="underline decoration-amber-500/60 underline-offset-2 hover:text-amber-700"
                >
                  JAHID-X API v2
                </a>{' '}
                Architect
              </p>
              <p className="font-mono text-xs text-slate-600">
                Telegram: @DEVELOPER_JAHID_BHAI
              </p>
            </div>
          </div>
          <a
            href="https://t.me/DEVELOPER_JAHID_BHAI"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Send className="h-3.5 w-3.5 text-amber-600" />
            Contact Developer
          </a>
        </section>
      </main>
    );
  }

  // ==================== AUTHENTICATED CONSOLE ====================
  const {
    stats,
    settings,
    users,
    keys,
    whitelist,
    payments,
    sessions,
    requestLogs,
    me,
  } = overview;

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      {/* Top Bar Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Gateway Home
          </button>
          <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            BSC PayGate Admin Console
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Signed in as <strong className="text-slate-900">{me.email}</strong> ({me.role}) ·{' '}
            <a
              href="/dev"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/dev');
              }}
              className="font-semibold text-slate-900 underline decoration-amber-500/60 underline-offset-2 hover:text-amber-700"
            >
              JAHID-X API v2
            </a>{' '}
            Operations
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={overviewBusy}
            onClick={() => {
              void fetchOverview();
              void refreshLedger();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`h-4 w-4 ${overviewBusy ? 'animate-spin' : ''}`} />
            Refresh Data
          </button>
          <button
            type="button"
            onClick={() => {
              setAdminToken('');
              setOverview(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="h-4 w-4" />
            Lock Console
          </button>
        </div>
      </div>

      {overview.firestoreStatus?.permissionDenied && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3.5 text-sm text-amber-950"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">
              Firebase Firestore Write Permission Needed ({overview.firestoreStatus.projectId})
            </p>
            <p className="text-xs text-amber-900 leading-relaxed">
              The server could not write to Firestore database{' '}
              <code className="font-mono font-semibold">
                {overview.firestoreStatus.databaseId}
              </code>{' '}
              (PERMISSION_DENIED). Grant the server&apos;s runtime service account the{' '}
              <code className="font-mono font-semibold">roles/datastore.user</code> IAM role in
              Google Cloud IAM so all merchant accounts, API keys, and payment records save
              permanently to Firestore.
            </p>
          </div>
        </div>
      )}

      {/* Executive Metrics Strip */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-slate-200">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px">
          <div className="bg-white p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500">Verified Orders &amp; Volume</p>
            <p className="mt-1.5 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats.totalVerifiedOrders}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
              {stats.settledVolume} total settled · {stats.deliveredCallbacks} webhooks OK
            </p>
          </div>
          <div className="bg-white p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500">API Gateway Requests</p>
            <p className="mt-1.5 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats.totalRequests}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
              {stats.blockedRequests} blocked · {stats.activeSessions} active sessions
            </p>
          </div>
          <div className="bg-white p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500">Merchant Keys &amp; Users</p>
            <p className="mt-1.5 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats.activeKeys} Keys
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
              {stats.revokedKeys} revoked · {stats.activeUsers}/{stats.totalUsers} active users
            </p>
          </div>
          <div className="bg-white p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500">Redirect Domain Whitelist</p>
            <p className="mt-1.5 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats.activeDomains} Hosts
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600">
              {settings.enforceRedirectWhitelist ? 'Whitelist Enforced' : 'Whitelist Paused'} ·{' '}
              {settings.requireMerchantKey ? 'Keys Required' : 'Keys Optional'}
            </p>
          </div>
        </div>
      </section>

      {(actionError || actionNotice) && (
        <div
          role={actionError ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-3 text-sm font-medium ${
            actionError
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {actionError || actionNotice}
        </div>
      )}

      {/* Main Console Surface */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {/* Console Tabs */}
        <div
          role="tablist"
          aria-label="Admin console sections"
          className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 sm:px-6"
        >
          {[
            { id: 'payments' as const, label: `Payment History (${payments.length})`, icon: ShieldCheck },
            { id: 'requests' as const, label: `Request Logs (${requestLogs.length})`, icon: Activity },
            { id: 'users' as const, label: `Users (${users.length})`, icon: Users },
            { id: 'keys' as const, label: `Merchant Keys (${keys.length})`, icon: KeyRound },
            { id: 'whitelist' as const, label: `Domain Whitelist (${whitelist.length})`, icon: Globe },
            { id: 'policy' as const, label: 'Gateway Policy & Bio', icon: Sliders },
          ].map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selected
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="p-5 sm:p-6">
          {/* ==================== TAB 1: FULL PAYMENT HISTORY ==================== */}
          {activeTab === 'payments' && (
            <div className="space-y-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Unmasked Payment History &amp; Settlement Inspector
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600">
                    Inspect full unmasked TxHashes, sender/receiver BEP-20 addresses, callback targets,
                    HTTP delivery codes, and return URLs.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="relative w-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="search"
                      value={paymentSearch}
                      onChange={(e) => setPaymentSearch(e.target.value)}
                      placeholder="Order, TxHash, address..."
                      className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <select
                    aria-label="Filter payments by callback status"
                    value={paymentCbFilter}
                    onChange={(e) =>
                      setPaymentCbFilter(
                        e.target.value as 'all' | 'delivered' | 'failed' | 'none'
                      )
                    }
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    <option value="all">All Callbacks</option>
                    <option value="delivered">Delivered</option>
                    <option value="failed">Failed</option>
                    <option value="none">No Callback</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                {filteredPayments.length === 0 ? (
                  <p className="py-10 text-center text-sm text-slate-500">
                    No payment records match your filter.
                  </p>
                ) : (
                  <table className="w-full border-collapse text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                        <th className="py-3 pr-4">Order ID</th>
                        <th className="py-3 pr-4">Domain</th>
                        <th className="py-3 pr-4">Full TxHash</th>
                        <th className="py-3 pr-4 text-right">Amount</th>
                        <th className="py-3 pr-4">Callback</th>
                        <th className="py-3 pr-4">Verified At</th>
                        <th className="py-3 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPayments.map((pay) => {
                        const isExpanded = expandedPaymentId === pay.id;
                        return (
                          <Fragment key={pay.id}>
                            <tr className="hover:bg-slate-50/70">
                              <td className="py-3 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {pay.uniqueId}
                              </td>
                              <td className="py-3 pr-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                                {pay.merchantDomain}
                              </td>
                              <td className="py-3 pr-4 font-mono text-xs text-slate-700">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate max-w-[160px]" title={pay.txHash}>
                                    {pay.txHash}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Copy TxHash for ${pay.uniqueId}`}
                                    onClick={() => void copyText(pay.txHash, `tx_${pay.id}`)}
                                    className="text-slate-400 hover:text-slate-900 cursor-pointer shrink-0"
                                  >
                                    {copiedId === `tx_${pay.id}` ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>
                              </td>
                              <td className="py-3 pr-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                                {pay.amount} {pay.token}
                              </td>
                              <td className="py-3 pr-4 text-xs whitespace-nowrap">
                                {pay.callbackStatus === 'delivered' ? (
                                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    HTTP {pay.callbackHttpCode ?? 200}
                                  </span>
                                ) : pay.callbackStatus === 'failed' ? (
                                  <span className="inline-flex items-center gap-1 font-medium text-red-700">
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                    Failed
                                  </span>
                                ) : (
                                  <span className="text-slate-400">None</span>
                                )}
                              </td>
                              <td className="py-3 pr-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                                {new Date(pay.verifiedAt).toLocaleString()}
                              </td>
                              <td className="py-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedPaymentId(isExpanded ? null : pay.id)
                                  }
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  {isExpanded ? (
                                    <>
                                      Hide
                                      <ChevronUp className="h-3.5 w-3.5" />
                                    </>
                                  ) : (
                                    <>
                                      Inspect
                                      <ChevronDown className="h-3.5 w-3.5" />
                                    </>
                                  )}
                                </button>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr key={`${pay.id}-detail`} className="bg-slate-50">
                                <td colSpan={7} className="p-4">
                                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
                                    <div>
                                      <p className="text-slate-500">Full TxHash</p>
                                      <p className="mt-0.5 font-mono text-slate-900 break-all">
                                        {pay.txHash}
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-slate-500">Receiver BSC Address</p>
                                      <p className="mt-0.5 font-mono text-slate-900 break-all">
                                        {pay.receiverAddress}
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-slate-500">Sender BSC Address</p>
                                      <p className="mt-0.5 font-mono text-slate-900 break-all">
                                        {pay.senderAddress}
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-slate-500">Block &amp; Engine</p>
                                      <p className="mt-0.5 font-mono text-slate-900 tabular-nums">
                                        Block #{pay.blockNumber} ·{' '}
                                        <a
                                          href="/dev"
                                          onClick={(e) => {
                                            e.preventDefault();
                                            onNavigate('/dev');
                                          }}
                                          className="underline decoration-amber-500/60 underline-offset-2 hover:text-amber-700"
                                        >
                                          {pay.verificationEngine || 'JAHID-X API v2'}
                                        </a>
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-slate-500">Callback Target</p>
                                      <p className="mt-0.5 font-mono text-slate-900 break-all">
                                        {pay.callbackTarget || 'None'}
                                        {pay.callbackError ? ` (${pay.callbackError})` : ''}
                                      </p>
                                    </div>
                                    <div>
                                      <p className="text-slate-500">Return URL &amp; Signature</p>
                                      <p className="mt-0.5 font-mono text-slate-900 break-all">
                                        {pay.returnUrl || 'None'} ·{' '}
                                        {pay.callbackSigned ? 'HMAC Signed' : 'Unsigned'}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-3">
                                    <a
                                      href={`https://bscscan.com/tx/${encodeURIComponent(pay.txHash)}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
                                    >
                                      View on BscScan
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void copyText(JSON.stringify(pay, null, 2), `json_${pay.id}`)
                                      }
                                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                                    >
                                      {copiedId === `json_${pay.id}` ? (
                                        <>
                                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                                          Copied Full JSON
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="h-3.5 w-3.5" />
                                          Copy Raw Record JSON
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 2: ALL GATEWAY REQUEST LOGS & SESSIONS ==================== */}
          {activeTab === 'requests' && (
            <div className="space-y-8">
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      All Gateway API Requests &amp; Policy Decisions
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600">
                      Every incoming checkout creation, invoice lookup, and verification request
                      (including blocked keys, unauthorized domains, and replay attempts).
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <div className="relative w-52">
                      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="search"
                        value={requestSearch}
                        onChange={(e) => setRequestSearch(e.target.value)}
                        placeholder="Endpoint, domain, order..."
                        className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                    <select
                      aria-label="Filter request outcome"
                      value={requestOutcomeFilter}
                      onChange={(e) =>
                        setRequestOutcomeFilter(
                          e.target.value as 'all' | 'allowed' | 'blocked' | 'error'
                        )
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      <option value="all">All Outcomes</option>
                      <option value="allowed">Allowed (2xx)</option>
                      <option value="blocked">Blocked (401/403/409)</option>
                      <option value="error">Errors</option>
                    </select>
                    {requestLogs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleClearRequestLogs()}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  {filteredRequests.length === 0 ? (
                    <p className="py-8 text-center text-sm text-slate-500">
                      No API gateway requests recorded yet matching this filter.
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 font-semibold text-slate-500">
                          <th className="py-2.5 pr-3">Time</th>
                          <th className="py-2.5 pr-3">Endpoint</th>
                          <th className="py-2.5 pr-3">Status</th>
                          <th className="py-2.5 pr-3">Order / Domain</th>
                          <th className="py-2.5 pr-3">Auth</th>
                          <th className="py-2.5 pr-3">Detail</th>
                          <th className="py-2.5 text-right">Info</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredRequests.map((log) => {
                          const open = expandedRequestId === log.id;
                          return (
                            <Fragment key={log.id}>
                              <tr className="hover:bg-slate-50/70">
                                <td className="py-2.5 pr-3 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                                  {new Date(log.timestamp).toLocaleTimeString()}
                                </td>
                                <td className="py-2.5 pr-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                                  {log.endpoint}
                                </td>
                                <td className="py-2.5 pr-3 font-mono font-semibold tabular-nums whitespace-nowrap">
                                  <span
                                    className={
                                      log.outcome === 'allowed'
                                        ? 'text-emerald-700'
                                        : log.outcome === 'blocked'
                                        ? 'text-red-700'
                                        : 'text-amber-700'
                                    }
                                  >
                                    {log.httpStatus}
                                  </span>
                                </td>
                                <td className="py-2.5 pr-3 font-mono text-slate-700 max-w-[180px] truncate">
                                  {log.uniqueId || '—'} · {log.merchantDomain || '—'}
                                </td>
                                <td className="py-2.5 pr-3 font-mono text-slate-600 max-w-[130px] truncate">
                                  {log.keyPrefix
                                    ? `key:${log.keyPrefix.slice(0, 10)}..`
                                    : log.authMode}
                                </td>
                                <td className="py-2.5 pr-3 text-slate-600 max-w-[200px] truncate">
                                  {log.detail}
                                </td>
                                <td className="py-2.5 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => setExpandedRequestId(open ? null : log.id)}
                                    className="font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                                  >
                                    {open ? 'Hide' : 'View'}
                                  </button>
                                </td>
                              </tr>
                              {open && (
                                <tr key={`${log.id}-raw`} className="bg-slate-50">
                                  <td colSpan={7} className="p-3 font-mono text-xs text-slate-700">
                                    <div className="grid gap-2 sm:grid-cols-3">
                                      <span>Client IP: {log.clientIpMasked}</span>
                                      <span>
                                        Amount:{' '}
                                        {log.amount
                                          ? `${log.amount} ${log.token || ''}`
                                          : 'N/A'}
                                      </span>
                                      <span>Receiver: {log.receiverAddress || 'N/A'}</span>
                                      <span className="sm:col-span-3 break-all">
                                        TxHash: {log.txHash || 'N/A'} · Detail: {log.detail}
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {/* Active / Historical Checkout Sessions */}
              <div className="border-t border-slate-200 pt-6 space-y-3">
                <h3 className="font-display text-base font-bold text-slate-900">
                  Signed Checkout Sessions ({sessions.length})
                </h3>
                {sessions.length === 0 ? (
                  <p className="text-xs text-slate-500">No checkout sessions created yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 font-semibold text-slate-500">
                          <th className="py-2.5 pr-4">Order ID</th>
                          <th className="py-2.5 pr-4">Domain</th>
                          <th className="py-2.5 pr-4">Receiver Wallet</th>
                          <th className="py-2.5 pr-4 text-right">Amount</th>
                          <th className="py-2.5 pr-4">Session Status</th>
                          <th className="py-2.5">Expires At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sessions.slice(0, 20).map((ses) => {
                          const expired = new Date(ses.expiresAt).getTime() <= Date.now();
                          return (
                            <tr key={ses.sid}>
                              <td className="py-2.5 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {ses.uniqueId}
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-slate-600 whitespace-nowrap">
                                {ses.merchantDomain}
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-slate-700 truncate max-w-[180px]">
                                {ses.receiverAddress}
                              </td>
                              <td className="py-2.5 pr-4 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                                {ses.amount} {ses.token}
                              </td>
                              <td className="py-2.5 pr-4 whitespace-nowrap">
                                {ses.verifiedInLedger ? (
                                  <span className="font-medium text-emerald-700">
                                    Paid &amp; Locked
                                  </span>
                                ) : expired ? (
                                  <span className="text-slate-400">Expired</span>
                                ) : (
                                  <span className="font-medium text-amber-700">
                                    Awaiting Payment
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                                {new Date(ses.expiresAt).toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 3: USER MANAGEMENT ==================== */}
          {activeTab === 'users' && (
            <div className="space-y-6">
              <form
                onSubmit={handleCreateUser}
                className="rounded-lg bg-slate-50 p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Register Merchant or Admin Account
                    </h2>
                    <p className="text-xs text-slate-600">
                      Registered users can sign in on{' '}
                      <span className="font-mono">/merchant</span> to update their Merchant Name,
                      wallets, keys, and checkout links.
                    </p>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-12 items-end">
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="admin-user-name"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Full Name
                    </label>
                    <input
                      id="admin-user-name"
                      type="text"
                      required
                      value={newUserName}
                      onChange={(e) => setNewUserName(e.target.value)}
                      placeholder="Karim Ahmed"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label
                      htmlFor="admin-user-email"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Email Address
                    </label>
                    <input
                      id="admin-user-email"
                      type="email"
                      required
                      value={newUserEmail}
                      onChange={(e) => setNewUserEmail(e.target.value)}
                      placeholder="merchant@example.com"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="admin-user-merchant-name"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Merchant Display Name
                    </label>
                    <input
                      id="admin-user-merchant-name"
                      type="text"
                      value={newUserMerchantName}
                      onChange={(e) => setNewUserMerchantName(e.target.value)}
                      placeholder="Dhaka Digital Store"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="admin-user-role"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Role
                    </label>
                    <select
                      id="admin-user-role"
                      value={newUserRole}
                      onChange={(e) => setNewUserRole(e.target.value as AdminUserRole)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      <option value="merchant">merchant</option>
                      <option value="viewer">viewer</option>
                      <option value="super_admin">super_admin</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-12 items-end">
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="admin-user-domain"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Default Domain (Optional)
                    </label>
                    <input
                      id="admin-user-domain"
                      type="text"
                      value={newUserDomain}
                      onChange={(e) => setNewUserDomain(e.target.value)}
                      placeholder="store.example.com"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label
                      htmlFor="admin-user-receiver"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Default BSC Wallet (Optional)
                    </label>
                    <input
                      id="admin-user-receiver"
                      type="text"
                      value={newUserReceiver}
                      onChange={(e) => setNewUserReceiver(e.target.value)}
                      placeholder="0x..."
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="admin-user-password"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Portal Password (Min 8 chars)
                    </label>
                    <input
                      id="admin-user-password"
                      type="password"
                      value={newUserPassword}
                      onChange={(e) => setNewUserPassword(e.target.value)}
                      placeholder="For /merchant login"
                      autoComplete="new-password"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={userBusy}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="h-4 w-4" />
                      Register User
                    </button>
                  </div>
                </div>
              </form>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                      <th className="py-3 pr-4">Name &amp; Merchant Brand</th>
                      <th className="py-3 pr-4">Email</th>
                      <th className="py-3 pr-4">Default Domain</th>
                      <th className="py-3 pr-4">Portal Auth</th>
                      <th className="py-3 pr-4">Role</th>
                      <th className="py-3 pr-4">Status</th>
                      <th className="py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {users.map((u) => {
                      const isEditing = editingUserId === u.id;
                      return (
                        <Fragment key={u.id}>
                          <tr>
                            <td className="py-3 pr-4 whitespace-nowrap">
                              <p className="font-medium text-slate-900">
                                {u.merchantName || u.name}
                              </p>
                              {u.merchantName && u.merchantName !== u.name && (
                                <p className="text-xs text-slate-500">Owner: {u.name}</p>
                              )}
                            </td>
                            <td className="py-3 pr-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                              {u.email}
                            </td>
                            <td className="py-3 pr-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                              {u.defaultMerchantDomain || '—'}
                            </td>
                            <td className="py-3 pr-4 text-xs text-slate-600 whitespace-nowrap">
                              {u.hasPassword ? 'Password + Google' : 'Google Only'}
                            </td>
                            <td className="py-3 pr-4">
                              <select
                                aria-label={`Role for ${u.email}`}
                                value={u.role}
                                onChange={(e) =>
                                  void handleUpdateUser(u.id, {
                                    role: e.target.value as AdminUserRole,
                                  })
                                }
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800"
                              >
                                <option value="super_admin">super_admin</option>
                                <option value="merchant">merchant</option>
                                <option value="viewer">viewer</option>
                              </select>
                            </td>
                            <td className="py-3 pr-4 whitespace-nowrap">
                              <span
                                className={`text-xs font-semibold ${
                                  u.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                                }`}
                              >
                                {u.status === 'active' ? 'Active' : 'Suspended'}
                              </span>
                            </td>
                            <td className="py-3 text-right whitespace-nowrap space-x-2">
                              <button
                                type="button"
                                onClick={() => startEditUser(u)}
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                {isEditing ? 'Close' : 'Edit / Password'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdateUser(u.id, {
                                    status: u.status === 'active' ? 'suspended' : 'active',
                                  })
                                }
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                {u.status === 'active' ? 'Suspend' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteUser(u.id, u.email)}
                                className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                          {isEditing && (
                            <tr className="bg-slate-50">
                              <td colSpan={7} className="p-4">
                                <form
                                  onSubmit={(e) => void handleSaveUserEdit(e, u.id)}
                                  className="grid gap-3 sm:grid-cols-12 items-end"
                                >
                                  <div className="sm:col-span-3">
                                    <label className="block text-xs font-medium text-slate-700">
                                      Merchant Display Name
                                    </label>
                                    <input
                                      type="text"
                                      value={editMerchantName}
                                      onChange={(e) => setEditMerchantName(e.target.value)}
                                      placeholder="Store Name"
                                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                                    />
                                  </div>
                                  <div className="sm:col-span-3">
                                    <label className="block text-xs font-medium text-slate-700">
                                      Default Domain
                                    </label>
                                    <input
                                      type="text"
                                      value={editUserDomain}
                                      onChange={(e) => setEditUserDomain(e.target.value)}
                                      placeholder="shop.example.com"
                                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900"
                                    />
                                  </div>
                                  <div className="sm:col-span-3">
                                    <label className="block text-xs font-medium text-slate-700">
                                      Default BSC Wallet
                                    </label>
                                    <input
                                      type="text"
                                      value={editUserReceiver}
                                      onChange={(e) => setEditUserReceiver(e.target.value)}
                                      placeholder="0x..."
                                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900"
                                    />
                                  </div>
                                  <div className="sm:col-span-2">
                                    <label className="block text-xs font-medium text-slate-700">
                                      Reset Password
                                    </label>
                                    <input
                                      type="password"
                                      value={editUserPassword}
                                      onChange={(e) => setEditUserPassword(e.target.value)}
                                      placeholder="Optional 8+ chars"
                                      autoComplete="new-password"
                                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                                    />
                                  </div>
                                  <div className="sm:col-span-1">
                                    <button
                                      type="submit"
                                      disabled={editUserBusy}
                                      className="w-full rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                                    >
                                      {editUserBusy ? '...' : 'Save'}
                                    </button>
                                  </div>
                                </form>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ==================== TAB 4: MERCHANT API KEYS ==================== */}
          {activeTab === 'keys' && (
            <div className="space-y-6">
              {newlyIssuedPlainKey && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-amber-900">
                        One-Time Merchant Secret Key — &ldquo;{newlyIssuedPlainKey.label}&rdquo;
                      </p>
                      <p className="mt-1 font-mono text-xs sm:text-sm font-bold text-slate-900 break-all">
                        {newlyIssuedPlainKey.plainKey}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void copyText(newlyIssuedPlainKey.plainKey, 'issued_key')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer"
                      >
                        {copiedId === 'issued_key' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                            Copied Secret
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copy Key
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewlyIssuedPlainKey(null)}
                        className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-amber-100/50 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <form
                onSubmit={handleIssueKey}
                className="rounded-lg bg-slate-50 p-4 sm:p-5 grid gap-3 sm:grid-cols-12 items-end"
              >
                <div className="sm:col-span-4">
                  <label
                    htmlFor="admin-key-label"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Key Label
                  </label>
                  <input
                    id="admin-key-label"
                    type="text"
                    required
                    value={newKeyLabel}
                    onChange={(e) => setNewKeyLabel(e.target.value)}
                    placeholder="Production Storefront Key"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label
                    htmlFor="admin-key-user"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Assign to User
                  </label>
                  <select
                    id="admin-key-user"
                    value={newKeyUserId}
                    onChange={(e) => setNewKeyUserId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    {users
                      .filter((u) => u.status === 'active')
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.email}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label
                    htmlFor="admin-key-domain"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Scope Domain (Optional)
                  </label>
                  <input
                    id="admin-key-domain"
                    type="text"
                    value={newKeyDomain}
                    onChange={(e) => setNewKeyDomain(e.target.value)}
                    placeholder="shop.example.com"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={keyBusy}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="h-4 w-4 text-amber-400" />
                    Issue Key
                  </button>
                </div>
              </form>

              <div className="overflow-x-auto">
                {keys.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    No merchant API keys issued yet.
                  </p>
                ) : (
                  <table className="w-full border-collapse text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                        <th className="py-3 pr-4">Label</th>
                        <th className="py-3 pr-4">Masked Key</th>
                        <th className="py-3 pr-4">Owner</th>
                        <th className="py-3 pr-4">Domain Scope</th>
                        <th className="py-3 pr-4 text-right">Requests</th>
                        <th className="py-3 pr-4">Status</th>
                        <th className="py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {keys.map((k) => (
                        <tr key={k.id}>
                          <td className="py-3 pr-4 font-medium text-slate-900 whitespace-nowrap">
                            {k.label}
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                            {k.keyMasked}
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                            {k.userEmail}
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                            {k.allowedDomain || 'Any whitelisted domain'}
                          </td>
                          <td className="py-3 pr-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {k.usageCount}
                          </td>
                          <td className="py-3 pr-4 whitespace-nowrap">
                            <span
                              className={`text-xs font-semibold ${
                                k.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {k.status === 'active' ? 'Active' : 'Revoked'}
                            </span>
                          </td>
                          <td className="py-3 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() =>
                                void handleToggleKeyStatus(
                                  k.id,
                                  k.status === 'active' ? 'revoked' : 'active'
                                )
                              }
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              {k.status === 'active' ? 'Revoke' : 'Restore'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteKey(k.id)}
                              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 5: REDIRECT DOMAIN WHITELIST ==================== */}
          {activeTab === 'whitelist' && (
            <div className="space-y-6">
              <form
                onSubmit={handleAddWhitelistDomain}
                className="rounded-lg bg-slate-50 p-4 sm:p-5 grid gap-3 sm:grid-cols-12 items-end"
              >
                <div className="sm:col-span-4">
                  <label
                    htmlFor="admin-wl-domain"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Approved Domain (supports *.domain)
                  </label>
                  <input
                    id="admin-wl-domain"
                    type="text"
                    required
                    value={newDomainInput}
                    onChange={(e) => setNewDomainInput(e.target.value)}
                    placeholder="shop.example.com"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label
                    htmlFor="admin-wl-notes"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Notes (Optional)
                  </label>
                  <input
                    id="admin-wl-notes"
                    type="text"
                    value={newDomainNotes}
                    onChange={(e) => setNewDomainNotes(e.target.value)}
                    placeholder="Client storefront & webhook host"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2 flex items-center gap-2 pb-2">
                  <input
                    id="admin-wl-subdomains"
                    type="checkbox"
                    checked={newDomainSubdomains}
                    onChange={(e) => setNewDomainSubdomains(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-slate-900"
                  />
                  <label
                    htmlFor="admin-wl-subdomains"
                    className="text-xs font-medium text-slate-700"
                  >
                    *.subdomains
                  </label>
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={whitelistBusy}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    Allow Host
                  </button>
                </div>
              </form>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                      <th className="py-3 pr-4">Whitelisted Domain</th>
                      <th className="py-3 pr-4">Subdomains</th>
                      <th className="py-3 pr-4">Notes</th>
                      <th className="py-3 pr-4">Added By</th>
                      <th className="py-3 pr-4">Status</th>
                      <th className="py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {whitelist.map((d) => (
                      <tr key={d.id}>
                        <td className="py-3 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {d.domain}
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleWhitelist(d.id, {
                                allowSubdomains: !d.allowSubdomains,
                              })
                            }
                            className="rounded border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            {d.allowSubdomains ? `*.${d.domain}` : 'Exact host only'}
                          </button>
                        </td>
                        <td className="py-3 pr-4 text-xs text-slate-600">{d.notes || '—'}</td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-500 whitespace-nowrap">
                          {d.addedBy}
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <span
                            className={`text-xs font-semibold ${
                              d.status === 'active' ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {d.status === 'active' ? 'Active' : 'Disabled'}
                          </span>
                        </td>
                        <td className="py-3 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleWhitelist(d.id, {
                                status: d.status === 'active' ? 'disabled' : 'active',
                              })
                            }
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            {d.status === 'active' ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteWhitelist(d.id, d.domain)}
                            className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ==================== TAB 6: POLICY & DEVELOPER BIO ==================== */}
          {activeTab === 'policy' && (
            <div className="space-y-8">
              <div className="divide-y divide-slate-200 rounded-lg bg-slate-50 px-5">
                <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Enforce Redirect Domain Whitelist
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      When enabled, <code className="font-mono">/api/payments/create</code> and{' '}
                      <code className="font-mono">/api/verify-payment</code> reject unapproved
                      merchant domains, callback webhook hosts, and return URLs with HTTP 403.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={policyBusy}
                    onClick={() =>
                      void handleUpdateSettings({
                        enforceRedirectWhitelist: !settings.enforceRedirectWhitelist,
                      })
                    }
                    className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      settings.enforceRedirectWhitelist
                        ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                        : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {settings.enforceRedirectWhitelist ? 'Enforced (ON)' : 'Bypassed (OFF)'}
                  </button>
                </div>

                <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Require Active Merchant Bearer API Key
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      When enabled, external storefront requests to{' '}
                      <code className="font-mono">POST /api/payments/create</code> must send an
                      active <code className="font-mono">Authorization: Bearer jxk_live_...</code>{' '}
                      token issued under Merchant Keys.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={policyBusy}
                    onClick={() =>
                      void handleUpdateSettings({
                        requireMerchantKey: !settings.requireMerchantKey,
                      })
                    }
                    className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      settings.requireMerchantKey
                        ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                        : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {settings.requireMerchantKey ? 'Required (ON)' : 'Optional (OFF)'}
                  </button>
                </div>
              </div>

              {/* Developer Profile & Bio Card */}
              <div className="border-t border-slate-200 pt-6 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-900 font-display text-base font-bold text-amber-400">
                    JX
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-500">
                      Developer Profile ·{' '}
                      <a
                        href="/dev"
                        onClick={(e) => {
                          e.preventDefault();
                          onNavigate('/dev');
                        }}
                        className="font-semibold text-slate-700 underline decoration-amber-500/60 underline-offset-2 hover:text-amber-700"
                      >
                        JAHID-X API v2
                      </a>{' '}
                      Architect
                    </p>
                    <h3 className="mt-0.5 font-display text-lg font-bold text-slate-900">
                      Jahid
                    </h3>
                    <p className="mt-1 text-xs sm:text-sm text-slate-600">
                      Contact directly on Telegram for custom BEP-20 gateway integrations, webhook
                      security audits, and dedicated merchant deployments.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href="https://t.me/DEVELOPER_JAHID_BHAI"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Send className="h-3.5 w-3.5 text-amber-400" />
                    Telegram: @DEVELOPER_JAHID_BHAI
                    <ExternalLink className="h-3.5 w-3.5 text-slate-300" />
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      void copyText('@DEVELOPER_JAHID_BHAI', 'bio_tg');
                      setCopiedBioTelegram(true);
                      setTimeout(() => setCopiedBioTelegram(false), 1800);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedBioTelegram ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Handle
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
