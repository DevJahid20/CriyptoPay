import { NextRequest, NextResponse } from 'next/server';
import {
  getGatewayState,
  parseJsonBodySafe,
  requireMerchantPortalAuth,
  sanitizeMerchantKey,
  saveMerchantKeys,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withApiErrorGuard(async () => {
    const state = getGatewayState();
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
    saveMerchantKeys(state);
    return NextResponse.json({ key: sanitizeMerchantKey(key) });
  });
}
