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
  requireAdminAuth,
  sanitizeMerchantKey,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const body = await parseJsonBodySafe(req);
  const label = String(body?.label || '').trim();
  const userId = String(body?.userId || '').trim();
  const rawAllowedDomain = String(body?.allowedDomain || '').trim();

  if (!label || label.length < 2 || label.length > 80) {
    return NextResponse.json(
      { error: 'Key label must be 2-80 characters.' },
      { status: 400 }
    );
  }

  const owner = state.adminUsers.find((u) => u.id === userId);
  if (!owner) {
    return NextResponse.json(
      { error: 'Selected user does not exist.' },
      { status: 404 }
    );
  }
  if (owner.status !== 'active') {
    return NextResponse.json(
      { error: 'Cannot issue a key to a suspended user.' },
      { status: 400 }
    );
  }

  let allowedDomain: string | undefined;
  if (rawAllowedDomain) {
    const domCheck = normalizeWhitelistDomain(rawAllowedDomain);
    if (!domCheck.ok) {
      return NextResponse.json({ error: domCheck.error }, { status: 400 });
    }
    allowedDomain = domCheck.domain;
  }

  const generated = generateMerchantApiKey();
  const keyRecord: MerchantKeyRecord = {
    id: `key_${crypto.randomBytes(6).toString('hex')}`,
    label,
    userId: owner.id,
    userEmail: owner.email,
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
