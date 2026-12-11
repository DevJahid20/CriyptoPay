'use client';

import { AlertTriangle, Check, Copy, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { parseFirebaseAuthError } from '@/lib/firebaseBackup';

interface FirebaseAuthAlertProps {
  error: string;
  alternativeHint?: string;
  className?: string;
}

export function FirebaseAuthAlert({
  error,
  alternativeHint,
  className = '',
}: FirebaseAuthAlertProps) {
  const [copiedHost, setCopiedHost] = useState(false);

  if (!error) return null;

  const parsed = parseFirebaseAuthError(error);

  if (!parsed.isUnauthorizedDomain) {
    return (
      <p
        role="alert"
        className={`rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800 ${className}`}
      >
        {parsed.message}
      </p>
    );
  }

  const handleCopyDomain = async () => {
    try {
      await navigator.clipboard.writeText(parsed.unauthorizedHost);
      setCopiedHost(true);
      setTimeout(() => setCopiedHost(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      role="alert"
      className={`rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs sm:text-sm text-amber-950 space-y-2.5 ${className}`}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
        <div className="space-y-1">
          <p className="font-semibold text-amber-950">
            Google Sign-In Domain Authorization Required ({parsed.unauthorizedHost})
          </p>
          <p className="text-xs leading-relaxed text-amber-900">
            Add <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono font-semibold">{parsed.unauthorizedHost}</code>{' '}
            under <strong>Firebase Console &rarr; Authentication &rarr; Settings &rarr; Authorized domains</strong>{' '}
            for project <code className="font-mono font-semibold">{parsed.projectId}</code>.
          </p>
          {alternativeHint && (
            <p className="text-xs font-medium text-emerald-900">{alternativeHint}</p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => void handleCopyDomain()}
          className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-amber-100/60 cursor-pointer"
        >
          {copiedHost ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              Copied {parsed.unauthorizedHost}
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy Domain
            </>
          )}
        </button>
        <a
          href={parsed.authorizedDomainsUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
        >
          Open Firebase Authorized Domains
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </div>
  );
}
