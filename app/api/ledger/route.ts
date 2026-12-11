import { NextRequest, NextResponse } from 'next/server';
import { ensureGatewayState, getClientIp, withApiErrorGuard } from '@/lib/gatewayServer';
import { maskHexIdentifier } from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState();
    const rate = state.readRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
    }

    const search = String(req.nextUrl.searchParams.get('search') || '')
      .trim()
      .toLowerCase();
    const filtered = search
      ? state.ledger.filter(
          (r) =>
            r.uniqueId.toLowerCase().includes(search) ||
            r.txHash.toLowerCase().includes(search) ||
            r.merchantDomain.toLowerCase().includes(search) ||
            r.receiverAddress.toLowerCase().includes(search)
        )
      : state.ledger;

    const sanitizedRecords = filtered.map((r) => ({
      ...r,
      txHash: maskHexIdentifier(r.txHash, 10, 8),
      receiverAddress: maskHexIdentifier(r.receiverAddress, 8, 6),
      senderAddress: maskHexIdentifier(r.senderAddress, 8, 6),
      callbackTarget: undefined,
      createdByUserId: undefined,
    }));

    return NextResponse.json({
      records: sanitizedRecords,
      totalCount: state.ledger.length,
    });
  });
}
