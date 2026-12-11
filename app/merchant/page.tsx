import type { Metadata } from 'next';
import { MerchantPortal } from '@/components/MerchantPortal';

export const metadata: Metadata = {
  title: 'Merchant Portal · BSC PayGate',
};

export default function MerchantPage() {
  return <MerchantPortal />;
}
