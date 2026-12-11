import type { Metadata } from 'next';
import { DevProfilePage } from '@/components/DevProfilePage';

export const metadata: Metadata = {
  title: 'Developer Profile · JAHID-X API v2 | BSC PayGate',
};

export default function DevPage() {
  return <DevProfilePage />;
}
