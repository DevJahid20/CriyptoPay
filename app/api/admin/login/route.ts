import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sanitizeAdminUser, verifyAdminPasscode } from '@/lib/adminStore';
import {
  ensureGatewayState,
  getClientIp,
  OWNER_ADMIN_EMAIL,
  parseJsonBodySafe,
  persistUserUpsert,
  timingSafeCompareStrings,
  withApiErrorGuard,
} from '@/lib/gatewayServer';
import { createAdminSessionToken } from '@/lib/security';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const rate = state.adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many admin login attempts. Slow down.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
      );
    }

    const body = await parseJsonBodySafe(req);
    const passcode = String(body?.passcode || '');
    const requestedEmail = String(body?.email || '').trim().toLowerCase();
    if (!passcode) {
      return NextResponse.json({ error: 'Admin passcode is required.' }, { status: 400 });
    }

    const envSecret = process.env.JAHID_X_ADMIN_SECRET?.trim();
    let validPasscode = false;

    if (envSecret) {
      validPasscode = timingSafeCompareStrings(passcode, envSecret);
    } else if (state.adminAuthRecord) {
      validPasscode = verifyAdminPasscode(passcode, state.adminAuthRecord);
    } else {
      return NextResponse.json(
        {
          error:
            'Admin passcode has not been initialized yet. Complete first-run setup first.',
          setupRequired: true,
        },
        { status: 403 }
      );
    }

    if (!validPasscode) {
      return NextResponse.json({ error: 'Invalid admin email or passcode.' }, { status: 401 });
    }

    const targetEmail =
      requestedEmail || state.adminAuthRecord?.claimedBy || OWNER_ADMIN_EMAIL;
    const adminUser = state.adminUsers.find(
      (u) =>
        u.email.toLowerCase() === targetEmail &&
        u.status === 'active' &&
        u.role === 'super_admin'
    );

    if (!adminUser) {
      return NextResponse.json(
        { error: `Account "${targetEmail}" is not authorized as an active super_admin.` },
        { status: 403 }
      );
    }

    adminUser.lastActiveAt = new Date().toISOString();
    await persistUserUpsert(state, adminUser);

    const sid = `adm_${crypto.randomBytes(8).toString('hex')}`;
    const { token, expiresAt } = createAdminSessionToken({
      sid,
      uid: adminUser.id,
      email: adminUser.email,
      role: adminUser.role,
    });

    return NextResponse.json({
      ok: true,
      token,
      expiresAt,
      admin: sanitizeAdminUser(adminUser),
    });
  });
}
