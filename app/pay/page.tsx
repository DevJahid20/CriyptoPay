'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { CheckoutPage } from '@/components/CheckoutPage';

function PayHubInner() {
  const searchParams = useSearchParams();
  const qSession = searchParams.get('session') || '';
  const qDomain = searchParams.get('domain') || '';
  const qOrderId = searchParams.get('orderId') || '';

  if (qSession) {
    return (
      <CheckoutPage
        mode="session"
        sessionToken={qSession}
        merchantDomain=""
        uniqueId=""
      />
    );
  }

  if (qDomain && qOrderId) {
    return (
      <CheckoutPage
        mode="merchant_domain"
        sessionToken=""
        merchantDomain={qDomain}
        uniqueId={qOrderId}
      />
    );
  }

  return (
    <CheckoutPage
      mode="hub"
      sessionToken=""
      merchantDomain=""
      uniqueId=""
    />
  );
}

export default function PayPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-slate-500">
          Loading checkout...
        </div>
      }
    >
      <PayHubInner />
    </Suspense>
  );
}
