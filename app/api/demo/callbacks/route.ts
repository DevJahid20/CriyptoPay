import { NextResponse } from 'next/server';
import { getGatewayState, withApiErrorGuard } from '@/lib/gatewayServer';

export const dynamic = 'force-dynamic';

export async function GET() {
  return withApiErrorGuard(() => {
    const state = getGatewayState();
    return NextResponse.json({ callbacks: state.demoCallbacks });
  });
}
