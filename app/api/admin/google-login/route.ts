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
import { createAdminSessionToken } from '@/lib/security';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const rate = state.adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many admin sign-in attempts.' },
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

    const matchedAdmin = state.adminUsers.find(
      (u) => u.email.toLowerCase() === verified.email.toLowerCase()
    );

    if (
      !matchedAdmin ||
      matchedAdmin.status !== 'active' ||
      matchedAdmin.role !== 'super_admin'
    ) {
      return NextResponse.json(
        {
          error: `Account ${verified.email} is not authorized as an active super_admin.`,
        },
        { status: 403 }
      );
    }

    matchedAdmin.lastActiveAt = new Date().toISOString();
    await persistUserUpsert(state, matchedAdmin);

    const sid = `adm_${crypto.randomBytes(8).toString('hex')}`;
    const { token, expiresAt } = createAdminSessionToken({
      sid,
      uid: matchedAdmin.id,
      email: matchedAdmin.email,
      role: matchedAdmin.role,
    });

    return NextResponse.json({
      ok: true,
      token,
      expiresAt,
      admin: sanitizeAdminUser(matchedAdmin),
    });
  });
}
