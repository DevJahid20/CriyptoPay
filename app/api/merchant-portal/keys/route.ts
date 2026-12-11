import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  generateMerchantApiKey,
  normalizeWhitelistDomain,
  type MerchantKeyRecord,
} from '@/lib/adminStore';
import {
  ensureGatewayState,
  parseJsonBodySafe,
  persistKeyUpsert,
  requireMerchantPortalAuth,
  sanitizeMerchantKey,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireMerchantPortalAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const me = authCheck.user;
  if (me.role === 'viewer') {
    return NextResponse.json(
      { error: 'Viewer accounts cannot issue Merchant API keys.' },
      { status: 403 }
    );
  }

  const body = await parseJsonBodySafe(req);
  const label = String(body?.label || '').trim();
  const rawDomain = String(body?.allowedDomain || me.defaultMerchantDomain || '').trim();
  if (!label || label.length < 2 || label.length > 80) {
    return NextResponse.json(
      { error: 'Key label must be 2-80 characters.' },
      { status: 400 }
    );
  }

  let allowedDomain: string | undefined;
  if (rawDomain) {
    const domCheck = normalizeWhitelistDomain(rawDomain);
    if (!domCheck.ok) {
      return NextResponse.json({ error: domCheck.error }, { status: 400 });
    }
    allowedDomain = domCheck.domain;
  }

  const generated = generateMerchantApiKey();
  const keyRecord: MerchantKeyRecord = {
    id: `key_${crypto.randomBytes(6).toString('hex')}`,
    label,
    userId: me.id,
    userEmail: me.email,
    keyPrefix: generated.keyPrefix,
    keyMasked: generated.keyMasked,
    keyHash: generated.keyHash,
    allowedDomain,
    status: 'active',
    usageCount: 0,
    createdAt: new Date().toISOString(),
  };

  state.merchantKeys = [keyRecord, ...state.merchantKeys];
  await persistKeyUpsert(state, keyRecord);

  return NextResponse.json(
    {
      key: sanitizeMerchantKey(keyRecord),
      plainKey: generated.plainKey,
    },
    { status: 201 }
  );
  });
}
