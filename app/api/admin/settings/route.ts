import { NextRequest, NextResponse } from 'next/server';
import {
  getGatewayState,
  parseJsonBodySafe,
  requireAdminAuth,
  saveAdminSettings,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function PATCH(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = getGatewayState();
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
    saveAdminSettings(state);

    return NextResponse.json({ settings: state.adminSettings });
  });
}
