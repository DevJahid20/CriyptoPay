import { NextRequest, NextResponse } from 'next/server';
import {
  getGatewayState,
  requireAdminAuth,
  saveRequestLogs,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function DELETE(req: NextRequest) {
  return withApiErrorGuard(() => {
    const state = getGatewayState();
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

    state.requestLogs = [];
    saveRequestLogs(state);
    return NextResponse.json({ ok: true });
  });
}
