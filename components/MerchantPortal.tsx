'use client';

import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Store,
  UserCheck,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { MerchantKeyRecord, SanitizedAdminUser } from '@/lib/adminStore';
import {
  DEFAULT_DEMO_RECEIVER_ADDRESS,
  type VerifiedPaymentRecord,
} from '@/lib/bscVerifier';
import { auth, formatFirebaseAuthError } from '@/lib/firebaseBackup';
import { parseJsonResponse } from '@/lib/httpClient';
import { FirebaseAuthAlert } from './FirebaseAuthAlert';
import { useGateway } from './GatewayProvider';

interface MerchantPortalSessionItem {
  sid: string;
  uniqueId: string;
  receiverAddress: string;
  amount: string;
  token: string;
  merchantName: string;
  merchantDomain: string;
  payUrl: string;
  createdAt: string;
  expiresAt: string;
  verifiedInLedger: boolean;
}

interface MerchantPortalOverview {
  me: SanitizedAdminUser;
  googleSignInEnabled: boolean;
  domainWhitelisted: boolean;
  stats: {
    activeKeys: number;
    totalVerifiedOrders: number;
    settledVolume: string;
    activeSessions: number;
  };
  keys: Omit<MerchantKeyRecord, 'keyHash'>[];
  payments: VerifiedPaymentRecord[];
  sessions: MerchantPortalSessionItem[];
}

type MerchantTab = 'profile' | 'checkout' | 'keys' | 'history';

function randomOrderId(): string {
  return `ORD-${Math.floor(1000 + Math.random() * 9000)}`;
}

