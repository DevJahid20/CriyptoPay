import type { Metadata } from 'next';
import { CheckoutPage } from '@/components/CheckoutPage';

export const metadata: Metadata = {
  title: 'Signed Checkout · BSC PayGate',
  robots: { index: false, follow: false },
};

function safeDecode(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export default async function SignedCheckoutPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return (
    <CheckoutPage
      mode="session"
      sessionToken={safeDecode(token)}
      merchantDomain=""
      uniqueId=""
    />
  );
}
