import { NextRequest, NextResponse } from 'next/server';
import {
  buildDemoInvoice,
  ensureGatewayState,
  parseJsonBodySafe,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState();
    const body = await parseJsonBodySafe(req);
    const uniqueId = String(body?.unique_id || body?.uniqueId || '').trim();
    if (!uniqueId) {
      return NextResponse.json({ error: 'unique_id is required' }, { status: 400 });
    }
    return NextResponse.json(buildDemoInvoice(uniqueId, state.demoOrders));
  });
}
