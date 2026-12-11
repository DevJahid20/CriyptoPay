import { NextRequest, NextResponse } from 'next/server';
import type { CallbackWebhookPayload } from '@/lib/bscVerifier';
import {
  ensureGatewayState,
  parseJsonBodySafe,
  persistDemoCallbackRecord,
  withApiErrorGuard,
  type DemoCallbackLogEntry,
} from '@/lib/gatewayServer';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState();
    const payload = (await parseJsonBodySafe(req)) as unknown as CallbackWebhookPayload;
    if (!payload || !payload.unique_id || payload.status !== 'VERIFIED') {
      return NextResponse.json({ error: 'Invalid callback payload.' }, { status: 400 });
    }
    const entry: DemoCallbackLogEntry = {
      id: `cb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      receivedAt: new Date().toISOString(),
      target: '/api/demo/callback-receiver',
      httpCode: 200,
      signed: Boolean(req.headers.get('x-jahid-x-signature')),
      payload,
    };
    state.demoCallbacks = [entry, ...state.demoCallbacks].slice(0, 50);
    await persistDemoCallbackRecord(state, entry);
    return NextResponse.json({
      ok: true,
      receivedAt: entry.receivedAt,
      orderId: payload.unique_id,
    });
  });
}
