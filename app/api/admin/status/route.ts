import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, getGatewayState } from '@/lib/gatewayServer';

export async function GET(req: NextRequest) {
  const state = getGatewayState();
  const rate = state.readRateLimiter.check(getClientIp(req));
  if (!rate.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }
  const envSecret = Boolean(process.env.JAHID_X_ADMIN_SECRET?.trim());
  return NextResponse.json({
    setupRequired: !envSecret && !state.adminAuthRecord,
    envConfigured: envSecret,
    googleSignInEnabled: Boolean(state.firebaseProjectId),
  });
}
