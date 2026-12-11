import { NextResponse } from 'next/server';
import { getGatewayState } from '@/lib/gatewayServer';

export async function GET() {
  const state = getGatewayState();
  return NextResponse.json({ callbacks: state.demoCallbacks });
}
