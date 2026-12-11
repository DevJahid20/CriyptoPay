import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, getGatewayState, withApiErrorGuard } from '@/lib/gatewayServer';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withApiErrorGuard(() => {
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
  });
}
