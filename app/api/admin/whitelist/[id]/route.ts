import { NextRequest, NextResponse } from 'next/server';
import {
  getGatewayState,
  parseJsonBodySafe,
  requireAdminAuth,
  saveDomainWhitelist,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withApiErrorGuard(async () => {
    const state = getGatewayState();
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const { id } = await context.params;
  const target = state.domainWhitelist.find((d) => d.id === id);
  if (!target) {
    return NextResponse.json(
      { error: 'Whitelist domain entry not found.' },
      { status: 404 }
    );
  }

  const body = await parseJsonBodySafe(req);
  if (body?.status !== undefined) {
    const st = String(body.status);
    if (st !== 'active' && st !== 'disabled') {
      return NextResponse.json(
        { error: 'Status must be active or disabled.' },
        { status: 400 }
      );
    }
    target.status = st;
  }
  if (typeof body?.allowSubdomains === 'boolean') {
    target.allowSubdomains = body.allowSubdomains;
  }
  if (body?.notes !== undefined) {
    target.notes = String(body.notes).trim().slice(0, 140) || undefined;
  }

  saveDomainWhitelist(state);
  return NextResponse.json({ entry: target });
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withApiErrorGuard(async () => {
    const state = getGatewayState();
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const { id } = await context.params;
  const exists = state.domainWhitelist.some((d) => d.id === id);
  if (!exists) {
    return NextResponse.json(
      { error: 'Whitelist domain entry not found.' },
      { status: 404 }
    );
  }
  state.domainWhitelist = state.domainWhitelist.filter((d) => d.id !== id);
  saveDomainWhitelist(state);
  return NextResponse.json({ ok: true });
  });
}
