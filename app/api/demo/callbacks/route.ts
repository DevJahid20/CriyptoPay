import { NextResponse } from 'next/server';
import { ensureGatewayState, withApiErrorGuard } from '@/lib/gatewayServer';

export const dynamic = 'force-dynamic';

export async function GET() {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState();
    return NextResponse.json({ callbacks: state.demoCallbacks });
  });
}
