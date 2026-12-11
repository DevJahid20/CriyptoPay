import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { normalizeWhitelistDomain, type RedirectWhitelistEntry } from '@/lib/adminStore';
import {
  ensureGatewayState,
  parseJsonBodySafe,
  persistWhitelistUpsert,
  requireAdminAuth,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const body = await parseJsonBodySafe(req);
  const rawDomain = String(body?.domain || '').trim();
  const notes = String(body?.notes || '').trim().slice(0, 140);
  const parsed = normalizeWhitelistDomain(rawDomain);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const allowSubdomains =
    typeof body?.allowSubdomains === 'boolean'
      ? body.allowSubdomains || parsed.allowSubdomains
      : parsed.allowSubdomains;

  if (
    state.domainWhitelist.some(
      (d) => d.domain.toLowerCase() === parsed.domain.toLowerCase()
    )
  ) {
    return NextResponse.json(
      { error: `Domain ${parsed.domain} is already in the redirect whitelist.` },
      { status: 409 }
    );
  }

  const entry: RedirectWhitelistEntry = {
    id: `wl_${crypto.randomBytes(6).toString('hex')}`,
    domain: parsed.domain,
    allowSubdomains,
    status: 'active',
    notes: notes || undefined,
    addedBy: authCheck.user.email,
    createdAt: new Date().toISOString(),
  };
  state.domainWhitelist = [entry, ...state.domainWhitelist];
  await persistWhitelistUpsert(state, entry);
  return NextResponse.json({ entry }, { status: 201 });
  });
}
