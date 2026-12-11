import { NextRequest, NextResponse } from 'next/server';
import { hashAdminPasscode, sanitizeAdminUser } from '@/lib/adminStore';
import { isValidBscAddress, sanitizeDomain } from '@/lib/bscVerifier';
import {
  getGatewayState,
  parseJsonBodySafe,
  requireMerchantPortalAuth,
  saveAdminUsers,
  savePaymentSessions,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function PATCH(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = getGatewayState();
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
  saveAdminUsers(state);

  let sessionsUpdated = false;
  state.paymentSessions = state.paymentSessions.map((s) => {
    if (s.createdByUserId === me.id) {
      sessionsUpdated = true;
      return { ...s, merchantName: nextMerchantName };
    }
    return s;
  });
  if (sessionsUpdated) {
    savePaymentSessions(state);
  }

  return NextResponse.json({ user: sanitizeAdminUser(me) });
  });
}
