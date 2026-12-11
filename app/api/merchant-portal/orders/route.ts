import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isHostWhitelisted } from '@/lib/adminStore';
import { isValidBscAddress, sanitizeDomain, validateCallbackUrl } from '@/lib/bscVerifier';
import {
  DEMO_RECEIVER_ADDRESS,
  ensureGatewayState,
  parseJsonBodySafe,
  persistSessionRecord,
  requireMerchantPortalAuth,
  withApiErrorGuard,
  type PaymentSessionRecord,
} from '@/lib/gatewayServer';
import { createSignedSessionToken } from '@/lib/security';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireMerchantPortalAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const me = authCheck.user;
  const body = await parseJsonBodySafe(req);
  const uniqueId = String(body?.uniqueId || '').trim();
  const amountRaw = String(body?.amount || '').trim();
  const token = String(body?.token || 'USDT (BEP-20)').trim();
  const receiverAddress = String(
    body?.receiverAddress || me.receiverBscAddress || DEMO_RECEIVER_ADDRESS
  ).trim();
  const rawDomain = String(
    body?.merchantDomain || me.defaultMerchantDomain || 'demo.local'
  ).trim();
  const rawCb = String(body?.callbackUrl || '').trim();
  const rawRet = String(body?.returnUrl || '').trim();

  if (!uniqueId || !/^[a-zA-Z0-9_-]{2,64}$/.test(uniqueId)) {
    return NextResponse.json(
      { error: 'Order ID must be 2-64 alphanumeric/dash characters.' },
      { status: 400 }
    );
  }
  const amountNum = Number(amountRaw);
  if (!amountRaw || !Number.isFinite(amountNum) || amountNum <= 0) {
    return NextResponse.json(
      { error: 'Enter a valid positive amount.' },
      { status: 400 }
    );
  }
  if (!isValidBscAddress(receiverAddress)) {
    return NextResponse.json(
      { error: 'Enter a valid 42-char 0x BSC receiver address.' },
      { status: 400 }
    );
  }
  const domCheck = sanitizeDomain(rawDomain);
  if (!domCheck.ok) {
    return NextResponse.json({ error: domCheck.error }, { status: 400 });
  }
  const cbCheck = validateCallbackUrl(rawCb);
  if (!cbCheck.ok) {
    return NextResponse.json({ error: cbCheck.error }, { status: 400 });
  }
  const retCheck = validateCallbackUrl(rawRet);
  if (!retCheck.ok) {
    return NextResponse.json({ error: retCheck.error }, { status: 400 });
  }

  if (
    state.adminSettings.enforceRedirectWhitelist &&
    !isHostWhitelisted(domCheck.domain, state.domainWhitelist)
  ) {
    return NextResponse.json(
      {
        error: `Domain "${domCheck.domain}" must be approved in Admin Domain Whitelist first.`,
      },
      { status: 403 }
    );
  }
  if (
    state.ledger.some(
      (r) => r.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase()
    )
  ) {
    return NextResponse.json(
      { error: `Order ${uniqueId} is already verified in the ledger.` },
      { status: 409 }
    );
  }

  const sid = `ses_${crypto.randomBytes(8).toString('hex')}`;
  const { token: sessionToken, expiresAt } = createSignedSessionToken(
    { sid, uid: uniqueId },
    3600
  );
  const merchantName = me.merchantName || me.name || domCheck.domain;

  const sessionRecord: PaymentSessionRecord = {
    sid,
    uniqueId,
    receiverAddress,
    amount: amountNum.toFixed(2),
    token: token || 'USDT (BEP-20)',
    merchantName,
    merchantDomain: domCheck.domain,
    callbackUrl: cbCheck.url || undefined,
    returnUrl: retCheck.url || undefined,
    createdByUserId: me.id,
    isDemo: domCheck.domain === 'demo.local',
    sessionToken,
    createdAt: new Date().toISOString(),
    expiresAt,
  };

  state.paymentSessions = [
    sessionRecord,
    ...state.paymentSessions.filter((s) => s.uniqueId !== uniqueId),
  ].slice(0, 500);
  await persistSessionRecord(state, sessionRecord);

  return NextResponse.json(
    {
      ok: true,
      pay_url: `/pay/s/${encodeURIComponent(sessionToken)}`,
      expires_at: expiresAt,
      merchantName,
    },
    { status: 201 }
  );
  });
}
