import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  hashAdminPasscode,
  sanitizeAdminUser,
  type AdminUserRecord,
  type AdminUserRole,
  type AdminUserStatus,
} from '@/lib/adminStore';
import { isValidBscAddress, sanitizeDomain } from '@/lib/bscVerifier';
import {
  ensureGatewayState,
  parseJsonBodySafe,
  persistUserUpsert,
  requireAdminAuth,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function POST(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

    const body = await parseJsonBodySafe(req);
  const name = String(body?.name || '').trim();
  const email = String(body?.email || '').trim().toLowerCase();
  const role = String(body?.role || 'merchant') as AdminUserRole;
  const status = String(body?.status || 'active') as AdminUserStatus;
  const merchantName = String(body?.merchantName || '').trim();
  const receiverBscAddress = String(body?.receiverBscAddress || '').trim();
  const rawDefaultDomain = String(body?.defaultMerchantDomain || '').trim();
  const rawPassword = String(body?.password || '');

  if (!name || name.length < 2 || name.length > 80) {
    return NextResponse.json({ error: 'Name must be 2-80 characters.' }, { status: 400 });
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }
  if (!['super_admin', 'merchant', 'viewer'].includes(role)) {
    return NextResponse.json({ error: 'Invalid user role.' }, { status: 400 });
  }
  if (!['active', 'suspended'].includes(status)) {
    return NextResponse.json({ error: 'Invalid user status.' }, { status: 400 });
  }
  if (merchantName && (merchantName.length < 2 || merchantName.length > 80)) {
    return NextResponse.json(
      { error: 'Merchant Name must be 2-80 characters.' },
      { status: 400 }
    );
  }
  if (receiverBscAddress && !isValidBscAddress(receiverBscAddress)) {
    return NextResponse.json(
      { error: 'Receiver BSC address must be a valid 42-char 0x address.' },
      { status: 400 }
    );
  }

  let cleanDomain: string | undefined;
  if (rawDefaultDomain) {
    const domCheck = sanitizeDomain(rawDefaultDomain);
    if (!domCheck.ok) {
      return NextResponse.json({ error: domCheck.error }, { status: 400 });
    }
    cleanDomain = domCheck.domain;
  }

  let pwFields: { passwordSalt?: string; passwordHash?: string } = {};
  if (rawPassword) {
    if (rawPassword.length < 8 || rawPassword.length > 128) {
      return NextResponse.json(
        { error: 'Portal password must be 8-128 characters.' },
        { status: 400 }
      );
    }
    const hashed = hashAdminPasscode(rawPassword);
    pwFields = { passwordSalt: hashed.salt, passwordHash: hashed.hash };
  }

  if (state.adminUsers.some((u) => u.email.toLowerCase() === email)) {
    return NextResponse.json({ error: `User ${email} already exists.` }, { status: 409 });
  }

  const newUser: AdminUserRecord = {
    id: `usr_${crypto.randomBytes(6).toString('hex')}`,
    name,
    email,
    role,
    status,
    merchantName: merchantName || name,
    receiverBscAddress: receiverBscAddress || undefined,
    defaultMerchantDomain: cleanDomain,
    ...pwFields,
    createdAt: new Date().toISOString(),
  };
  state.adminUsers = [newUser, ...state.adminUsers];
  await persistUserUpsert(state, newUser);
  return NextResponse.json({ user: sanitizeAdminUser(newUser) }, { status: 201 });
  });
}
