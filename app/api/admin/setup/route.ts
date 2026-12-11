import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { hashAdminPasscode, sanitizeAdminUser } from '@/lib/adminStore';
import {
  ensureGatewayState,
  getClientIp,
  OWNER_ADMIN_EMAIL,
  parseJsonBodySafe,
  persistAdminAuthRecord,
  persistUserUpsert,
  withApiErrorGuard,
} from '@/lib/gatewayServer';
import { createAdminSessionToken } from '@/lib/security';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const rate = state.adminAuthRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many setup attempts. Wait before retrying.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
      );
    }

    const envSecret = process.env.JAHID_X_ADMIN_SECRET?.trim();
    if (envSecret || state.adminAuthRecord) {
      return NextResponse.json(
        {
          error:
            'Admin passcode is already configured. Sign in with your Admin Email, Passcode, or Google.',
        },
        { status: 409 }
      );
    }

    const body = await parseJsonBodySafe(req);
    const passcode = String(body?.passcode || '');
    const requestedEmail = String(body?.email || OWNER_ADMIN_EMAIL).trim().toLowerCase();

    if (passcode.length < 8 || passcode.length > 128) {
      return NextResponse.json(
        { error: 'Admin passcode must be between 8 and 128 characters.' },
        { status: 400 }
      );
    }

    const owner = state.adminUsers.find(
      (u) =>
        u.email.toLowerCase() === requestedEmail &&
        u.role === 'super_admin' &&
        u.status === 'active'
    );
    if (!owner) {
      return NextResponse.json(
        { error: `Email "${requestedEmail}" is not an active super_admin account.` },
        { status: 403 }
      );
    }

    const { salt, hash } = hashAdminPasscode(passcode);
    state.adminAuthRecord = {
      salt,
      hash,
      claimedAt: new Date().toISOString(),
      claimedBy: owner.email,
    };
    await persistAdminAuthRecord(state);

    owner.lastActiveAt = new Date().toISOString();
    await persistUserUpsert(state, owner);

    const sid = `adm_${crypto.randomBytes(8).toString('hex')}`;
    const { token, expiresAt } = createAdminSessionToken({
      sid,
      uid: owner.id,
      email: owner.email,
      role: owner.role,
    });

    return NextResponse.json(
      {
        ok: true,
        token,
        expiresAt,
        admin: sanitizeAdminUser(owner),
      },
      { status: 201 }
    );
  });
}
