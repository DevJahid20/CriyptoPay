import { NextRequest, NextResponse } from 'next/server';
import { isHostWhitelisted, sanitizeAdminUser } from '@/lib/adminStore';
import {
  ensureGatewayState,
  requireMerchantPortalAuth,
  sanitizeMerchantKey,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireMerchantPortalAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const me = authCheck.user;
  const myDomain = me.defaultMerchantDomain?.toLowerCase() || '';
  const isSharedSandbox = myDomain === 'demo.local';

  const myKeys = state.merchantKeys
    .filter((k) => k.userId === me.id)
    .map(sanitizeMerchantKey);
  const mySessions = state.paymentSessions.filter(
    (s) =>
      s.createdByUserId === me.id ||
      (!isSharedSandbox && myDomain && s.merchantDomain.toLowerCase() === myDomain)
  );
  const mySessionIds = new Set(mySessions.map((s) => s.uniqueId.toLowerCase()));
  const myPayments = state.ledger.filter(
    (p) =>
      p.createdByUserId === me.id ||
      mySessionIds.has(p.uniqueId.toLowerCase()) ||
      (!isSharedSandbox && myDomain && p.merchantDomain.toLowerCase() === myDomain)
  );

  const settledVolume = myPayments.reduce((sum, item) => {
    const n = Number(item.amount);
    return Number.isFinite(n) ? sum + n : sum;
  }, 0);

  return NextResponse.json({
    me: sanitizeAdminUser(me),
    googleSignInEnabled: Boolean(state.firebaseProjectId),
    domainWhitelisted: myDomain
      ? isHostWhitelisted(myDomain, state.domainWhitelist)
      : false,
    stats: {
      activeKeys: myKeys.filter((k) => k.status === 'active').length,
      totalVerifiedOrders: myPayments.length,
      settledVolume: settledVolume.toFixed(2),
      activeSessions: mySessions.filter(
        (s) => new Date(s.expiresAt).getTime() > Date.now()
      ).length,
    },
    keys: myKeys,
    payments: myPayments,
    sessions: mySessions.slice(0, 50).map((s) => ({
      sid: s.sid,
      uniqueId: s.uniqueId,
      receiverAddress: s.receiverAddress,
      amount: s.amount,
      token: s.token,
      merchantName: s.merchantName,
      merchantDomain: s.merchantDomain,
      payUrl: `/pay/s/${encodeURIComponent(s.sessionToken)}`,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      verifiedInLedger: state.ledger.some(
        (r) => r.uniqueId.trim().toLowerCase() === s.uniqueId.trim().toLowerCase()
      ),
    })),
  });
  });
}
