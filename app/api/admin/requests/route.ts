import { NextRequest, NextResponse } from 'next/server';
import { getGatewayState, requireAdminAuth, saveRequestLogs } from '@/lib/gatewayServer';

export async function DELETE(req: NextRequest) {
  const state = getGatewayState();
  const authCheck = requireAdminAuth(req, state);
  if (!authCheck.ok) return authCheck.response;

  state.requestLogs = [];
  saveRequestLogs(state);
  return NextResponse.json({ ok: true });
}
