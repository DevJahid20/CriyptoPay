import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sanitizeAdminUser, verifyAdminPasscode } from '@/lib/adminStore';
import {
  ensureGatewayState,
  getClientIp,
  parseJsonBodySafe,
  persistUserUpsert,
  withApiErrorGuard,
} from '@/lib/gatewayServer';
import { createMerchantPortalToken } from '@/lib/security';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const rate = state.adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many sign-in attempts. Wait before retrying.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
      );
    }

    const body = await parseJsonBodySafe(req);
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Registered email and password are required.' },
        { status: 400 }
      );
    }

    const user = state.adminUsers.find((u) => u.email.toLowerCase() === email);
    if (!user || user.status !== 'active') {
      return NextResponse.json(
        { error: 'Invalid credentials or account not registered by Admin.' },
        { status: 401 }
      );
    }

    if (!user.passwordHash || !user.passwordSalt) {
      return NextResponse.json(
        {
          error:
            'No portal password is set for this account yet. Ask Admin to set one or sign in with Google.',
        },
        { status: 401 }
      );
    }

    if (
      !verifyAdminPasscode(password, { salt: user.passwordSalt, hash: user.passwordHash })
    ) {
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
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
