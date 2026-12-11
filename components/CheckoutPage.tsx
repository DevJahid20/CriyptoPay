'use client';

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Shuffle,
} from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { useRouter } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_DEMO_RECEIVER_ADDRESS,
  isValidBscAddress,
  isValidTxHash,
  validateCallbackUrl,
  type CallbackWebhookPayload,
  type DemoOrderRecord,
  type MerchantInvoice,
  type VerifiedPaymentRecord,
} from '@/lib/bscVerifier';
import { parseJsonResponse } from '@/lib/httpClient';
import { useGateway } from './GatewayProvider';

interface CheckoutPageProps {
  mode: 'session' | 'merchant_domain' | 'hub';
  sessionToken: string;
  merchantDomain: string;
  uniqueId: string;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function generateOrderId(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `ORD-${num}`;
}

export function CheckoutPage({
  mode,
  sessionToken,
  merchantDomain,
  uniqueId,
}: CheckoutPageProps) {
  const router = useRouter();
  const { handlePaymentVerified } = useGateway();

  const onNavigate = useCallback(
    (path: string) => {
      router.push(path);
    },
    [router]
  );

  // Lookup & Demo Order Creator state when visiting /pay without params
  const [payMode, setPayMode] = useState<'lookup' | 'create'>('create');
  const [lookupDomain, setLookupDomain] = useState(merchantDomain || 'demo.local');
  const [lookupOrderId, setLookupOrderId] = useState(uniqueId || '');
  const [lookupError, setLookupError] = useState('');

  // Create Demo Order form state (static initial value for clean SSR hydration)
  const [demoOrderId, setDemoOrderId] = useState('ORD-5024');
  const [demoAmount, setDemoAmount] = useState('35.00');
  const [demoToken, setDemoToken] = useState('USDT (BEP-20)');
  const [demoMerchantName, setDemoMerchantName] = useState('Demo Digital Store');
  const [demoReceiverAddress, setDemoReceiverAddress] = useState(
    DEFAULT_DEMO_RECEIVER_ADDRESS
  );
  const [demoCallbackUrl, setDemoCallbackUrl] = useState('/api/demo/callback-receiver');
  const [demoReturnUrl, setDemoReturnUrl] = useState('');
  const [demoCreating, setDemoCreating] = useState(false);
  const [demoCreateError, setDemoCreateError] = useState('');
  const [demoOrders, setDemoOrders] = useState<DemoOrderRecord[]>([]);

  // Invoice state
  const [invoice, setInvoice] = useState<MerchantInvoice | null>(null);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [invoiceError, setInvoiceError] = useState('');

  // Verification state
  const [txHash, setTxHash] = useState('');
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [isConflict, setIsConflict] = useState(false);
  const [verifiedReceipt, setVerifiedReceipt] = useState<VerifiedPaymentRecord | null>(
    null
  );
  const [callbackPayload, setCallbackPayload] = useState<CallbackWebhookPayload | null>(
    null
  );
  const [showCallbackJson, setShowCallbackJson] = useState(false);
  const [copiedAddress, setCopiedAddress] = useState(false);

  const hasOrderTarget =
    (mode === 'session' && Boolean(sessionToken)) ||
    (mode === 'merchant_domain' && Boolean(merchantDomain && uniqueId));

  useEffect(() => {
    setDemoOrderId(generateOrderId());
  }, []);

  const loadDemoOrders = useCallback(async () => {
    try {
      const res = await fetch('/api/demo/orders');
      const parsed = await parseJsonResponse<{ orders?: DemoOrderRecord[] }>(res);
      if (parsed.ok && parsed.data && Array.isArray(parsed.data.orders)) {
        setDemoOrders(parsed.data.orders);
      }
    } catch {
      // Ignore transient load error
    }
  }, []);

  const loadInvoice = useCallback(async () => {
    setInvoiceLoading(true);
    setInvoiceError('');
    setInvoice(null);
    setVerifiedReceipt(null);
    setCallbackPayload(null);
    setShowCallbackJson(false);
    setVerifyError('');
    setIsConflict(false);

    try {
      const isSignedSession = mode === 'session' && Boolean(sessionToken);
      const endpoint = isSignedSession
        ? '/api/payments/session'
        : '/api/merchant/invoice';
      const body = isSignedSession
        ? { sessionToken }
        : { merchantDomain, uniqueId };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const parsed = await parseJsonResponse<MerchantInvoice>(
        res,
        'Unable to load payment session.'
      );
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.error || 'Unable to load payment session.');
      }
      const data = parsed.data;
      setInvoice(data);
      if (data.already_verified && data.existing_record) {
        setVerifiedReceipt(data.existing_record);
        setIsConflict(true);
      }
    } catch (err) {
      setInvoiceError(
        err instanceof Error ? err.message : 'Failed to load payment invoice.'
      );
    } finally {
      setInvoiceLoading(false);
    }
  }, [mode, sessionToken, merchantDomain, uniqueId]);

  useEffect(() => {
    setLookupDomain(merchantDomain || 'demo.local');
    setLookupOrderId(uniqueId || '');
    if (hasOrderTarget) {
      void loadInvoice();
    } else {
      setInvoice(null);
      setInvoiceError('');
      setVerifiedReceipt(null);
      void loadDemoOrders();
    }
  }, [hasOrderTarget, merchantDomain, uniqueId, loadInvoice, loadDemoOrders]);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const dom = lookupDomain.trim();
    const ord = lookupOrderId.trim();
    if (!dom || !ord) {
      setLookupError('Enter both a merchant domain and a unique order ID.');
      return;
    }
    setLookupError('');
    onNavigate(`/pay/${encodeURIComponent(dom)}/${encodeURIComponent(ord)}`);
  };

  const handleCreateDemoOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = demoOrderId.trim();
    const cleanAddr = demoReceiverAddress.trim();
    const numAmt = Number(demoAmount);

    if (!cleanId) {
      setDemoCreateError('Enter a unique order ID.');
      return;
    }
    if (!Number.isFinite(numAmt) || numAmt <= 0) {
      setDemoCreateError('Enter a valid positive amount.');
      return;
    }
    if (!isValidBscAddress(cleanAddr)) {
      setDemoCreateError('Enter a valid 42-character 0x BEP-20 BSC receiver address.');
      return;
    }

    const cbCheck = validateCallbackUrl(demoCallbackUrl);
    if (!cbCheck.ok) {
      setDemoCreateError(cbCheck.error || 'Invalid Callback Webhook URL.');
      return;
    }
    const retCheck = validateCallbackUrl(demoReturnUrl);
    if (!retCheck.ok) {
      setDemoCreateError(retCheck.error || 'Invalid Return Redirect URL.');
      return;
    }

    setDemoCreating(true);
    setDemoCreateError('');
    try {
      const res = await fetch('/api/demo/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uniqueId: cleanId,
          amount: demoAmount.trim(),
          token: demoToken,
          merchantName: demoMerchantName.trim() || 'Demo Digital Store',
          receiverAddress: cleanAddr,
          callbackUrl: cbCheck.url,
          returnUrl: retCheck.url,
        }),
      });
      const parsed = await parseJsonResponse<{ order?: DemoOrderRecord }>(
        res,
        'Could not create demo order.'
      );
      if (!parsed.ok || !parsed.data?.order) {
        throw new Error(parsed.error || 'Could not create demo order.');
      }
      await loadDemoOrders();
      onNavigate(
        parsed.data.order.checkoutPath ||
          `/pay/demo.local/${encodeURIComponent(cleanId)}`
      );
    } catch (err) {
      setDemoCreateError(
        err instanceof Error ? err.message : 'Failed to create demo order.'
      );
    } finally {
      setDemoCreating(false);
    }
  };

  const handleCopyAddress = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopiedAddress(true);
      setTimeout(() => setCopiedAddress(false), 1800);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const handleFillDemoHash = (modeType: 'valid' | 'invalid') => {
    const suffix = Array.from({ length: 60 }, () =>
      Math.floor(Math.random() * 16).toString(16)
    ).join('');
    setTxHash(modeType === 'valid' ? `0xde00${suffix}` : `0xdead${suffix}`);
    setVerifyError('');
    setIsConflict(false);
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice) return;

    const cleanHash = txHash.trim();
    if (!cleanHash) {
      setVerifyError('Please paste your BSC transaction hash (0x...) before verifying.');
      return;
    }
    if (!isValidTxHash(cleanHash)) {
      setVerifyError('Transaction hash must be 66 characters starting with 0x.');
      return;
    }

    setVerifyLoading(true);
    setVerifyError('');
    setIsConflict(false);

    try {
      const payload = invoice.session_token
        ? { sessionToken: invoice.session_token, txHash: cleanHash }
        : {
            merchantDomain: invoice.merchant_domain,
            uniqueId: invoice.unique_id,
            txHash: cleanHash,
          };

      const res = await fetch('/api/verify-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const parsed = await parseJsonResponse<{
        error?: string;
        existingRecord?: VerifiedPaymentRecord;
        record?: VerifiedPaymentRecord;
        callbackPayload?: CallbackWebhookPayload;
      }>(res, 'Payment verification failed via JAHID-X API v2.');
      if (res.status === 409) {
        setIsConflict(true);
        setVerifyError(
          parsed.error || 'This Order ID or Transaction Hash has already been verified.'
        );
        if (parsed.data?.existingRecord) {
          setVerifiedReceipt(parsed.data.existingRecord);
        }
        return;
      }

      if (!parsed.ok || !parsed.data?.record) {
        throw new Error(
          parsed.error || 'Payment verification failed via JAHID-X API v2.'
        );
      }

      setVerifiedReceipt(parsed.data.record);
      setCallbackPayload(parsed.data.callbackPayload || null);
      void handlePaymentVerified();
    } catch (err) {
      setVerifyError(
        err instanceof Error ? err.message : 'Verification request failed.'
      );
    } finally {
      setVerifyLoading(false);
    }
  };

  const activeStep = verifiedReceipt ? 3 : invoice ? 2 : 1;

  return (
    <MotionConfig reducedMotion="user">
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </button>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>BNB Smart Chain</span>
            <span aria-hidden="true">·</span>
            <span>BEP-20 Settlement</span>
            <span aria-hidden="true">·</span>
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
          </div>
        </div>

        {/* Settlement Stepper Strip when an order is active */}
        {hasOrderTarget && (
          <motion.nav
            aria-label="Checkout progress"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
            className="mb-8 grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-white p-2"
          >
            {[
              { step: 1, shortLabel: '01. Invoice', label: '01. Signed Invoice' },
              { step: 2, shortLabel: '02. Pay', label: '02. Send BEP-20' },
              { step: 3, shortLabel: '03. Verified', label: '03. Verified & Callback' },
            ].map((item) => {
              const isDone =
                activeStep > item.step || (item.step === 3 && Boolean(verifiedReceipt));
              const isCurrent = activeStep === item.step && !isDone;
              return (
                <div
                  key={item.step}
                  className={`flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg px-2 sm:px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    isDone
                      ? 'bg-emerald-50 text-emerald-800'
                      : isCurrent
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-500'
                  }`}
                >
                  {isDone && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  )}
                  <span className="sm:hidden">{item.shortLabel}</span>
                  <span className="hidden sm:inline">{item.label}</span>
                </div>
              );
            })}
          </motion.nav>
        )}

        <AnimatePresence mode="wait">
          {/* Standalone /pay hub */}
          {!hasOrderTarget && (
            <motion.div
              key="pay-hub"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
              className="mx-auto max-w-2xl space-y-6"
            >
              <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-5">
                  <div>
                    <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                      BSC Payment Checkout
                    </h1>
                    <p className="mt-1 text-sm text-slate-600">
                      Create a signed demo order or open an invoice using{' '}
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

                  <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start">
                    <button
                      type="button"
                      onClick={() => setPayMode('create')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        payMode === 'create'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Create Demo Order
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMode('lookup')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        payMode === 'lookup'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Open Order
                    </button>
                  </div>
                </div>

                <AnimatePresence mode="wait">
                  {payMode === 'lookup' ? (
                    <motion.form
                      key="lookup-form"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                      onSubmit={handleLookupSubmit}
                      className="mt-6 space-y-4"
                    >
                      <div>
                        <label
                          htmlFor="lookup-domain"
                          className="block text-sm font-medium text-slate-800"
                        >
                          Merchant Base Domain
                        </label>
                        <input
                          id="lookup-domain"
                          type="text"
                          value={lookupDomain}
                          onChange={(e) => setLookupDomain(e.target.value)}
                          placeholder="demo.local or shop.example.com"
                          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="lookup-order"
                          className="block text-sm font-medium text-slate-800"
                        >
                          Unique Order ID
                        </label>
                        <input
                          id="lookup-order"
                          type="text"
                          value={lookupOrderId}
                          onChange={(e) => setLookupOrderId(e.target.value)}
                          placeholder="ORD-9042"
                          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                        />
                      </div>

                      {lookupError && (
                        <p role="alert" className="text-sm font-medium text-red-700">
                          {lookupError}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-3 pt-2">
                        <button
                          type="submit"
                          className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Load Invoice &amp; Pay
                          <ArrowRight className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate('/pay/demo.local/ORD-9042')}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Load Demo Order (ORD-9042)
                        </button>
                      </div>
                    </motion.form>
                  ) : (
                    <motion.form
                      key="create-demo-form"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                      onSubmit={handleCreateDemoOrder}
                      className="mt-6 space-y-4"
                    >
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="demo-order-id"
                            className="block text-sm font-medium text-slate-800"
                          >
                            Unique Order ID
                          </label>
                          <div className="mt-1.5 flex gap-2">
                            <input
                              id="demo-order-id"
                              type="text"
                              value={demoOrderId}
                              onChange={(e) => setDemoOrderId(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                            />
                            <button
                              type="button"
                              aria-label="Generate random order ID"
                              onClick={() => setDemoOrderId(generateOrderId())}
                              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
                            >
                              <Shuffle className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="demo-merchant-name"
                            className="block text-sm font-medium text-slate-800"
                          >
                            Merchant Display Name
                          </label>
                          <input
                            id="demo-merchant-name"
                            type="text"
                            value={demoMerchantName}
                            onChange={(e) => setDemoMerchantName(e.target.value)}
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="demo-amount"
                            className="block text-sm font-medium text-slate-800"
                          >
                            Amount to Pay
                          </label>
                          <input
                            id="demo-amount"
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={demoAmount}
                            onChange={(e) => setDemoAmount(e.target.value)}
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="demo-token"
                            className="block text-sm font-medium text-slate-800"
                          >
                            BEP-20 Token
                          </label>
                          <select
                            id="demo-token"
                            value={demoToken}
                            onChange={(e) => setDemoToken(e.target.value)}
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          >
                            <option value="USDT (BEP-20)">USDT (BEP-20)</option>
                            <option value="USDC (BEP-20)">USDC (BEP-20)</option>
                            <option value="BUSD (BEP-20)">BUSD (BEP-20)</option>
                            <option value="BNB (Native)">BNB (Native)</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="demo-receiver"
                          className="block text-sm font-medium text-slate-800"
                        >
                          Receiver BSC (BEP-20) Address
                        </label>
                        <input
                          id="demo-receiver"
                          type="text"
                          value={demoReceiverAddress}
                          onChange={(e) => setDemoReceiverAddress(e.target.value)}
                          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs sm:text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                        />
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="demo-callback-url"
                            className="block text-sm font-medium text-slate-800"
                          >
                            Callback Webhook URL
                          </label>
                          <input
                            id="demo-callback-url"
                            type="text"
                            value={demoCallbackUrl}
                            onChange={(e) => setDemoCallbackUrl(e.target.value)}
                            placeholder="/api/demo/callback-receiver"
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="demo-return-url"
                            className="block text-sm font-medium text-slate-800"
                          >
                            Return URL (Optional)
                          </label>
                          <input
                            id="demo-return-url"
                            type="text"
                            value={demoReturnUrl}
                            onChange={(e) => setDemoReturnUrl(e.target.value)}
                            placeholder="https://yourstore.com/order-complete"
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>
                      </div>

                      {demoCreateError && (
                        <p role="alert" className="text-sm font-medium text-red-700">
                          {demoCreateError}
                        </p>
                      )}

                      <div className="pt-2">
                        <button
                          type="submit"
                          disabled={demoCreating}
                          className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
                        >
                          {demoCreating ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Signing Checkout Session...
                            </>
                          ) : (
                            <>
                              <Plus className="h-4 w-4" />
                              Create Demo Order &amp; Open Checkout
                            </>
                          )}
                        </button>
                      </div>
                    </motion.form>
                  )}
                </AnimatePresence>
              </section>

              {demoOrders.length > 0 && (
                <section className="rounded-xl border border-slate-200 bg-white p-6">
                  <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
                    <h2 className="font-display text-sm font-semibold text-slate-900">
                      Recent Demo Orders
                    </h2>
                    <span className="text-xs text-slate-500 tabular-nums">
                      {demoOrders.length} saved
                    </span>
                  </div>
                  <ul className="divide-y divide-slate-100 mt-2">
                    {demoOrders.slice(0, 5).map((order) => (
                      <li
                        key={order.uniqueId}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900">
                              {order.uniqueId}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono text-xs text-slate-700 tabular-nums">
                              {order.amount} {order.token}
                            </span>
                          </div>
                          <p className="mt-0.5 font-mono text-xs text-slate-500 truncate max-w-xs sm:max-w-md">
                            {order.receiverAddress}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            onNavigate(
                              order.checkoutPath ||
                                `/pay/demo.local/${encodeURIComponent(order.uniqueId)}`
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {order.verified ? 'View Receipt' : 'Open Checkout'}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </motion.div>
          )}

          {/* Loading skeleton */}
          {hasOrderTarget && invoiceLoading && (
            <motion.div
              key="loading-skeleton"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              aria-busy="true"
              aria-label="Loading payment invoice"
              className="grid gap-6 lg:grid-cols-12"
            >
              <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                <div className="h-5 w-36 animate-pulse rounded bg-slate-200" />
                <div className="h-12 w-48 animate-pulse rounded bg-slate-200" />
                <div className="h-28 w-full animate-pulse rounded bg-slate-100" />
              </div>
              <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                <div className="h-5 w-44 animate-pulse rounded bg-slate-200" />
                <div className="h-36 w-full animate-pulse rounded bg-slate-100" />
                <div className="h-11 w-full animate-pulse rounded bg-slate-100" />
              </div>
            </motion.div>
          )}

          {/* Invoice load error */}
          {hasOrderTarget && !invoiceLoading && invoiceError && (
            <motion.section
              key="invoice-error"
              role="alert"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
              className="mx-auto max-w-xl rounded-xl border border-red-200 bg-white p-6 sm:p-8"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
                <div>
                  <h1 className="font-display text-lg font-bold text-slate-900">
                    Unable to Load Signed Checkout Session
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-600">{invoiceError}</p>
                  <div className="mt-5 flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => void loadInvoice()}
                      className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <RefreshCw className="h-4 w-4" />
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('/pay')}
                      className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Open Checkout Hub
                    </button>
                  </div>
                </div>
              </div>
            </motion.section>
          )}

          {/* Active Checkout: Server-Locked Invoice + JAHID-X API v2 Verification Card */}
          {hasOrderTarget && !invoiceLoading && invoice && (
            <motion.div
              key={`checkout-${invoice.unique_id}`}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
              className="grid gap-8 lg:grid-cols-12 items-start"
            >
              {/* Left Column: Server-Locked Invoice Summary */}
              <motion.section
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
                className="lg:col-span-5 overflow-hidden rounded-xl border border-slate-200 bg-white"
              >
                <div className="bg-slate-900 px-6 py-5 text-white">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                    <span>
                      {invoice.session_token
                        ? 'Signed Checkout Session'
                        : 'Merchant Invoice'}
                    </span>
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                      <Lock className="h-3.5 w-3.5" />
                      Locked
                    </span>
                  </div>
                  <p className="mt-4 text-sm text-slate-300">
                    {invoice.merchant_name || invoice.merchant_domain}
                  </p>
                  <div className="mt-1.5 flex items-baseline gap-2.5">
                    <span className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white tabular-nums">
                      {invoice.amount}
                    </span>
                    <span className="text-sm font-semibold text-amber-400">
                      {invoice.token}
                    </span>
                  </div>
                </div>

                <div className="p-6">
                  <dl className="space-y-3.5 text-sm">
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-slate-500">Order ID</dt>
                      <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                        {invoice.unique_id}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-slate-500">Merchant</dt>
                      <dd className="font-mono text-slate-800 truncate max-w-[200px]">
                        {invoice.merchant_domain}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-slate-500">Network</dt>
                      <dd className="font-medium text-slate-900">BSC (BEP-20)</dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-slate-500">Tamper Protection</dt>
                      <dd className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                        <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
                        Server-Locked Amount
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-6 rounded-lg bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600">
                    Send the exact amount via <strong>BNB Smart Chain (BEP-20)</strong>{' '}
                    only. Transfers on other networks will fail verification on{' '}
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
                  </div>
                </div>
              </motion.section>

              {/* Right Column: JAHID-X API v2 Verification Card / Verified Receipt */}
              <motion.section
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.3, delay: 0.05, ease: EASE_OUT_EXPO }}
                className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 sm:p-7"
              >
                <AnimatePresence mode="wait">
                  {verifiedReceipt ? (
                    <motion.div
                      key="verified-receipt"
                      data-testid="verified-receipt"
                      initial={{ opacity: 0, scale: 0.98, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
                      className="space-y-6"
                    >
                      <div className="flex items-start gap-3.5 pb-5 border-b border-slate-100">
                        <motion.div
                          initial={{ scale: 0.5, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          transition={{ duration: 0.32, ease: EASE_OUT_EXPO }}
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600"
                        >
                          <CheckCircle2 className="h-6 w-6" />
                        </motion.div>
                        <div>
                          <h1 className="font-display text-xl font-bold text-slate-900">
                            {isConflict
                              ? 'Order Already Verified (Replay Blocked)'
                              : 'Payment Verified & Locked'}
                          </h1>
                          <p className="mt-1 text-sm text-slate-600">
                            {isConflict ? (
                              'This Order ID or BSC Transaction Hash is already recorded. Duplicate credit is blocked.'
                            ) : (
                              <>
                                Confirmed on BNB Smart Chain via{' '}
                                <a
                                  href="/dev"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    onNavigate('/dev');
                                  }}
                                  className="font-semibold text-amber-700 hover:underline"
                                >
                                  JAHID-X API v2
                                </a>{' '}
                                and locked against replay.
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      {verifyError && isConflict && (
                        <div
                          role="alert"
                          className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900 flex items-start gap-2.5"
                        >
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                          <span>{verifyError}</span>
                        </div>
                      )}

                      <dl className="grid gap-3.5 sm:grid-cols-2 text-sm">
                        <div className="rounded-lg bg-slate-50 p-3.5">
                          <dt className="text-xs text-slate-500">Order ID</dt>
                          <dd className="mt-1 font-mono font-semibold text-slate-900">
                            {verifiedReceipt.uniqueId}
                          </dd>
                        </div>
                        <div className="rounded-lg bg-slate-50 p-3.5">
                          <dt className="text-xs text-slate-500">Verified Amount</dt>
                          <dd className="mt-1 font-mono font-semibold text-slate-900 tabular-nums">
                            {verifiedReceipt.amount} {verifiedReceipt.token}
                          </dd>
                        </div>
                        <div className="rounded-lg bg-slate-50 p-3.5">
                          <dt className="text-xs text-slate-500">BSC Block</dt>
                          <dd className="mt-1 font-mono text-slate-900 tabular-nums">
                            #{verifiedReceipt.blockNumber}
                          </dd>
                        </div>
                        <div className="rounded-lg bg-slate-50 p-3.5">
                          <dt className="text-xs text-slate-500">
                            Verification Engine
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-slate-900">
                            <a
                              href="/dev"
                              onClick={(e) => {
                                e.preventDefault();
                                onNavigate('/dev');
                              }}
                              className="text-amber-700 hover:underline"
                            >
                              {verifiedReceipt.verificationEngine || 'JAHID-X API v2'}
                            </a>
                          </dd>
                        </div>
                      </dl>

                      <div className="rounded-lg bg-slate-50 p-4 text-xs space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-600 font-medium">
                            Merchant Webhook Status
                          </span>
                          {verifiedReceipt.callbackStatus === 'delivered' ? (
                            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Delivered · HTTP {verifiedReceipt.callbackHttpCode ?? 200}{' '}
                              · HMAC Signed
                            </span>
                          ) : verifiedReceipt.callbackStatus === 'failed' ? (
                            <span className="inline-flex items-center gap-1.5 font-medium text-red-700">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              Delivery Failed
                              {verifiedReceipt.callbackHttpCode
                                ? ` · HTTP ${verifiedReceipt.callbackHttpCode}`
                                : ''}
                            </span>
                          ) : (
                            <span className="text-slate-600">Not configured</span>
                          )}
                        </div>
                        {callbackPayload && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => setShowCallbackJson((prev) => !prev)}
                              className="text-slate-700 hover:text-slate-900 underline cursor-pointer shrink-0"
                            >
                              {showCallbackJson
                                ? 'Hide Payload'
                                : 'Inspect JSON Payload'}
                            </button>
                          </div>
                        )}
                        {verifiedReceipt.callbackError && (
                          <p className="text-red-700">{verifiedReceipt.callbackError}</p>
                        )}
                        {showCallbackJson && callbackPayload && (
                          <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                            <code>{JSON.stringify(callbackPayload, null, 2)}</code>
                          </pre>
                        )}
                      </div>

                      <div className="rounded-lg bg-slate-50 p-3.5 text-xs">
                        <span className="text-slate-500 block">
                          BSC Transaction Hash
                        </span>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <code className="font-mono text-slate-900 break-all">
                            {verifiedReceipt.txHash}
                          </code>
                          <a
                            href={`https://bscscan.com/tx/${verifiedReceipt.txHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 font-medium shrink-0"
                          >
                            Explorer
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-2">
                        {(verifiedReceipt.returnUrl || invoice.return_url) && (
                          <a
                            href={verifiedReceipt.returnUrl || invoice.return_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-800 transition-colors"
                          >
                            Return to Merchant Site
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => onNavigate('/pay')}
                          className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer"
                        >
                          New Checkout
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate('/')}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          View Ledger
                        </button>
                      </div>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="active-payment-form"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.18 }}
                    >
                      {/* Dedicated JAHID-X API v2 Animated Engine Header */}
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-900 px-4 py-3 text-white">
                        <div className="flex items-center gap-2.5">
                          <motion.span
                            aria-hidden="true"
                            animate={{ rotate: [0, -6, 6, 0] }}
                            transition={{
                              duration: 4,
                              repeat: Infinity,
                              ease: 'easeInOut',
                            }}
                            className="inline-flex text-amber-400"
                          >
                            <Server className="h-4 w-4" />
                          </motion.span>
                          <a
                            href="/dev"
                            onClick={(e) => {
                              e.preventDefault();
                              onNavigate('/dev');
                            }}
                            className="inline-flex items-center"
                          >
                            <motion.span
                              animate={{ backgroundPosition: ['200% 0%', '-200% 0%'] }}
                              transition={{
                                duration: 3.6,
                                repeat: Infinity,
                                ease: 'linear',
                              }}
                              className="font-mono text-xs sm:text-sm font-bold tracking-tight bg-gradient-to-r from-white via-amber-300 to-white bg-[length:200%_100%] bg-clip-text text-transparent hover:underline decoration-amber-300"
                            >
                              JAHID-X API v2
                            </motion.span>
                          </a>
                        </div>
                        <span className="text-xs text-slate-300 whitespace-nowrap shrink-0">
                          BEP-20 On-Chain Verifier
                        </span>
                      </div>

                      {/* Receiver Wallet Address + Animated QR Frame */}
                      <div className="mt-5 flex flex-col sm:flex-row items-start sm:items-center gap-5 rounded-xl bg-slate-50 p-4">
                        <div className="relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white p-2.5">
                          <QRCodeSVG
                            value={invoice.receiver_bsc_address}
                            size={112}
                            level="M"
                            includeMargin={false}
                          />
                          {verifyLoading && (
                            <motion.div
                              aria-hidden="true"
                              initial={{ y: -112 }}
                              animate={{ y: 112 }}
                              transition={{
                                duration: 1.1,
                                repeat: Infinity,
                                ease: 'linear',
                              }}
                              className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-amber-500/80"
                            />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-2">
                          <p className="text-xs font-medium text-slate-500">
                            Receiver BSC (BEP-20) Address
                          </p>
                          <p className="font-mono text-xs font-medium text-slate-900 break-all">
                            {invoice.receiver_bsc_address}
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyAddress(invoice.receiver_bsc_address)
                            }
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            {copiedAddress ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                Address Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Copy Address
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Transaction Hash Submission Form */}
                      <form onSubmit={handleVerifySubmit} className="mt-6 space-y-4">
                        <div>
                          <label
                            htmlFor="txHashInput"
                            className="block text-sm font-medium text-slate-800"
                          >
                            BSC Transaction Hash (TxID)
                          </label>
                          <input
                            id="txHashInput"
                            type="text"
                            value={txHash}
                            onChange={(e) => {
                              setTxHash(e.target.value);
                              if (verifyError) setVerifyError('');
                            }}
                            placeholder="0x..."
                            autoComplete="off"
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                          />
                        </div>

                        {invoice.is_demo && (
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-slate-500">Demo Sandbox Helpers:</span>
                            <button
                              type="button"
                              onClick={() => handleFillDemoHash('valid')}
                              className="rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              Fill Valid Demo TxHash
                            </button>
                            <button
                              type="button"
                              onClick={() => handleFillDemoHash('invalid')}
                              className="rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              Test Mismatch TxHash
                            </button>
                          </div>
                        )}

                        <AnimatePresence>
                          {verifyError && (
                            <motion.div
                              role="alert"
                              initial={{ opacity: 0, y: -4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.16 }}
                              className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 flex items-start gap-2.5"
                            >
                              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                              <span>{verifyError}</span>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        <button
                          type="submit"
                          disabled={verifyLoading}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-3 text-sm font-medium text-white hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60 transition-all cursor-pointer"
                        >
                          {verifyLoading ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Verifying with JAHID-X API v2...
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="h-4 w-4" />
                              Verify Payment via JAHID-X API v2
                            </>
                          )}
                        </button>
                      </form>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.section>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </MotionConfig>
  );
}
