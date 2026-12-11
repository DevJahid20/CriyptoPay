'use client';

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Database,
  ExternalLink,
  Globe,
  KeyRound,
  Lock,
  Send,
  Server,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { motion, MotionConfig } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function DevProfilePage() {
  const router = useRouter();
  const [copiedTelegram, setCopiedTelegram] = useState(false);

  const onNavigate = (path: string) => {
    router.push(path);
  };

  const handleCopyTelegram = async () => {
    try {
      await navigator.clipboard.writeText('@DEVELOPER_JAHID_BHAI');
      setCopiedTelegram(true);
      setTimeout(() => setCopiedTelegram(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:py-14 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Gateway Docs
          </button>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('/merchant')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Merchant Portal
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Admin Console
            </button>
          </div>
        </div>

        {/* Hero Bio & JAHID-X API v2 Architect Card */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: EASE_OUT_EXPO }}
          className="overflow-hidden rounded-xl border border-slate-200 bg-white"
        >
          <div className="bg-slate-950 px-6 py-7 sm:px-8 sm:py-9 text-white">
            <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-4 sm:gap-5">
                <div
                  aria-hidden="true"
                  className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-slate-900 border border-slate-800 font-display text-xl font-bold tracking-tight text-amber-400"
                >
                  JX
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400">
                    <span>Developer Profile</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1.5 text-amber-300 font-mono font-semibold">
                      <motion.span
                        aria-hidden="true"
                        animate={{ rotate: [0, -6, 6, 0] }}
                        transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
                        className="inline-flex"
                      >
                        <Server className="h-3.5 w-3.5" />
                      </motion.span>
                      <motion.span
                        animate={{ backgroundPosition: ['200% 0%', '-200% 0%'] }}
                        transition={{ duration: 3.4, repeat: Infinity, ease: 'linear' }}
                        className="bg-gradient-to-r from-white via-amber-300 to-white bg-[length:200%_100%] bg-clip-text text-transparent"
                      >
                        JAHID-X API v2
                      </motion.span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Chain ID 56</span>
                  </div>

                  <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                    Jahid
                  </h1>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-300">
                    Full-Stack Gateway Architect behind BSC PayGate &amp;{' '}
                    <strong className="text-white">JAHID-X API v2</strong>. Specialized in
                    tamper-proof BEP-20 USDT/BNB verification engines, HMAC-SHA256 signed webhook
                    pipelines, anti-replay ledger locking, and multi-tenant merchant settlements.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <a
                  href="https://t.me/DEVELOPER_JAHID_BHAI"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-300 transition-colors whitespace-nowrap shrink-0"
                >
                  <Send className="h-4 w-4" />
                  Telegram: @DEVELOPER_JAHID_BHAI
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyTelegram()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedTelegram ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-400" />
                      Copied Handle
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-white">
            <div className="p-5 sm:p-6">
              <p className="text-xs font-medium text-slate-500">Verification Engine</p>
              <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                JAHID-X API v2 (BNB Smart Chain)
              </p>
              <p className="mt-1 text-xs text-slate-600">
                On-chain BEP-20 transfer log inspection &amp; exact decimal amount matching.
              </p>
            </div>
            <div className="p-5 sm:p-6">
              <p className="text-xs font-medium text-slate-500">Security Guarantees</p>
              <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                HMAC-SHA256 + 1x Replay Lock
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Server-locked amounts, signed webhooks, domain whitelist, and masked public ledger.
              </p>
            </div>
            <div className="p-5 sm:p-6">
              <p className="text-xs font-medium text-slate-500">Direct Contact</p>
              <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                @DEVELOPER_JAHID_BHAI
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Available on Telegram for custom merchant setups, API key provisioning, and audits.
              </p>
            </div>
          </div>
        </motion.section>

        {/* Architecture & Capabilities Grid */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
          <div className="border-b border-slate-200 pb-4">
            <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
              JAHID-X API v2 Architecture &amp; Controls
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Core systems engineered into BSC PayGate to block scraping, balance spoofing, and
              unauthorized merchant redirects.
            </p>
          </div>

          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Lock className="h-4 w-4 text-amber-600" />
                Tamper-Proof /pay/s/&#123;token&#125;
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Amounts and receiver BSC wallets stay locked server-side inside signed HMAC
                sessions so checkout browsers can never modify invoice values.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-amber-600" />
                Signed Webhook Callbacks
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Every callback sends <code className="font-mono">X-JAHID-X-Signature</code> and{' '}
                <code className="font-mono">X-JAHID-X-Timestamp</code> while keeping private webhook
                URLs hidden from buyers on checkout pages.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Database className="h-4 w-4 text-amber-600" />
                Anti-Replay Ledger + Firestore
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Unique order IDs and BSC TxHashes are atomically locked after first verification,
                with optional Firebase Firestore vault backup.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <KeyRound className="h-4 w-4 text-amber-600" />
                Scoped Merchant API Keys
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Admin-issued <code className="font-mono">jxk_live_...</code> keys are hashed with
                SHA-256 on the server and optionally scoped to specific merchant domains.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Globe className="h-4 w-4 text-amber-600" />
                Redirect Domain Whitelist
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Server-side domain guard blocks unapproved merchant domains, return URLs, private
                IPs, and unauthorized callback destinations.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Terminal className="h-4 w-4 text-amber-600" />
                Multi-Language SDK &amp; cURL
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Live auto-detected gateway snippets for PHP, Python, cURL, HTML, Next.js, Node.js,
                and Vercel deployments.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-5">
            <button
              type="button"
              onClick={() => onNavigate('/pay/demo.local/ORD-9042')}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer"
            >
              Try Demo Checkout
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/merchant')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              Open Merchant Portal
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              View SDK &amp; AI Prompt
            </button>
          </div>
        </section>
      </main>
    </MotionConfig>
  );
}
