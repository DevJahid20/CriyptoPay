import { NextRequest, NextResponse } from 'next/server';
import {
  ensureGatewayState,
  parseJsonBodySafe,
  persistAdminSettings,
  requireAdminAuth,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function PATCH(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

    const body = await parseJsonBodySafe(req);
    if (typeof body?.enforceRedirectWhitelist === 'boolean') {
      state.adminSettings.enforceRedirectWhitelist = body.enforceRedirectWhitelist;
    }
    if (typeof body?.requireMerchantKey === 'boolean') {
      state.adminSettings.requireMerchantKey = body.requireMerchantKey;
    }
    state.adminSettings.updatedAt = new Date().toISOString();
    await persistAdminSettings(state);

    return NextResponse.json({ settings: state.adminSettings });
  });
}
