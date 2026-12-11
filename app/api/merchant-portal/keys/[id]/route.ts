import { NextRequest, NextResponse } from 'next/server';
import {
  ensureGatewayState,
  parseJsonBodySafe,
  persistKeyUpsert,
  requireMerchantPortalAuth,
  sanitizeMerchantKey,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireMerchantPortalAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

    const { id } = await context.params;
    const key = state.merchantKeys.find(
      (k) => k.id === id && k.userId === authCheck.user.id
    );
    if (!key) {
      return NextResponse.json(
        { error: 'Merchant key not found for your account.' },
        { status: 404 }
      );
    }
    const body = await parseJsonBodySafe(req);
    const nextStatus = String(body?.status || 'revoked');
    if (nextStatus !== 'revoked') {
      return NextResponse.json(
        { error: 'Merchants can revoke keys; contact Admin to restore.' },
        { status: 400 }
      );
    }
    key.status = 'revoked';
    await persistKeyUpsert(state, key);
    return NextResponse.json({ key: sanitizeMerchantKey(key) });
  });
}
