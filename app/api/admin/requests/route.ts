import { NextRequest, NextResponse } from 'next/server';
import {
  ensureGatewayState,
  persistClearRequestLogs,
  requireAdminAuth,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function DELETE(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

    state.requestLogs = [];
    await persistClearRequestLogs(state);
    return NextResponse.json({ ok: true });
  });
}
