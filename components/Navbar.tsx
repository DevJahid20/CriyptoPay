'use client';

import { Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname() || '/';
  const router = useRouter();

  const currentRoute: 'home' | 'pay' | 'admin' | 'dev' | 'merchant' = pathname.startsWith('/pay')
    ? 'pay'
    : pathname.startsWith('/admin')
    ? 'admin'
    : pathname.startsWith('/dev')
    ? 'dev'
    : pathname.startsWith('/merchant')
    ? 'merchant'
    : 'home';

  const handleHashLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, hash: string) => {
    e.preventDefault();
    setMobileOpen(false);
    if (currentRoute !== 'home') {
      router.push(`/#${hash}`);
      setTimeout(() => {
        const el = document.getElementById(hash);
        el?.scrollIntoView({ behavior: 'smooth' });
      }, 120);
      return;
    }
    const el = document.getElementById(hash);
    el?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <Link
          href="/"
          onClick={() => setMobileOpen(false)}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-slate-900 rounded"
        >
          BSC PayGate
        </Link>

        {/* Zone 2: 5 concise single-line text nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
        >
          <a
            href="/#overview"
            onClick={(e) => handleHashLinkClick(e, 'overview')}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Overview
          </a>
          <a
            href="/#api-contract"
            onClick={(e) => handleHashLinkClick(e, 'api-contract')}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            SDK &amp; API
          </a>
          <Link
            href="/dev"
            onClick={() => setMobileOpen(false)}
            className={`hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
              currentRoute === 'dev' ? 'text-slate-900 font-semibold underline' : ''
            }`}
          >
            Developer
          </Link>
          <Link
            href="/merchant"
            onClick={() => setMobileOpen(false)}
            className={`hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
              currentRoute === 'merchant' ? 'text-slate-900 font-semibold underline' : ''
            }`}
          >
            Merchant
          </Link>
          <Link
            href="/admin"
            onClick={() => setMobileOpen(false)}
            className={`hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
              currentRoute === 'admin' ? 'text-slate-900 font-semibold underline' : ''
            }`}
          >
            Admin
          </Link>
        </nav>

        {/* Zone 3: 1 Primary Action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              router.push('/pay/demo.local/ORD-9042');
            }}
            className="hidden sm:inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
          >
            Demo Checkout
          </button>
          <button
            type="button"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex md:hidden h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-slate-200 bg-white px-4 py-3 md:hidden">
          <nav aria-label="Mobile navigation" className="flex flex-col gap-2">
            <a
              href="/#overview"
              onClick={(e) => handleHashLinkClick(e, 'overview')}
              className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Overview
            </a>
            <a
              href="/#api-contract"
              onClick={(e) => handleHashLinkClick(e, 'api-contract')}
              className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              SDK &amp; API
            </a>
            <Link
              href="/dev"
              onClick={() => setMobileOpen(false)}
              className={`rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-slate-50 ${
                currentRoute === 'dev' ? 'bg-slate-50 text-slate-900 font-semibold' : 'text-slate-700'
              }`}
            >
              Developer
            </Link>
            <Link
              href="/merchant"
              onClick={() => setMobileOpen(false)}
              className={`rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-slate-50 ${
                currentRoute === 'merchant'
                  ? 'bg-slate-50 text-slate-900 font-semibold'
                  : 'text-slate-700'
              }`}
            >
              Merchant
            </Link>
            <Link
              href="/admin"
              onClick={() => setMobileOpen(false)}
              className={`rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-slate-50 ${
                currentRoute === 'admin'
                  ? 'bg-slate-50 text-slate-900 font-semibold'
                  : 'text-slate-700'
              }`}
            >
              Admin
            </Link>
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                router.push('/pay/demo.local/ORD-9042');
              }}
              className="mt-1 w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer"
            >
              Demo Checkout
            </button>
          </nav>
        </div>
      )}
    </header>
  );
}
