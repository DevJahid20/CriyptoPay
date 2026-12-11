import type { Metadata } from 'next';
import { DM_Sans, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { GatewayProvider } from '@/components/GatewayProvider';
import './globals.css';

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-display',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'BSC PayGate',
  description:
    'BEP-20 BSC payment verification checkout gateway powered by JAHID-X API v2 with signed payment sessions, webhook callbacks, and anti-replay protection.',
  openGraph: {
    title: 'BSC PayGate',
    description:
      'BEP-20 BSC payment verification checkout gateway powered by JAHID-X API v2 with signed payment sessions, webhook callbacks, and anti-replay protection.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'BSC PayGate',
    description:
      'BEP-20 BSC payment verification checkout gateway powered by JAHID-X API v2 with signed payment sessions, webhook callbacks, and anti-replay protection.',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${dmSans.variable} ${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen bg-[#F8FAFC] text-slate-900 antialiased">
        <GatewayProvider>{children}</GatewayProvider>
      </body>
    </html>
  );
}
