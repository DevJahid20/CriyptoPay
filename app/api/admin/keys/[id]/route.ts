import { NextRequest, NextResponse } from 'next/server';
import {
  ensureGatewayState,
  parseJsonBodySafe,
  persistKeyDelete,
  persistKeyUpsert,
  requireAdminAuth,
  sanitizeMerchantKey,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const { id } = await context.params;
  const target = state.merchantKeys.find((k) => k.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Merchant key not found.' }, { status: 404 });
  }

  const body = await parseJsonBodySafe(req);
  if (body?.status !== undefined) {
    const st = String(body.status);
    if (st !== 'active' && st !== 'revoked') {
      return NextResponse.json(
        { error: 'Key status must be active or revoked.' },
        { status: 400 }
      );
    }
    target.status = st;
  }
  if (body?.label !== undefined) {
    const lbl = String(body.label).trim();
    if (!lbl || lbl.length < 2) {
      return NextResponse.json(
        { error: 'Key label must be at least 2 characters.' },
        { status: 400 }
      );
    }
    target.label = lbl;
  }

  await persistKeyUpsert(state, target);
  return NextResponse.json({ key: sanitizeMerchantKey(target) });
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const { id } = await context.params;
  const exists = state.merchantKeys.some((k) => k.id === id);
  if (!exists) {
    return NextResponse.json({ error: 'Merchant key not found.' }, { status: 404 });
  }
  state.merchantKeys = state.merchantKeys.filter((k) => k.id !== id);
  await persistKeyDelete(state, id);
  return NextResponse.json({ ok: true });
  });
}
