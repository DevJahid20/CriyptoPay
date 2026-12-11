import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sanitizeAdminUser } from '@/lib/adminStore';
import {
  ensureGatewayState,
  getClientIp,
  parseJsonBodySafe,
  persistUserUpsert,
  verifyFirebaseGoogleIdToken,
  withApiErrorGuard,
} from '@/lib/gatewayServer';
import { createMerchantPortalToken } from '@/lib/security';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const rate = state.adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many sign-in attempts.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
      );
    }

    const body = await parseJsonBodySafe(req);
    const idToken = String(body?.idToken || '').trim();
    if (!idToken) {
      return NextResponse.json(
        { error: 'Firebase Google ID token is required.' },
        { status: 400 }
      );
    }

    const verified = await verifyFirebaseGoogleIdToken(idToken, state);
    if (!verified.ok) {
      return NextResponse.json({ error: verified.error }, { status: 401 });
    }

    const user = state.adminUsers.find(
      (u) => u.email.toLowerCase() === verified.email.toLowerCase()
    );
    if (!user || user.status !== 'active') {
      return NextResponse.json(
        {
          error: `Account ${verified.email} must be registered and active in Admin Console first.`,
        },
        { status: 403 }
      );
    }

    user.lastActiveAt = new Date().toISOString();
    await persistUserUpsert(state, user);

    const sid = `mrc_${crypto.randomBytes(8).toString('hex')}`;
    const { token, expiresAt } = createMerchantPortalToken({
      sid,
      uid: user.id,
      email: user.email,
      role: user.role,
    });

    return NextResponse.json({
      ok: true,
      token,
      expiresAt,
      user: sanitizeAdminUser(user),
    });
  });
}
