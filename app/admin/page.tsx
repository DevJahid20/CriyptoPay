import type { Metadata } from 'next';
import { AdminPanel } from '@/components/AdminPanel';

export const metadata: Metadata = {
  title: 'Admin Console · BSC PayGate',
};

export default function AdminPage() {
  return <AdminPanel />;
}
