import { NextRequest, NextResponse } from 'next/server';
import { hashAdminPasscode, sanitizeAdminUser } from '@/lib/adminStore';
import { isValidBscAddress, sanitizeDomain } from '@/lib/bscVerifier';
import {
  ensureGatewayState,
  parseJsonBodySafe,
  persistSessionRecord,
  persistUserUpsert,
  requireMerchantPortalAuth,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function PATCH(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireMerchantPortalAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const me = authCheck.user;
  const body = await parseJsonBodySafe(req);
  const nextMerchantName =
    body?.merchantName !== undefined ? String(body.merchantName).trim() : me.merchantName;
  const nextName = body?.name !== undefined ? String(body.name).trim() : me.name;

  if (!nextName || nextName.length < 2 || nextName.length > 80) {
    return NextResponse.json(
      { error: 'Display name must be 2-80 characters.' },
      { status: 400 }
    );
  }
  if (!nextMerchantName || nextMerchantName.length < 2 || nextMerchantName.length > 80) {
    return NextResponse.json(
      { error: 'Merchant Name must be 2-80 characters.' },
      { status: 400 }
    );
  }

  if (body?.receiverBscAddress !== undefined) {
    const addr = String(body.receiverBscAddress).trim();
    if (addr && !isValidBscAddress(addr)) {
      return NextResponse.json(
        { error: 'Receiver BSC (BEP-20) wallet must be a valid 42-char 0x address.' },
        { status: 400 }
      );
    }
    me.receiverBscAddress = addr || undefined;
  }

  if (body?.defaultMerchantDomain !== undefined) {
    const rawDom = String(body.defaultMerchantDomain).trim();
    if (rawDom) {
      const domCheck = sanitizeDomain(rawDom);
      if (!domCheck.ok) {
        return NextResponse.json({ error: domCheck.error }, { status: 400 });
      }
      me.defaultMerchantDomain = domCheck.domain;
    } else {
      me.defaultMerchantDomain = undefined;
    }
  }

  if (body?.newPassword !== undefined && String(body.newPassword).length > 0) {
    const pw = String(body.newPassword);
    if (pw.length < 8 || pw.length > 128) {
      return NextResponse.json(
        { error: 'New password must be 8-128 characters.' },
        { status: 400 }
      );
    }
    const hashed = hashAdminPasscode(pw);
    me.passwordSalt = hashed.salt;
    me.passwordHash = hashed.hash;
  }

  me.name = nextName;
  me.merchantName = nextMerchantName;
  me.lastActiveAt = new Date().toISOString();
  await persistUserUpsert(state, me);

  const updatedSessions: typeof state.paymentSessions = [];
  state.paymentSessions = state.paymentSessions.map((s) => {
    if (s.createdByUserId === me.id) {
      const updated = { ...s, merchantName: nextMerchantName };
      updatedSessions.push(updated);
      return updated;
    }
    return s;
  });
  for (const sess of updatedSessions) {
    await persistSessionRecord(state, sess);
  }

  return NextResponse.json({ user: sanitizeAdminUser(me) });
  });
}