export function MerchantPortal() {
  const router = useRouter();
  const { merchantToken, setMerchantToken } = useGateway();

  const onNavigate = (path: string) => {
    router.push(path);
  };

  const [overview, setOverview] = useState<MerchantPortalOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);

  // Sign-In state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // Portal feedback & tabs
  const [activeTab, setActiveTab] = useState<MerchantTab>('profile');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Profile / Merchant Name editor state
  const [profileName, setProfileName] = useState('');
  const [merchantName, setMerchantName] = useState('');
  const [receiverWallet, setReceiverWallet] = useState('');
  const [merchantDomain, setMerchantDomain] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);

  // Quick Signed Checkout Link generator
  const [orderId, setOrderId] = useState('ORD-6180');
  const [orderAmount, setOrderAmount] = useState('25.00');
  const [orderToken, setOrderToken] = useState('USDT (BEP-20)');
  const [orderReceiver, setOrderReceiver] = useState(DEFAULT_DEMO_RECEIVER_ADDRESS);
  const [orderDomain, setOrderDomain] = useState('demo.local');
  const [orderCallbackUrl, setOrderCallbackUrl] = useState('');
  const [orderReturnUrl, setOrderReturnUrl] = useState('');
  const [orderCreating, setOrderCreating] = useState(false);
  const [createdPayUrl, setCreatedPayUrl] = useState('');

  // Merchant API Keys
  const [newKeyLabel, setNewKeyLabel] = useState('');
  const [newKeyDomain, setNewKeyDomain] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [newlyIssuedKey, setNewlyIssuedKey] = useState<{
    label: string;
    plainKey: string;
  } | null>(null);
  const [copiedTag, setCopiedTag] = useState<string | null>(null);

  useEffect(() => {
    setOrderId(randomOrderId());
  }, []);

  const copyText = async (value: string, tag: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTag(tag);
      setTimeout(() => setCopiedTag((prev) => (prev === tag ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const loadOverview = useCallback(
    async (tokOverride?: string) => {
      const tok = tokOverride || merchantToken;
      if (!tok) return;
      setLoadingOverview(true);
      setErrorMsg('');
      try {
        const res = await fetch('/api/merchant-portal/overview', {
          headers: { Authorization: `Bearer ${tok}` },
        });
        const parsed = await parseJsonResponse<MerchantPortalOverview>(
          res,
          'Unable to load merchant dashboard.'
        );
        if (!parsed.ok || !parsed.data) {
          if (res.status === 401 || res.status === 403) {
            setMerchantToken('');
            setOverview(null);
            setAuthError(parsed.error || 'Merchant session expired.');
            return;
          }
          throw new Error(parsed.error || 'Unable to load merchant dashboard.');
        }
        const typed = parsed.data;
        setOverview(typed);
        setProfileName(typed.me.name || '');
        setMerchantName(typed.me.merchantName || typed.me.name || '');
        setReceiverWallet(
          typed.me.receiverBscAddress || DEFAULT_DEMO_RECEIVER_ADDRESS
        );
        setMerchantDomain(typed.me.defaultMerchantDomain || '');
        setOrderReceiver(
          typed.me.receiverBscAddress || DEFAULT_DEMO_RECEIVER_ADDRESS
        );
        setOrderDomain(typed.me.defaultMerchantDomain || 'demo.local');
        setNewKeyDomain(typed.me.defaultMerchantDomain || '');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load portal.');
      } finally {
        setLoadingOverview(false);
      }
    },
    [merchantToken, setMerchantToken]
  );

  useEffect(() => {
    if (merchantToken) {
      void loadOverview(merchantToken);
    }
  }, [merchantToken, loadOverview]);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginEmail.trim() || !loginPassword) {
      setAuthError('Enter your registered email and password.');
      return;
    }
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await fetch('/api/merchant-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail.trim(),
          password: loginPassword,
        }),
      });
      const parsed = await parseJsonResponse<{ token?: string }>(
        res,
        'Merchant sign-in failed.'
      );
      if (!parsed.ok || !parsed.data?.token) {
        throw new Error(parsed.error || 'Merchant sign-in failed.');
      }
      setLoginPassword('');
      setMerchantToken(String(parsed.data.token));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleMerchantLogin = async () => {
    setGoogleBusy(true);
    setAuthError('');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/merchant-auth/google-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      const parsed = await parseJsonResponse<{ token?: string }>(
        res,
        'Google sign-in not authorized for Merchant Portal.'
      );
      if (!parsed.ok || !parsed.data?.token) {
        throw new Error(
          parsed.error || 'Google sign-in not authorized for Merchant Portal.'
        );
      }
      setMerchantToken(String(parsed.data.token));
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSaving(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch('/api/merchant-portal/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${merchantToken}`,
        },
        body: JSON.stringify({
          name: profileName.trim(),
          merchantName: merchantName.trim(),
          receiverBscAddress: receiverWallet.trim(),
          defaultMerchantDomain: merchantDomain.trim(),
          newPassword: newPassword || undefined,
        }),
      });
      const parsed = await parseJsonResponse<{ user?: { merchantName?: string } }>(
        res,
        'Could not save merchant profile.'
      );
      if (!parsed.ok || !parsed.data?.user) {
        throw new Error(parsed.error || 'Could not save merchant profile.');
      }
      setNewPassword('');
      setNoticeMsg(
        `Saved Merchant Name "${parsed.data.user.merchantName}" & store settings.`
      );
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleCreateCheckoutLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderCreating(true);
    setErrorMsg('');
    setNoticeMsg('');
    setCreatedPayUrl('');
    try {
      const res = await fetch('/api/merchant-portal/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${merchantToken}`,
        },
        body: JSON.stringify({
          uniqueId: orderId.trim(),
          amount: orderAmount.trim(),
          token: orderToken,
          receiverAddress: orderReceiver.trim(),
          merchantDomain: orderDomain.trim(),
          callbackUrl: orderCallbackUrl.trim(),
          returnUrl: orderReturnUrl.trim(),
        }),
      });
      const parsed = await parseJsonResponse<{
        pay_url?: string;
        merchantName?: string;
      }>(res, 'Unable to generate payment link.');
      if (!parsed.ok || !parsed.data?.pay_url) {
        throw new Error(parsed.error || 'Unable to generate payment link.');
      }
      setCreatedPayUrl(String(parsed.data.pay_url));
      setOrderId(randomOrderId());
      setNoticeMsg(
        `Generated signed checkout URL for "${parsed.data.merchantName || 'Merchant'}".`
      );
      await loadOverview();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to generate payment link.'
      );
    } finally {
      setOrderCreating(false);
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setKeyBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch('/api/merchant-portal/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${merchantToken}`,
        },
        body: JSON.stringify({
          label: newKeyLabel.trim(),
          allowedDomain: newKeyDomain.trim() || undefined,
        }),
      });
      const parsed = await parseJsonResponse<{
        key?: { label: string };
        plainKey?: string;
      }>(res, 'Unable to create Merchant API key.');
      if (!parsed.ok || !parsed.data?.key || !parsed.data.plainKey) {
        throw new Error(parsed.error || 'Unable to create Merchant API key.');
      }
      setNewlyIssuedKey({
        label: parsed.data.key.label,
        plainKey: parsed.data.plainKey,
      });
      setNewKeyLabel('');
      setNoticeMsg('Issued new Merchant API key. Copy the secret key now.');
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create key.');
    } finally {
      setKeyBusy(false);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch(
        `/api/merchant-portal/keys/${encodeURIComponent(keyId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${merchantToken}`,
          },
          body: JSON.stringify({ status: 'revoked' }),
        }
      );
      const parsed = await parseJsonResponse<{ key?: { label: string } }>(
        res,
        'Unable to revoke key.'
      );
      if (!parsed.ok || !parsed.data?.key) {
        throw new Error(parsed.error || 'Unable to revoke key.');
      }
      setNoticeMsg(`Revoked key "${parsed.data.key.label}".`);
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to revoke key.');
    }
  };

  // ==================== MERCHANT SIGN-IN VIEW ====================
  if (!merchantToken || !overview) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-12 sm:px-6 space-y-6">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Gateway Home
        </button>

        <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-start gap-3.5 border-b border-slate-200 pb-5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-amber-400">
              <Store className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                Merchant Self-Service Portal
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Sign in with your Admin-registered account to rename your{' '}
                <strong className="text-slate-900">Merchant Display Name</strong>, set
                your default BEP-20 wallet, manage API keys, and inspect your store
                payments powered by{' '}
                <a
                  href="/dev"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/dev');
                  }}
                  className="font-semibold text-amber-700 hover:underline"
                >
                  JAHID-X API v2
                </a>
                .
              </p>
            </div>
          </div>

          <form onSubmit={handlePasswordLogin} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="merchant-login-email"
                className="block text-sm font-medium text-slate-800"
              >
                Registered Merchant Email
              </label>
              <input
                id="merchant-login-email"
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="merchant@yourshop.com"
                autoComplete="email"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="merchant-login-password"
                className="block text-sm font-medium text-slate-800"
              >
                Portal Password
              </label>
              <input
                id="merchant-login-password"
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Password assigned by Admin"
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
                  Signing In...
                </>
              ) : (
                <>
                  <Lock className="h-4 w-4 text-amber-400" />
                  Sign In to Merchant Portal
                </>
              )}
            </button>
          </form>

          <div className="mt-5 border-t border-slate-200 pt-5 space-y-3">
            <button
              type="button"
              disabled={googleBusy}
              onClick={() => void handleGoogleMerchantLogin()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
            >
              {googleBusy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Verifying Google Account...
                </>
              ) : (
                <>
                  <UserCheck className="h-4 w-4 text-emerald-700" />
                  Sign In with Registered Google Email
                </>
              )}
            </button>
            <p className="text-xs text-slate-500">
              Need an account? Ask the gateway Admin to register your email under{' '}
              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/admin');
                }}
                className="font-medium text-slate-700 underline"
              >
                Admin Console &rarr; Users
              </a>
              .
            </p>
          </div>

          {authError && (
            <FirebaseAuthAlert
              error={authError}
              alternativeHint="Registered Email + Portal Password sign-in above works immediately without Google Sign-In."
              className="mt-4"
            />
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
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
                  className="text-amber-700 hover:underline"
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

  // ==================== AUTHENTICATED MERCHANT DASHBOARD ====================
  const { me, stats, keys, payments, sessions, domainWhitelisted } = overview;

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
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
            {me.merchantName || me.name}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Signed in as <strong className="text-slate-900">{me.email}</strong> (
            {me.role}) ·{' '}
            <a
              href="/dev"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/dev');
              }}
              className="font-mono font-semibold text-amber-700 hover:underline"
            >
              JAHID-X API v2
            </a>{' '}
            Merchant Workspace
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={loadingOverview}
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loadingOverview ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setMerchantToken('');
              setOverview(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Metrics Strip */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-slate-200">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px">
          <div className="bg-white p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500">Merchant Display Name</p>
            <p className="mt-1.5 font-display text-lg font-bold text-slate-900 truncate">
              {me.merchantName || me.name}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600 truncate">
              {me.defaultMerchantDomain || 'No domain set'}
            </p>
          </div>
          <div className="bg-white p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500">Verified Payments</p>
            <p className="mt-1.5 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats.totalVerifiedOrders}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
              {stats.settledVolume} total settled
            </p>
          </div>
          <div className="bg-white p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500">My API Keys</p>
            <p className="mt-1.5 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats.activeKeys} Active
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
              {stats.activeSessions} open checkout links
            </p>
          </div>
          <div className="bg-white p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500">
              Redirect Whitelist Status
            </p>
            <p className="mt-1.5 font-display text-lg font-bold text-slate-900">
              {me.defaultMerchantDomain
                ? domainWhitelisted
                  ? 'Approved Host'
                  : 'Pending Admin Approval'
                : 'Not Assigned'}
            </p>
            <p className="mt-1 font-mono text-xs text-slate-600">
              {me.receiverBscAddress
                ? `${me.receiverBscAddress.slice(0, 8)}...`
                : 'Set BSC wallet'}
            </p>
          </div>
        </div>
      </section>

      {(errorMsg || noticeMsg) && (
        <div
          role={errorMsg ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-3 text-sm font-medium ${
            errorMsg
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {errorMsg || noticeMsg}
        </div>
      )}

      {/* Workspace Card */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div
          role="tablist"
          aria-label="Merchant workspace tabs"
          className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 sm:px-6"
        >
          {[
            { id: 'profile' as const, label: 'Merchant Profile & Name', icon: Store },
            { id: 'checkout' as const, label: 'Create Payment Link', icon: Link2 },
            { id: 'keys' as const, label: `My API Keys (${keys.length})`, icon: KeyRound },
            {
              id: 'history' as const,
              label: `My Payments (${payments.length})`,
              icon: ShieldCheck,
            },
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
          {/* TAB 1: PROFILE & MERCHANT NAME */}
          {activeTab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="max-w-3xl space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Store Branding &amp; Settlement Preferences
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-slate-600">
                  Update your{' '}
                  <strong className="text-slate-900">Merchant Display Name</strong> shown
                  to customers on signed checkout pages, plus your default BEP-20 wallet
                  and domain.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="mp-merchant-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Merchant Display Name (Checkout Store Name)
                  </label>
                  <input
                    id="mp-merchant-name"
                    type="text"
                    required
                    value={merchantName}
                    onChange={(e) => setMerchantName(e.target.value)}
                    placeholder="My Digital Store"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mp-full-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Account Owner Name
                  </label>
                  <input
                    id="mp-full-name"
                    type="text"
                    required
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="mp-receiver"
                  className="block text-xs font-medium text-slate-700"
                >
                  Default Receiver BSC (BEP-20) Wallet Address
                </label>
                <input
                  id="mp-receiver"
                  type="text"
                  value={receiverWallet}
                  onChange={(e) => setReceiverWallet(e.target.value)}
                  placeholder="0x..."
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs sm:text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="mp-domain"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Default Storefront Domain
                  </label>
                  <input
                    id="mp-domain"
                    type="text"
                    value={merchantDomain}
                    onChange={(e) => setMerchantDomain(e.target.value)}
                    placeholder="myshop.com"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs sm:text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mp-new-pw"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Change Portal Password (Optional)
                  </label>
                  <input
                    id="mp-new-pw"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Leave blank to keep current"
                    autoComplete="new-password"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={profileSaving}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                {profileSaving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving Merchant Settings...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    Save Merchant Profile
                  </>
                )}
              </button>
            </form>
          )}

          {/* TAB 2: CREATE SIGNED PAYMENT LINK */}
          {activeTab === 'checkout' && (
            <div className="space-y-6 max-w-3xl">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Generate Signed Checkout Link for &ldquo;{me.merchantName || me.name}
                  &rdquo;
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-slate-600">
                  Create an HMAC-locked <code className="font-mono">/pay/s/...</code>{' '}
                  checkout URL branded with your Merchant Name.
                </p>
              </div>

              <form onSubmit={handleCreateCheckoutLink} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="mp-order-id"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Unique Order ID
                    </label>
                    <input
                      id="mp-order-id"
                      type="text"
                      required
                      value={orderId}
                      onChange={(e) => setOrderId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="mp-order-amt"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Amount
                    </label>
                    <input
                      id="mp-order-amt"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={orderAmount}
                      onChange={(e) => setOrderAmount(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="mp-order-token"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Token
                    </label>
                    <select
                      id="mp-order-token"
                      value={orderToken}
                      onChange={(e) => setOrderToken(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      <option value="USDT (BEP-20)">USDT (BEP-20)</option>
                      <option value="USDC (BEP-20)">USDC (BEP-20)</option>
                      <option value="BNB (Native)">BNB (Native)</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="mp-order-recv"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Receiver BSC Wallet
                    </label>
                    <input
                      id="mp-order-recv"
                      type="text"
                      required
                      value={orderReceiver}
                      onChange={(e) => setOrderReceiver(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="mp-order-dom"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Merchant Domain
                    </label>
                    <input
                      id="mp-order-dom"
                      type="text"
                      required
                      value={orderDomain}
                      onChange={(e) => setOrderDomain(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="mp-order-cb"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Callback Webhook URL (Optional)
                    </label>
                    <input
                      id="mp-order-cb"
                      type="text"
                      value={orderCallbackUrl}
                      onChange={(e) => setOrderCallbackUrl(e.target.value)}
                      placeholder="https://myshop.com/callback.php"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="mp-order-ret"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Return Redirect URL (Optional)
                    </label>
                    <input
                      id="mp-order-ret"
                      type="text"
                      value={orderReturnUrl}
                      onChange={(e) => setOrderReturnUrl(e.target.value)}
                      placeholder="https://myshop.com/success"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={orderCreating}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {orderCreating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Signing Link...
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" />
                      Generate Signed Checkout Link
                    </>
                  )}
                </button>
              </form>

              {createdPayUrl && (
                <div className="rounded-lg bg-slate-950 p-4 text-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-emerald-400">
                      Signed Payment Link Ready
                    </p>
                    <p className="mt-1 font-mono text-xs text-slate-200 truncate">
                      {createdPayUrl}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          `${window.location.origin}${createdPayUrl}`,
                          'mp_pay_url'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      {copiedTag === 'mp_pay_url' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy URL
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate(createdPayUrl)}
                      className="inline-flex items-center gap-1 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer"
                    >
                      Open Checkout
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: MY API KEYS */}
          {activeTab === 'keys' && (
            <div className="space-y-6">
              {newlyIssuedKey && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-amber-900">
                      One-Time Merchant Key — &ldquo;{newlyIssuedKey.label}&rdquo;
                    </p>
                    <p className="mt-1 font-mono text-xs sm:text-sm font-bold text-slate-900 break-all">
                      {newlyIssuedKey.plainKey}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(newlyIssuedKey.plainKey, 'mp_new_key')
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                    >
                      {copiedTag === 'mp_new_key' ? 'Copied' : 'Copy Secret'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewlyIssuedKey(null)}
                      className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              <form
                onSubmit={handleCreateKey}
                className="rounded-lg bg-slate-50 p-4 grid gap-3 sm:grid-cols-12 items-end"
              >
                <div className="sm:col-span-5">
                  <label
                    htmlFor="mp-key-label"
                    className="block text-xs font-medium text-slate-700"
                  >
                    New API Key Label
                  </label>
                  <input
                    id="mp-key-label"
                    type="text"
                    required
                    value={newKeyLabel}
                    onChange={(e) => setNewKeyLabel(e.target.value)}
                    placeholder="My Store Backend Key"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label
                    htmlFor="mp-key-domain"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Scope Domain
                  </label>
                  <input
                    id="mp-key-domain"
                    type="text"
                    value={newKeyDomain}
                    onChange={(e) => setNewKeyDomain(e.target.value)}
                    placeholder={me.defaultMerchantDomain || 'myshop.com'}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    disabled={keyBusy}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    <KeyRound className="h-4 w-4 text-amber-400" />
                    Issue My Key
                  </button>
                </div>
              </form>

              <div className="overflow-x-auto">
                {keys.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    No API keys assigned to your account yet.
                  </p>
                ) : (
                  <table className="w-full border-collapse text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                        <th className="py-3 pr-4">Label</th>
                        <th className="py-3 pr-4">Masked Key</th>
                        <th className="py-3 pr-4">Domain Scope</th>
                        <th className="py-3 pr-4 text-right">Requests</th>
                        <th className="py-3 pr-4">Status</th>
                        <th className="py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {keys.map((k) => (
                        <tr key={k.id}>
                          <td className="py-3 pr-4 font-medium text-slate-900">
                            {k.label}
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-slate-700">
                            {k.keyMasked}
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-slate-600">
                            {k.allowedDomain || 'Any whitelisted'}
                          </td>
                          <td className="py-3 pr-4 text-right font-mono text-xs tabular-nums">
                            {k.usageCount}
                          </td>
                          <td className="py-3 pr-4 text-xs font-semibold">
                            <span
                              className={
                                k.status === 'active'
                                  ? 'text-emerald-700'
                                  : 'text-red-700'
                              }
                            >
                              {k.status === 'active' ? 'Active' : 'Revoked'}
                            </span>
                          </td>
                          <td className="py-3 text-right">
                            {k.status === 'active' && (
                              <button
                                type="button"
                                onClick={() => void handleRevokeKey(k.id)}
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: MY PAYMENTS & SESSIONS */}
          {activeTab === 'history' && (
            <div className="space-y-6">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Verified Payments ({payments.length})
                </h3>
                {payments.length === 0 ? (
                  <p className="py-6 text-sm text-slate-500">
                    No verified payments recorded for your store yet.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs sm:text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                          <th className="py-3 pr-4">Order ID</th>
                          <th className="py-3 pr-4">Domain</th>
                          <th className="py-3 pr-4">TxHash</th>
                          <th className="py-3 pr-4 text-right">Amount</th>
                          <th className="py-3 pr-4">Callback</th>
                          <th className="py-3">Verified At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {payments.map((p) => (
                          <tr key={p.id}>
                            <td className="py-3 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {p.uniqueId}
                            </td>
                            <td className="py-3 pr-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                              {p.merchantDomain}
                            </td>
                            <td className="py-3 pr-4 font-mono text-xs text-slate-700 truncate max-w-[160px]">
                              <a
                                href={`https://bscscan.com/tx/${encodeURIComponent(
                                  p.txHash
                                )}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 hover:underline"
                              >
                                {p.txHash}
                                <ExternalLink className="h-3 w-3 shrink-0" />
                              </a>
                            </td>
                            <td className="py-3 pr-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                              {p.amount} {p.token}
                            </td>
                            <td className="py-3 pr-4 text-xs whitespace-nowrap">
                              {p.callbackStatus === 'delivered' ? (
                                <span className="font-medium text-emerald-700">
                                  Delivered ({p.callbackHttpCode ?? 200})
                                </span>
                              ) : p.callbackStatus === 'failed' ? (
                                <span className="font-medium text-red-700">Failed</span>
                              ) : (
                                <span className="text-slate-400">None</span>
                              )}
                            </td>
                            <td className="py-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                              {new Date(p.verifiedAt).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="border-t border-slate-200 pt-5">
                <h3 className="font-display text-base font-bold text-slate-900">
                  Recent Checkout Sessions ({sessions.length})
                </h3>
                {sessions.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">
                    No checkout links generated yet.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 font-semibold text-slate-500">
                          <th className="py-2.5 pr-4">Order ID</th>
                          <th className="py-2.5 pr-4">Checkout Store</th>
                          <th className="py-2.5 pr-4 text-right">Amount</th>
                          <th className="py-2.5 pr-4">Status</th>
                          <th className="py-2.5 text-right">Link</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sessions.slice(0, 20).map((ses) => (
                          <tr key={ses.sid}>
                            <td className="py-2.5 pr-4 font-mono font-semibold text-slate-900">
                              {ses.uniqueId}
                            </td>
                            <td className="py-2.5 pr-4 text-slate-700">
                              {ses.merchantName}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                              {ses.amount} {ses.token}
                            </td>
                            <td className="py-2.5 pr-4 font-medium">
                              {ses.verifiedInLedger ? (
                                <span className="text-emerald-700">
                                  Paid &amp; Locked
                                </span>
                              ) : (
                                <span className="text-amber-700">Pending</span>
                              )}
                            </td>
                            <td className="py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => onNavigate(ses.payUrl)}
                                className="font-medium text-slate-800 hover:underline cursor-pointer"
                              >
                                Open /pay
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
