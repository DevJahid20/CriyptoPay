import { NextRequest, NextResponse } from 'next/server';
import { sanitizeDomain } from '@/lib/bscVerifier';
import {
  buildDemoInvoice,
  fetchMerchantDomainInvoice,
  getClientIp,
  runWithGatewayAudit,
  stripCheckoutPrivateFields,
} from '@/lib/gatewayServer';

export async function POST(req: NextRequest) {
  return runWithGatewayAudit(req, '/api/merchant/invoice', async (body, state) => {
    const rate = state.readRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
    }

    const rawDomain = String(body?.merchantDomain || '').trim();
    const uniqueId = String(body?.uniqueId || '').trim();

    if (!uniqueId) {
      return NextResponse.json(
        { error: 'Unique Order ID is required.' },
        { status: 400 }
      );
    }

    const domainCheck = sanitizeDomain(rawDomain);
    if (!domainCheck.ok) {
      return NextResponse.json({ error: domainCheck.error }, { status: 400 });
    }

    const existingOrder = state.ledger.find(
      (r) => r.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase()
    );

    if (domainCheck.domain === 'demo.local') {
      const invoice = buildDemoInvoice(uniqueId, state.demoOrders);
      const { callback_url: _omitCb, ...publicInvoice } = invoice;
      return NextResponse.json({
        ...publicInvoice,
        already_verified: Boolean(existingOrder),
        existing_record: existingOrder
          ? stripCheckoutPrivateFields(existingOrder)
          : undefined,
      });
    }

    const fetched = await fetchMerchantDomainInvoice(domainCheck.domain, uniqueId);
    if (!fetched.ok) {
      return NextResponse.json({ error: fetched.error }, { status: fetched.status });
    }

    const { callback_url: _omitCb, ...publicFetchedInvoice } = fetched.invoice;
    return NextResponse.json({
      ...publicFetchedInvoice,
      already_verified: Boolean(existingOrder),
      existing_record: existingOrder
        ? stripCheckoutPrivateFields(existingOrder)
        : undefined,
    });
  });
}
