import { NextRequest, NextResponse } from 'next/server';
import { sanitizeAdminUser } from '@/lib/adminStore';
import {
  ensureGatewayState,
  getFirestoreSyncStatus,
  requireAdminAuth,
  sanitizeMerchantKey,
  withApiErrorGuard,
} from '@/lib/gatewayServer';
import { maskHexIdentifier } from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

    const settledVolume = state.ledger.reduce((sum, item) => {
      const n = Number(item.amount);
      return Number.isFinite(n) ? sum + n : sum;
    }, 0);

    return NextResponse.json({
      me: sanitizeAdminUser(authCheck.user),
      firestoreStatus: getFirestoreSyncStatus(),
      settings: state.adminSettings,
      stats: {
        totalUsers: state.adminUsers.length,
        activeUsers: state.adminUsers.filter((u) => u.status === 'active').length,
        activeKeys: state.merchantKeys.filter((k) => k.status === 'active').length,
        revokedKeys: state.merchantKeys.filter((k) => k.status === 'revoked').length,
        activeDomains: state.domainWhitelist.filter((d) => d.status === 'active').length,
        totalVerifiedOrders: state.ledger.length,
        deliveredCallbacks: state.ledger.filter((r) => r.callbackStatus === 'delivered').length,
        settledVolume: settledVolume.toFixed(2),
        totalRequests: state.requestLogs.length,
        blockedRequests: state.requestLogs.filter((r) => r.outcome === 'blocked').length,
        activeSessions: state.paymentSessions.filter(
          (s) => new Date(s.expiresAt).getTime() > Date.now()
        ).length,
      },
      users: state.adminUsers.map(sanitizeAdminUser),
      keys: state.merchantKeys.map(sanitizeMerchantKey),
      whitelist: state.domainWhitelist,
      payments: state.ledger,
      sessions: state.paymentSessions.slice(0, 100).map(({ sessionToken, ...rest }) => ({
        ...rest,
        sessionTokenMasked: maskHexIdentifier(sessionToken, 12, 8),
        verifiedInLedger: state.ledger.some(
          (r) => r.uniqueId.trim().toLowerCase() === rest.uniqueId.trim().toLowerCase()
        ),
      })),
      requestLogs: state.requestLogs.slice(0, 200),
      callbackLogs: state.demoCallbacks.slice(0, 50),
    });
  });
}
