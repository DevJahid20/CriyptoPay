'use client';

import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldCheck,
  Shuffle,
  Terminal,
  Trash2,
} from 'lucide-react';
import { motion, MotionConfig } from 'motion/react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_DEMO_RECEIVER_ADDRESS,
  generateAiIntegrationPrompt,
  getMerchantCodeSnippets,
  isValidBscAddress,
  sanitizeDomain,
  validateCallbackUrl,
  type CallbackWebhookPayload,
  type DocSnippetTab,
  type PromptTargetStack,
} from '@/lib/bscVerifier';
import { parseJsonResponse } from '@/lib/httpClient';
import { FirebaseAuthAlert } from './FirebaseAuthAlert';
import { useGateway } from './GatewayProvider';

interface DemoCallbackLogEntry {
  id: string;
  receivedAt: string;
  target: string;
  httpCode: number;
  signed?: boolean;
  payload: CallbackWebhookPayload;
}

interface SimulateCreateResponse {
  ok: boolean;
  engine: string;
  session_token: string;
  unique_id: string;
  pay_url: string;
  full_pay_url: string;
  expires_at: string;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

const CODE_TABS: ReadonlyArray<{ id: DocSnippetTab; label: string }> = [
  { id: 'php', label: 'PHP' },
  { id: 'curl', label: 'cURL' },
  { id: 'python', label: 'Python' },
  { id: 'html', label: 'HTML' },
  { id: 'nextjs', label: 'Next.js' },
  { id: 'nodejs', label: 'Node.js' },
  { id: 'vercel', label: 'Vercel' },
];

const PROMPT_STACK_TABS: ReadonlyArray<{ id: PromptTargetStack; label: string }> = [
  { id: 'php', label: 'PHP' },
  { id: 'python', label: 'Python' },
  { id: 'html', label: 'HTML' },
  { id: 'nextjs', label: 'Next.js' },
  { id: 'nodejs', label: 'Node.js' },
];

function randomOrderId(): string {
  return `ORD-${Math.floor(1000 + Math.random() * 9000)}`;
}

export function DocsHome() {
  const router = useRouter();
  const {
    ledger,
    ledgerLoading,
    searchQuery,
    setSearchQuery,
    refreshLedger,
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
  } = useGateway();

  const onNavigate = (path: string) => {
    router.push(path);
  };

  const [heroImgFailed, setHeroImgFailed] = useState(false);

  // Hydration-safe initial gateway origin & random order IDs
  const [detectedGatewayOrigin, setDetectedGatewayOrigin] = useState(
    'https://your-gateway.vercel.app'
  );
  const [gatewayUrlInput, setGatewayUrlInput] = useState(
    'https://your-gateway.vercel.app'
  );
  const [copiedGatewayUrl, setCopiedGatewayUrl] = useState(false);

  // Interactive Merchant Flow Simulator & Demo Orders state
  const [sandboxTab, setSandboxTab] = useState<'simulate' | 'create' | 'url'>('simulate');

  // Tab 1: Simulate Site -> Gateway (/api/payments/create)
  const [simOrderId, setSimOrderId] = useState('ORD-4821');
  const [simAmount, setSimAmount] = useState('25.00');
  const [simToken, setSimToken] = useState('USDT (BEP-20)');
  const [simDomain, setSimDomain] = useState('myshop.com');
  const [simReceiver, setSimReceiver] = useState(DEFAULT_DEMO_RECEIVER_ADDRESS);
  const [simCallbackUrl, setSimCallbackUrl] = useState('/api/demo/callback-receiver');
  const [simReturnUrl, setSimReturnUrl] = useState('https://myshop.com/order-complete');
  const [simBusy, setSimBusy] = useState(false);
  const [simErr, setSimErr] = useState('');
  const [simResult, setSimResult] = useState<SimulateCreateResponse | null>(null);
  const [copiedSimUrl, setCopiedSimUrl] = useState(false);

  // Tab 2: Create Demo Order
  const [demoOrderId, setDemoOrderId] = useState('ORD-7319');
  const [demoAmount, setDemoAmount] = useState('35.00');
  const [demoToken, setDemoToken] = useState('USDT (BEP-20)');
  const [demoReceiver, setDemoReceiver] = useState(DEFAULT_DEMO_RECEIVER_ADDRESS);
  const [demoCallbackUrl, setDemoCallbackUrl] = useState('/api/demo/callback-receiver');
  const [demoReturnUrl, setDemoReturnUrl] = useState('');
  const [demoCreateBusy, setDemoCreateBusy] = useState(false);
  const [demoCreateErr, setDemoCreateErr] = useState('');

  // Tab 3: Legacy Domain URL Builder
  const [builderDomain, setBuilderDomain] = useState('demo.local');
  const [builderOrderId, setBuilderOrderId] = useState('ORD-9042');
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Multi-Language Docs tab, custom info fields & copy state
  const [activeDocTab, setActiveDocTab] = useState<DocSnippetTab>('php');
  const [docsMerchantDomain, setDocsMerchantDomain] = useState('myshop.com');
  const [docsMerchantName, setDocsMerchantName] = useState('My Digital Store');
  const [docsReceiverAddress, setDocsReceiverAddress] = useState(DEFAULT_DEMO_RECEIVER_ADDRESS);
  const [docsMerchantKeyPreview, setDocsMerchantKeyPreview] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  // AI Integration Prompt generator state
  const [promptStack, setPromptStack] = useState<PromptTargetStack>('php');
  const [promptDomain, setPromptDomain] = useState('myshop.com');
  const [promptReceiver, setPromptReceiver] = useState(DEFAULT_DEMO_RECEIVER_ADDRESS);
  const [copiedAiPrompt, setCopiedAiPrompt] = useState(false);

  // Bio card handle copy state
  const [copiedTelegram, setCopiedTelegram] = useState(false);

  // Sandbox callback deliveries log
  const [callbackLogs, setCallbackLogs] = useState<DemoCallbackLogEntry[]>([]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.origin) {
      setDetectedGatewayOrigin(window.location.origin);
      setGatewayUrlInput((prev) =>
        prev === 'https://your-gateway.vercel.app' ? window.location.origin : prev
      );
    }
    setSimOrderId(randomOrderId());
    setDemoOrderId(randomOrderId());
  }, []);

  const loadCallbackLogs = useCallback(async () => {
    try {
      const res = await fetch('/api/demo/callbacks');
      const parsed = await parseJsonResponse<{ callbacks?: DemoCallbackLogEntry[] }>(
        res
      );
      if (parsed.ok && parsed.data && Array.isArray(parsed.data.callbacks)) {
        setCallbackLogs(parsed.data.callbacks);
      }
    } catch {
      // ignore transient callback fetch error
    }
  }, []);

  useEffect(() => {
    void loadCallbackLogs();
  }, [loadCallbackLogs, ledger.length]);

  const cleanDomain =
    builderDomain.trim().replace(/^https?:\/\//i, '').split('/')[0] || 'demo.local';
  const cleanOrderId = builderOrderId.trim() || 'ORD-9042';
  const generatedPath = `/pay/${encodeURIComponent(cleanDomain)}/${encodeURIComponent(cleanOrderId)}`;
  const gatewayOrigin =
    gatewayUrlInput.trim().replace(/\/+$/, '') || detectedGatewayOrigin;
  const fullGeneratedUrl = `${gatewayOrigin}${generatedPath}`;

  const codeSnippets = getMerchantCodeSnippets({
    gatewayOrigin,
    receiverAddress: docsReceiverAddress,
    merchantDomain: docsMerchantDomain,
    merchantName: docsMerchantName,
    merchantKeyPlaceholder: docsMerchantKeyPreview,
  });

  const generatedAiPrompt = generateAiIntegrationPrompt({
    gatewayOrigin,
    merchantDomain: promptDomain,
    receiverAddress: promptReceiver,
    stack: promptStack,
    merchantName: docsMerchantName,
  });

  const handleCopyText = async (text: string, onSuccess: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onSuccess();
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSimulateCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = simOrderId.trim();
    const addr = simReceiver.trim();
    const amt = Number(simAmount);
    const domainCheck = sanitizeDomain(simDomain);

    if (!id || !/^[a-zA-Z0-9_-]{2,64}$/.test(id)) {
      setSimErr('Unique Order ID must be 2–64 alphanumeric, dash, or underscore characters.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setSimErr('Amount must be greater than 0.');
      return;
    }
    if (!isValidBscAddress(addr)) {
      setSimErr('Enter a valid 42-character 0x BEP-20 BSC receiver wallet address.');
      return;
    }
    if (!domainCheck.ok) {
      setSimErr(domainCheck.error || 'Invalid merchant domain.');
      return;
    }
    const cbCheck = validateCallbackUrl(simCallbackUrl);
    if (!cbCheck.ok) {
      setSimErr(cbCheck.error || 'Invalid Callback URL.');
      return;
    }
    const retCheck = validateCallbackUrl(simReturnUrl);
    if (!retCheck.ok) {
      setSimErr(retCheck.error || 'Invalid Return URL.');
      return;
    }

    setSimBusy(true);
    setSimErr('');
    setSimResult(null);

    try {
      const res = await fetch('/api/payments/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sandboxSimulator: true,
          is_demo: true,
          unique_id: id,
          receiver_bsc_address: addr,
          amount: amt.toFixed(2),
          token: simToken,
          merchant_domain: domainCheck.domain,
          callback_url: cbCheck.url,
          return_url: retCheck.url,
        }),
      });
      const parsed = await parseJsonResponse<SimulateCreateResponse>(
        res,
        'Failed to create signed checkout session.'
      );
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.error || 'Failed to create signed checkout session.');
      }
      setSimResult(parsed.data);
    } catch (err) {
      setSimErr(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setSimBusy(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <main>
        {/* Hero Section + Animated JAHID-X API v2 Card */}
        <section id="overview" className="border-b border-slate-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
            <div className="grid gap-10 lg:grid-cols-12 items-stretch">
              <div className="lg:col-span-7 flex flex-col justify-center">
                <p className="text-sm font-medium text-amber-700">
                  BNB Smart Chain · Signed BEP-20 Settlement Gateway
                </p>
                <h1 className="mt-3 font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.1] text-balance">
                  Accept BEP-20 payments with signed checkout links and{' '}
                  <a
                    href="/dev"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/dev');
                    }}
                    className="inline-block underline decoration-amber-500/60 decoration-2 underline-offset-4 hover:decoration-amber-600"
                  >
                    <motion.span
                      animate={{ backgroundPosition: ['200% 0%', '-200% 0%'] }}
                      transition={{ duration: 3.6, repeat: Infinity, ease: 'linear' }}
                      className="bg-gradient-to-r from-slate-900 via-amber-600 to-slate-900 bg-[length:200%_100%] bg-clip-text text-transparent"
                    >
                      JAHID-X API v2
                    </motion.span>
                  </a>
                </h1>
                <p className="mt-5 max-w-2xl text-base leading-relaxed text-slate-600">
                  Your website posts your receiver BSC wallet address, exact amount, and unique order
                  ID to{' '}
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs sm:text-sm text-slate-900 whitespace-nowrap">
                    /api/payments/create
                  </code>
                  . The gateway returns an HMAC-signed{' '}
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs sm:text-sm text-slate-900 whitespace-nowrap">
                    /pay/s/&#123;token&#125;
                  </code>{' '}
                  checkout URL that locks the invoice against browser tampering, verifies the BEP-20
                  transfer via{' '}
                  <a
                    href="/dev"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/dev');
                    }}
                    className="font-bold text-slate-900 underline decoration-amber-500/60 underline-offset-2 hover:text-amber-700"
                  >
                    JAHID-X API v2
                  </a>
                  , and dispatches a signed webhook callback plus return redirect.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigate('/pay/demo.local/ORD-9042')}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open Demo Checkout
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <a
                    href="#ai-prompt"
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Terminal className="h-4 w-4 text-slate-600" />
                    Copy AI Prompt
                  </a>
                  <a
                    href="#api-contract"
                    className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    SDK &amp; cURL Code
                  </a>
                </div>
              </div>

              {/* Right Column: Architectural Visual + Dedicated Animated JAHID-X API v2 Card */}
              <div className="lg:col-span-5">
                <div className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-950 text-white">
                  <div className="relative h-44 sm:h-48 w-full overflow-hidden bg-slate-900">
                    {heroImgFailed ? (
                      <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-slate-900 to-slate-800">
                        <ShieldCheck className="h-10 w-10 text-amber-400" />
                        <p className="mt-2 font-display text-sm font-semibold text-slate-200">
                          BSC BEP-20 Verification Architecture
                        </p>
                      </div>
                    ) : (
                      <Image
                        src="/images/hero_bsc_settlement_1796819887787.jpg"
                        alt="Architectural isometric illustration of the BSC BEP-20 settlement and verification vault"
                        fill
                        sizes="(max-width: 1024px) 100vw, 42vw"
                        referrerPolicy="no-referrer"
                        priority
                        onError={() => setHeroImgFailed(true)}
                        className="object-cover"
                      />
                    )}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/35 to-transparent"
                    />
                  </div>

                  {/* Animated JAHID-X API v2 Engine Card Body */}
                  <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <motion.span
                            aria-hidden="true"
                            animate={{ rotate: [0, -6, 6, 0] }}
                            transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-amber-400"
                          >
                            <Server className="h-4 w-4" />
                          </motion.span>
                          <a
                            href="/dev"
                            onClick={(e) => {
                              e.preventDefault();
                              onNavigate('/dev');
                            }}
                            className="hover:underline decoration-amber-400/70 underline-offset-4"
                          >
                            <motion.span
                              animate={{ backgroundPosition: ['200% 0%', '-200% 0%'] }}
                              transition={{ duration: 3.4, repeat: Infinity, ease: 'linear' }}
                              className="font-mono text-base font-bold tracking-tight bg-gradient-to-r from-white via-amber-300 to-white bg-[length:200%_100%] bg-clip-text text-transparent"
                            >
                              JAHID-X API v2
                            </motion.span>
                          </a>
                        </div>
                        <span className="text-xs font-medium text-slate-400 whitespace-nowrap shrink-0">
                          Chain ID 56
                        </span>
                      </div>

                      <div className="mt-5 space-y-3 border-t border-slate-800/80 pt-4 text-xs sm:text-sm">
                        <div className="flex items-center justify-between gap-3">
                          <span className="inline-flex items-center gap-2 text-slate-300">
                            <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                            Signed /pay/s/&#123;token&#125; Sessions
                          </span>
                          <span className="font-mono text-xs text-emerald-400 shrink-0">
                            HMAC Locked
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <span className="inline-flex items-center gap-2 text-slate-300">
                            <ShieldCheck className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                            HMAC-SHA256 Signed Callbacks
                          </span>
                          <span className="font-mono text-xs text-emerald-400 shrink-0">
                            SHA-256
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <span className="inline-flex items-center gap-2 text-slate-300">
                            <Database className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                            Replay &amp; Tamper Lock
                          </span>
                          <span className="font-mono text-xs text-emerald-400 shrink-0">
                            1x TxID Lock
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Full-width 4-Column Pipeline Strip */}
            <div className="mt-12 grid gap-6 border-t border-slate-200 pt-10 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  01. Site to Create API
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  Your server sends receiver BSC address, amount, and unique ID to{' '}
                  <span className="font-mono text-xs text-slate-800">/api/payments/create</span>.
                </p>
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  02. Signed pay_url Redirect
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  Gateway returns <span className="font-mono text-xs text-slate-800">/pay/s/...</span>{' '}
                  with server-locked invoice details so buyers cannot alter price or wallet.
                </p>
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  03.{' '}
                  <a
                    href="/dev"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/dev');
                    }}
                    className="hover:underline decoration-amber-500/60 underline-offset-4"
                  >
                    <motion.span
                      animate={{ backgroundPosition: ['200% 0%', '-200% 0%'] }}
                      transition={{ duration: 3.6, repeat: Infinity, ease: 'linear' }}
                      className="whitespace-nowrap bg-gradient-to-r from-slate-900 via-amber-600 to-slate-900 bg-[length:200%_100%] bg-clip-text text-transparent"
                    >
                      JAHID-X API v2
                    </motion.span>
                  </a>{' '}
                  Verify
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  Confirms BEP-20 transfer receipt, destination wallet, and exact amount on BNB Smart
                  Chain.
                </p>
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  04. Signed Callback &amp; Return
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  Locks the TxHash &amp; Order ID, posts an HMAC-signed webhook, and shows the
                  merchant return link.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Interactive Merchant Flow Simulator & Demo Orders */}
        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between border-b border-slate-200 pb-5">
              <div className="max-w-xl">
                <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
                  Merchant Flow Simulator &amp; Demo Orders
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Simulate your website calling{' '}
                  <code className="font-mono text-xs text-slate-800">/api/payments/create</code> with
                  your own BSC address to receive a tamper-proof signed{' '}
                  <code className="font-mono text-xs text-slate-800">pay_url</code>.
                </p>
              </div>

              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start shrink-0">
                <button
                  type="button"
                  onClick={() => setSandboxTab('simulate')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sandboxTab === 'simulate'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Site &rarr; Gateway
                </button>
                <button
                  type="button"
                  onClick={() => setSandboxTab('create')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sandboxTab === 'create'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Demo Order
                </button>
                <button
                  type="button"
                  onClick={() => setSandboxTab('url')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sandboxTab === 'url'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Domain URL
                </button>
              </div>
            </div>

            {sandboxTab === 'simulate' && (
              <div className="mt-6 space-y-6">
                <form onSubmit={handleSimulateCreate} className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12 items-end">
                    <div className="lg:col-span-3">
                      <label
                        htmlFor="sim-order-id"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Unique Order ID
                      </label>
                      <div className="mt-1.5 flex gap-1.5">
                        <input
                          id="sim-order-id"
                          type="text"
                          value={simOrderId}
                          onChange={(e) => setSimOrderId(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label="Generate random order ID"
                          onClick={() => setSimOrderId(randomOrderId())}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
                        >
                          <Shuffle className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="lg:col-span-2">
                      <label
                        htmlFor="sim-amount"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Amount
                      </label>
                      <input
                        id="sim-amount"
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={simAmount}
                        onChange={(e) => setSimAmount(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                      />
                    </div>

                    <div className="lg:col-span-2">
                      <label
                        htmlFor="sim-token"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Token
                      </label>
                      <select
                        id="sim-token"
                        value={simToken}
                        onChange={(e) => setSimToken(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                      >
                        <option value="USDT (BEP-20)">USDT (BEP-20)</option>
                        <option value="USDC (BEP-20)">USDC (BEP-20)</option>
                        <option value="BNB (Native)">BNB (Native)</option>
                      </select>
                    </div>

                    <div className="sm:col-span-2 lg:col-span-5">
                      <label
                        htmlFor="sim-receiver"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Receiver BSC (BEP-20) Wallet Address
                      </label>
                      <input
                        id="sim-receiver"
                        type="text"
                        value={simReceiver}
                        onChange={(e) => setSimReceiver(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor="sim-domain"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Merchant Domain
                      </label>
                      <input
                        id="sim-domain"
                        type="text"
                        value={simDomain}
                        onChange={(e) => setSimDomain(e.target.value)}
                        placeholder="myshop.com"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="sim-callback"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Callback URL (Signed Webhook)
                      </label>
                      <input
                        id="sim-callback"
                        type="text"
                        value={simCallbackUrl}
                        onChange={(e) => setSimCallbackUrl(e.target.value)}
                        placeholder="/api/demo/callback-receiver"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="sim-return"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Return Redirect URL
                      </label>
                      <input
                        id="sim-return"
                        type="text"
                        value={simReturnUrl}
                        onChange={(e) => setSimReturnUrl(e.target.value)}
                        placeholder="https://myshop.com/order-complete"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  {simErr && (
                    <p role="alert" className="text-sm font-medium text-red-700">
                      {simErr}
                    </p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={simBusy}
                      className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {simBusy ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Signing Session...
                        </>
                      ) : (
                        <>
                          <Lock className="h-4 w-4" />
                          Request Signed pay_url
                        </>
                      )}
                    </button>
                  </div>
                </form>

                {simResult && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                    data-testid="signed-payurl-result"
                    className="rounded-lg bg-slate-950 p-5 text-slate-100 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
                        <CheckCircle2 className="h-4 w-4" />
                        Signed Checkout Session Created ({simResult.engine})
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(simResult.full_pay_url || simResult.pay_url, () => {
                              setCopiedSimUrl(true);
                              setTimeout(() => setCopiedSimUrl(false), 1800);
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {copiedSimUrl ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                              Copied pay_url
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy pay_url
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate(simResult.pay_url)}
                          className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Open Signed Checkout URL
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-slate-300">
                      <code>{JSON.stringify(simResult, null, 2)}</code>
                    </pre>
                  </motion.div>
                )}
              </div>
            )}

            {sandboxTab === 'create' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const id = demoOrderId.trim();
                  const addr = demoReceiver.trim();
                  const amt = Number(demoAmount);
                  if (!id) {
                    setDemoCreateErr('Unique Order ID is required.');
                    return;
                  }
                  if (!Number.isFinite(amt) || amt <= 0) {
                    setDemoCreateErr('Amount must be greater than 0.');
                    return;
                  }
                  if (!isValidBscAddress(addr)) {
                    setDemoCreateErr('Enter a valid 42-character 0x BEP-20 BSC address.');
                    return;
                  }
                  const cbCheck = validateCallbackUrl(demoCallbackUrl);
                  if (!cbCheck.ok) {
                    setDemoCreateErr(cbCheck.error || 'Invalid Callback Webhook URL.');
                    return;
                  }
                  const retCheck = validateCallbackUrl(demoReturnUrl);
                  if (!retCheck.ok) {
                    setDemoCreateErr(retCheck.error || 'Invalid Return URL.');
                    return;
                  }
                  setDemoCreateBusy(true);
                  setDemoCreateErr('');
                  try {
                    const res = await fetch('/api/demo/orders', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        uniqueId: id,
                        amount: demoAmount.trim(),
                        token: demoToken,
                        receiverAddress: addr,
                        callbackUrl: cbCheck.url,
                        returnUrl: retCheck.url,
                      }),
                    });
                    const parsed = await parseJsonResponse<{
                      order?: { checkoutPath?: string };
                    }>(res, 'Could not create demo order.');
                    if (!parsed.ok || !parsed.data?.order) {
                      throw new Error(parsed.error || 'Could not create demo order.');
                    }
                    onNavigate(
                      parsed.data.order.checkoutPath ||
                        `/pay/demo.local/${encodeURIComponent(id)}`
                    );
                  } catch (err) {
                    setDemoCreateErr(
                      err instanceof Error ? err.message : 'Failed to create demo order.'
                    );
                  } finally {
                    setDemoCreateBusy(false);
                  }
                }}
                className="mt-6 space-y-4"
              >
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12 items-end">
                  <div className="lg:col-span-3">
                    <label
                      htmlFor="home-demo-id"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Order ID
                    </label>
                    <div className="mt-1.5 flex gap-1.5">
                      <input
                        id="home-demo-id"
                        type="text"
                        value={demoOrderId}
                        onChange={(e) => setDemoOrderId(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        aria-label="Randomize demo order ID"
                        onClick={() => setDemoOrderId(randomOrderId())}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
                      >
                        <Shuffle className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-2">
                    <label
                      htmlFor="home-demo-amount"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Amount
                    </label>
                    <input
                      id="home-demo-amount"
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={demoAmount}
                      onChange={(e) => setDemoAmount(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                    />
                  </div>

                  <div className="lg:col-span-2">
                    <label
                      htmlFor="home-demo-token"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Token
                    </label>
                    <select
                      id="home-demo-token"
                      value={demoToken}
                      onChange={(e) => setDemoToken(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      <option value="USDT (BEP-20)">USDT (BEP-20)</option>
                      <option value="USDC (BEP-20)">USDC (BEP-20)</option>
                      <option value="BNB (Native)">BNB (Native)</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2 lg:col-span-5">
                    <label
                      htmlFor="home-demo-receiver"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Receiver BSC Address
                    </label>
                    <input
                      id="home-demo-receiver"
                      type="text"
                      value={demoReceiver}
                      onChange={(e) => setDemoReceiver(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="home-demo-callback"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Callback Webhook URL
                    </label>
                    <input
                      id="home-demo-callback"
                      type="text"
                      value={demoCallbackUrl}
                      onChange={(e) => setDemoCallbackUrl(e.target.value)}
                      placeholder="/api/demo/callback-receiver"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="home-demo-return"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Return URL (Optional)
                    </label>
                    <input
                      id="home-demo-return"
                      type="text"
                      value={demoReturnUrl}
                      onChange={(e) => setDemoReturnUrl(e.target.value)}
                      placeholder="https://yourstore.com/order-complete"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                {demoCreateErr && (
                  <p role="alert" className="text-sm font-medium text-red-700">
                    {demoCreateErr}
                  </p>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={demoCreateBusy}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {demoCreateBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Creating Demo Order...
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4" />
                        Create Demo Order &amp; Launch Checkout
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {sandboxTab === 'url' && (
              <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-12 items-end">
                <div className="lg:col-span-4">
                  <label
                    htmlFor="builder-domain"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Merchant Base Domain
                  </label>
                  <input
                    id="builder-domain"
                    type="text"
                    value={builderDomain}
                    onChange={(e) => setBuilderDomain(e.target.value)}
                    placeholder="demo.local"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div className="lg:col-span-3">
                  <label
                    htmlFor="builder-order"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Unique Order ID
                  </label>
                  <input
                    id="builder-order"
                    type="text"
                    value={builderOrderId}
                    onChange={(e) => setBuilderOrderId(e.target.value)}
                    placeholder="ORD-9042"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center gap-2.5">
                  <div className="flex-1 min-w-[200px] rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-xs text-slate-700 truncate">
                    {generatedPath}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(fullGeneratedUrl, () => {
                        setCopiedUrl(true);
                        setTimeout(() => setCopiedUrl(false), 1800);
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        Copy
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(generatedPath)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open Checkout
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Multi-Language User-Side Integration Code */}
        <section id="api-contract" className="mx-auto max-w-6xl px-4 pb-12 sm:px-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between border-b border-slate-200 pb-5">
              <div>
                <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
                  Multi-Language Merchant SDK &amp; Callback Code
                </h2>
                <p className="mt-1 text-sm text-slate-600 flex flex-wrap items-center gap-1.5">
                  <span>Signed session creation, cURL requests &amp; HMAC callback handlers for</span>
                  <a
                    href="/dev"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/dev');
                    }}
                    className="inline-flex items-center gap-1 hover:underline decoration-amber-600/70 underline-offset-4"
                  >
                    <motion.span
                      animate={{ backgroundPosition: ['200% 0%', '-200% 0%'] }}
                      transition={{ duration: 3.6, repeat: Infinity, ease: 'linear' }}
                      className="inline-flex items-center gap-1 font-mono text-xs font-semibold bg-gradient-to-r from-slate-900 via-amber-600 to-slate-900 bg-[length:200%_100%] bg-clip-text text-transparent"
                    >
                      <Server className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                      JAHID-X API v2
                    </motion.span>
                  </a>
                </p>
              </div>

              <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 self-start">
                {CODE_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveDocTab(tab.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeDocTab === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Auto-Detected Gateway URL & Custom Docs Info Fields */}
            <div className="mt-5 space-y-4 rounded-lg bg-slate-50 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="docs-gateway-origin"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800"
                    >
                      <Globe className="h-3.5 w-3.5 text-amber-600" />
                      Auto-Detected Gateway URL (Injected into All Code &amp; AI Prompt)
                    </label>
                    <span className="font-mono text-[11px] text-emerald-700">
                      {gatewayOrigin === detectedGatewayOrigin
                        ? 'Auto-detected live host'
                        : 'Custom override active'}
                    </span>
                  </div>
                  <input
                    id="docs-gateway-origin"
                    type="text"
                    data-testid="auto-detected-gateway-url"
                    value={gatewayUrlInput}
                    onChange={(e) => setGatewayUrlInput(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs sm:text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(gatewayOrigin, () => {
                        setCopiedGatewayUrl(true);
                        setTimeout(() => setCopiedGatewayUrl(false), 1800);
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedGatewayUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Copied URL
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy URL
                      </>
                    )}
                  </button>
                  {gatewayOrigin !== detectedGatewayOrigin && (
                    <button
                      type="button"
                      onClick={() => setGatewayUrlInput(detectedGatewayOrigin)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Reset Auto-Detect
                    </button>
                  )}
                </div>
              </div>

              <div className="grid gap-3 border-t border-slate-200/80 pt-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label
                    htmlFor="docs-merchant-domain"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Custom Merchant Domain
                  </label>
                  <input
                    id="docs-merchant-domain"
                    type="text"
                    value={docsMerchantDomain}
                    onChange={(e) => setDocsMerchantDomain(e.target.value)}
                    placeholder="myshop.com"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="docs-merchant-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Custom Merchant Name
                  </label>
                  <input
                    id="docs-merchant-name"
                    type="text"
                    value={docsMerchantName}
                    onChange={(e) => setDocsMerchantName(e.target.value)}
                    placeholder="My Digital Store"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="docs-receiver-address"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Receiver BSC Wallet
                  </label>
                  <input
                    id="docs-receiver-address"
                    type="text"
                    value={docsReceiverAddress}
                    onChange={(e) => setDocsReceiverAddress(e.target.value)}
                    placeholder="0x..."
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="docs-merchant-key"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Merchant Key Placeholder
                  </label>
                  <input
                    id="docs-merchant-key"
                    type="text"
                    value={docsMerchantKeyPreview}
                    onChange={(e) => setDocsMerchantKeyPreview(e.target.value)}
                    placeholder="jxk_live_... (optional)"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="mt-5 overflow-hidden rounded-lg border border-slate-800 bg-slate-950 text-slate-100">
              <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-4 py-2.5">
                <span className="font-mono text-xs text-slate-400 truncate">
                  {codeSnippets[activeDocTab].filename}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(codeSnippets[activeDocTab].content, () => {
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 1800);
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedCode ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Code
                    </>
                  )}
                </button>
              </div>
              <pre className="overflow-x-auto p-4 font-mono text-xs sm:text-sm leading-relaxed text-slate-200">
                <code>{codeSnippets[activeDocTab].content}</code>
              </pre>
            </div>
          </div>
        </section>

        {/* Ready-to-Use AI Integration Prompt */}
        <section id="ai-prompt" className="mx-auto max-w-6xl px-4 pb-12 sm:px-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between border-b border-slate-200 pb-5">
              <div className="max-w-2xl">
                <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
                  Ready-to-Use AI Integration Prompt
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Select your website language and copy this prompt into any AI coding assistant so it
                  generates your server-to-server{' '}
                  <code className="font-mono text-xs text-slate-800">/api/payments/create</code>{' '}
                  call, signed HMAC callback validation, and anti-double-credit DB lock.
                </p>
              </div>

              <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 self-start">
                {PROMPT_STACK_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPromptStack(tab.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      promptStack === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="prompt-merchant-domain"
                  className="block text-sm font-medium text-slate-800"
                >
                  Your Website Domain
                </label>
                <input
                  id="prompt-merchant-domain"
                  type="text"
                  value={promptDomain}
                  onChange={(e) => setPromptDomain(e.target.value)}
                  placeholder="myshop.com"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="prompt-receiver-address"
                  className="block text-sm font-medium text-slate-800"
                >
                  Your Receiver BSC (BEP-20) Wallet Address
                </label>
                <input
                  id="prompt-receiver-address"
                  type="text"
                  value={promptReceiver}
                  onChange={(e) => setPromptReceiver(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs sm:text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-5 overflow-hidden rounded-lg border border-slate-800 bg-slate-950 text-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
                <span className="inline-flex items-center gap-2 font-mono text-xs text-slate-300">
                  <Terminal className="h-3.5 w-3.5 text-amber-400" />
                  <span>Universal AI Prompt ({promptStack.toUpperCase()} · </span>
                  <a
                    href="/dev"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/dev');
                    }}
                    className="text-amber-300 hover:underline underline-offset-2"
                  >
                    JAHID-X API v2
                  </a>
                  <span>)</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(generatedAiPrompt, () => {
                      setCopiedAiPrompt(true);
                      setTimeout(() => setCopiedAiPrompt(false), 2000);
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedAiPrompt ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Prompt Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy AI Prompt
                    </>
                  )}
                </button>
              </div>
              <pre
                data-testid="ai-prompt-preview"
                className="max-h-96 overflow-auto whitespace-pre-wrap p-4 font-mono text-xs leading-relaxed text-slate-200"
              >
                <code>{generatedAiPrompt}</code>
              </pre>
            </div>
          </div>
        </section>

        {/* Verified Anti-Replay Ledger & Sandbox Callback Deliveries */}
        <section id="verified-ledger" className="mx-auto max-w-6xl px-4 pb-12 sm:px-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between border-b border-slate-200 pb-6">
              <div>
                <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
                  Verified Anti-Replay Order Ledger
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Every transaction confirmed via{' '}
                  <a
                    href="/dev"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/dev');
                    }}
                    className="font-bold text-slate-900 underline decoration-amber-500/60 underline-offset-2 hover:text-amber-700"
                  >
                    JAHID-X API v2
                  </a>{' '}
                  is masked for anti-scraping privacy and locked so no TxHash or Order ID can be
                  credited twice.
                </p>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
                <div className="relative flex-1 sm:flex-initial sm:w-64 min-w-[190px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="search"
                    aria-label="Search ledger by order ID, merchant, or TxHash"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter order ID or merchant..."
                    className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void refreshLedger()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-4 w-4 ${ledgerLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            {/* Quiet Executive Settlement Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 py-4">
              <div className="py-2 sm:py-0 sm:pr-6">
                <p className="text-xs font-medium text-slate-500">Verified Orders</p>
                <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                  {ledger.length}
                </p>
              </div>
              <div className="py-2 sm:py-0 sm:px-6">
                <p className="text-xs font-medium text-slate-500">Settled Volume</p>
                <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                  {ledger
                    .reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
                    .toFixed(2)}{' '}
                  <span className="text-sm font-medium text-slate-500">Tokens</span>
                </p>
              </div>
              <div className="py-2 sm:py-0 sm:pl-6">
                <p className="text-xs font-medium text-slate-500">Signed Callbacks Delivered</p>
                <p className="mt-1 font-display text-2xl font-bold text-emerald-700 tabular-nums">
                  {ledger.filter((r) => r.callbackStatus === 'delivered').length}
                </p>
              </div>
            </div>

            {/* Table */}
            <div className="mt-6 overflow-x-auto">
              {ledgerLoading && ledger.length === 0 ? (
                <div className="space-y-2 py-4">
                  <div className="h-10 w-full animate-pulse rounded bg-slate-100" />
                  <div className="h-10 w-full animate-pulse rounded bg-slate-100" />
                  <div className="h-10 w-full animate-pulse rounded bg-slate-100" />
                </div>
              ) : ledger.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    No verified transactions match your filter.
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Create a signed session or demo order above and verify a payment to populate
                    the anti-replay ledger.
                  </p>
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                      <th className="py-3 pr-4">Order ID</th>
                      <th className="py-3 pr-4">Merchant</th>
                      <th className="py-3 pr-4">Masked TxHash</th>
                      <th className="py-3 pr-4 text-right">Amount</th>
                      <th className="py-3 pr-4 text-right">Block</th>
                      <th className="py-3 pr-4">Callback</th>
                      <th className="py-3">Verification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledger.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {row.uniqueId}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {row.merchantDomain}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {row.txHash}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                          {row.amount} {row.token}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          #{row.blockNumber}
                        </td>
                        <td className="py-3 pr-4 text-xs whitespace-nowrap">
                          {row.callbackStatus === 'delivered' ? (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              Delivered ({row.callbackHttpCode ?? 200})
                              {row.callbackSigned ? ' · Signed' : ''}
                            </span>
                          ) : row.callbackStatus === 'failed' ? (
                            <span className="inline-flex items-center gap-1 font-medium text-red-700">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              Failed
                            </span>
                          ) : (
                            <span className="text-slate-400">None</span>
                          )}
                        </td>
                        <td className="py-3 text-xs whitespace-nowrap">
                          <span className="font-mono font-medium text-slate-800">
                            Verified ·{' '}
                            <a
                              href="/dev"
                              onClick={(e) => {
                                e.preventDefault();
                                onNavigate('/dev');
                              }}
                              className="underline decoration-amber-500/60 underline-offset-2 hover:text-amber-700"
                            >
                              {row.verificationEngine || 'JAHID-X API v2'}
                            </a>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Sandbox Callback Deliveries Feed */}
            {callbackLogs.length > 0 && (
              <div className="mt-8 border-t border-slate-200 pt-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    Recent Sandbox Callback Deliveries
                  </h3>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {callbackLogs.length} received at /api/demo/callback-receiver
                  </span>
                </div>
                <ul className="mt-3 divide-y divide-slate-100 rounded-lg bg-slate-50 px-4">
                  {callbackLogs.slice(0, 5).map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono font-semibold text-emerald-700">
                          HTTP {entry.httpCode}
                          {entry.signed ? ' · HMAC Signed' : ''}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono font-semibold text-slate-900">
                          {entry.payload.unique_id}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-slate-700 tabular-nums">
                          {entry.payload.amount} {entry.payload.token}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-slate-500">{entry.payload.event}</span>
                      </div>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {new Date(entry.receivedAt).toLocaleTimeString()}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Firebase Firestore Payment History Backup Panel */}
            <div id="firebase-backup" className="mt-8 border-t border-slate-200 pt-6">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Cloud className="h-4 w-4 text-amber-600 shrink-0" />
                    Firebase Cloud Backup for Payment History
                  </h3>
                  <p className="mt-1 text-xs sm:text-sm text-slate-600">
                    Archive immutable verified payment records into your private Firebase Firestore
                    vault (auto-backs up newly verified orders when connected).
                  </p>
                </div>

                {!backupUser ? (
                  <button
                    type="button"
                    disabled={backupConnectBusy}
                    onClick={() => void handleConnectBackup()}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {backupConnectBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Connecting Vault...
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 text-amber-400" />
                        Connect Firebase Backup
                      </>
                    )}
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-600 mr-1">
                      Vault: <strong className="text-slate-900">{backupUser.email}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={backupSyncBusy || ledger.length === 0}
                      onClick={() => void handleBackupNow()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {backupSyncBusy ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Backing Up...
                        </>
                      ) : (
                        <>
                          <Cloud className="h-3.5 w-3.5 text-amber-400" />
                          Backup History Now
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void refreshCloudBackups()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Refresh
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDisconnectBackup()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Disconnect
                    </button>
                  </div>
                )}
              </div>

              {backupStatusMsg && (
                <p className="mt-3 text-xs font-medium text-emerald-700">{backupStatusMsg}</p>
              )}
              {backupErrorMsg && (
                <FirebaseAuthAlert error={backupErrorMsg} className="mt-3" />
              )}

              {backupUser && (
                <div className="mt-4 rounded-lg bg-slate-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80 text-xs">
                    <span className="font-semibold text-slate-800">
                      Firestore Archived Records
                    </span>
                    <span className="font-mono text-slate-600 tabular-nums">
                      {backupItems.length} saved in Firebase
                    </span>
                  </div>

                  {backupItems.length === 0 ? (
                    <p className="pt-3 text-xs text-slate-500">
                      No payment records backed up yet. Click &ldquo;Backup History Now&rdquo; to
                      save the current verified ledger into Firestore.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-200/70">
                      {backupItems.slice(0, 8).map((item) => (
                        <li
                          key={item.backupId}
                          className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                            <span className="font-mono font-semibold text-slate-900">
                              {item.uniqueId}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono text-slate-700 tabular-nums">
                              {item.amount} {item.token}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono text-slate-500 truncate max-w-[180px]">
                              {item.txHash}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono text-emerald-700">
                              {item.verificationEngine}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove backup ${item.uniqueId}`}
                            onClick={() => void handleDeleteBackup(item.backupId)}
                            className="inline-flex items-center gap-1 text-slate-500 hover:text-red-700 cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Developer Profile & Bio Card */}
        <section id="developer-bio" className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-4 sm:gap-5">
                <div
                  aria-hidden="true"
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-slate-900 font-display text-lg font-bold tracking-tight text-amber-400"
                >
                  JX
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <a
                      href="/dev"
                      onClick={(e) => {
                        e.preventDefault();
                        onNavigate('/dev');
                      }}
                      className="font-medium text-slate-700 hover:text-slate-900 hover:underline underline-offset-2"
                    >
                      Developer Profile
                    </a>
                    <span aria-hidden="true">·</span>
                    <a
                      href="/dev"
                      onClick={(e) => {
                        e.preventDefault();
                        onNavigate('/dev');
                      }}
                      className="font-semibold text-slate-800 hover:text-amber-700 hover:underline underline-offset-2"
                    >
                      JAHID-X API v2 Architect
                    </a>
                    <span aria-hidden="true">·</span>
                    <span>BSC BEP-20 Systems</span>
                  </div>
                  <h2 className="mt-1 font-display text-xl font-bold tracking-tight text-slate-900">
                    Jahid
                  </h2>
                  <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-600">
                    Architect of BSC PayGate &amp;{' '}
                    <a
                      href="/dev"
                      onClick={(e) => {
                        e.preventDefault();
                        onNavigate('/dev');
                      }}
                      className="font-semibold text-slate-900 underline decoration-amber-500/60 underline-offset-2 hover:text-amber-700"
                    >
                      JAHID-X API v2
                    </a>
                    . Contact directly for custom BEP-20 checkout setups, signed webhook audits,
                    merchant key provisioning, or backend integration support.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <a
                  href="https://t.me/DEVELOPER_JAHID_BHAI"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Send className="h-4 w-4 text-amber-400" />
                  Telegram: @DEVELOPER_JAHID_BHAI
                  <ExternalLink className="h-3.5 w-3.5 text-slate-300" />
                </a>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText('@DEVELOPER_JAHID_BHAI', () => {
                      setCopiedTelegram(true);
                      setTimeout(() => setCopiedTelegram(false), 1800);
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedTelegram ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      Copy Handle
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-t border-slate-200 pt-5 text-xs">
              <div className="py-2 sm:py-0 sm:pr-5">
                <p className="text-slate-500">Verification Engine</p>
                <p className="mt-0.5 font-mono font-semibold text-slate-900">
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
                  (Chain ID 56)
                </p>
              </div>
              <div className="py-2 sm:py-0 sm:px-5">
                <p className="text-slate-500">Security Controls</p>
                <p className="mt-0.5 font-mono font-semibold text-slate-900">
                  HMAC-SHA256 + Whitelist Guard
                </p>
              </div>
              <div className="py-2 sm:py-0 sm:pl-5">
                <p className="text-slate-500">Direct Contact Telegram</p>
                <p className="mt-0.5 font-mono font-semibold text-slate-900">
                  @DEVELOPER_JAHID_BHAI
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Quiet Footer */}
        <footer className="border-t border-slate-200 bg-white">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 sm:px-6 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              <span>BSC PayGate</span>
              <span aria-hidden="true">·</span>
              <a
                href="/dev"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/dev');
                }}
                className="font-mono font-medium text-slate-700 hover:text-slate-900 hover:underline underline-offset-2"
              >
                JAHID-X API v2
              </a>
              <span aria-hidden="true">·</span>
              <a
                href="https://t.me/DEVELOPER_JAHID_BHAI"
                target="_blank"
                rel="noreferrer"
                className="font-mono text-slate-700 hover:text-slate-900"
              >
                @DEVELOPER_JAHID_BHAI
              </a>
            </div>
            <div className="flex flex-wrap items-center gap-5">
              <a href="#api-contract" className="hover:text-slate-900 whitespace-nowrap">
                SDK &amp; API
              </a>
              <button
                type="button"
                onClick={() => onNavigate('/dev')}
                className="hover:text-slate-900 cursor-pointer whitespace-nowrap"
              >
                Dev Profile
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/merchant')}
                className="hover:text-slate-900 cursor-pointer whitespace-nowrap"
              >
                Merchant Portal
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/admin')}
                className="hover:text-slate-900 cursor-pointer whitespace-nowrap"
              >
                Admin Console
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/pay')}
                className="hover:text-slate-900 cursor-pointer whitespace-nowrap"
              >
                Checkout
              </button>
            </div>
          </div>
        </footer>
      </main>
    </MotionConfig>
  );
}
