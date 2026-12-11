import type { Metadata } from 'next';
import { CheckoutPage } from '@/components/CheckoutPage';

export const metadata: Metadata = {
  title: 'Merchant Checkout · BSC PayGate',
  robots: { index: false, follow: false },
};

function safeDecode(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export default async function DomainCheckoutPage({
  params,
}: {
  params: Promise<{ merchantDomain: string; uniqueId: string }>;
}) {
  const { merchantDomain, uniqueId } = await params;
  return (
    <CheckoutPage
      mode="merchant_domain"
      sessionToken=""
      merchantDomain={safeDecode(merchantDomain)}
      uniqueId={safeDecode(uniqueId)}
    />
  );
}
