import { NextRequest, NextResponse } from 'next/server';
import {
  hashAdminPasscode,
  sanitizeAdminUser,
  type AdminUserRole,
  type AdminUserStatus,
} from '@/lib/adminStore';
import { isValidBscAddress, sanitizeDomain } from '@/lib/bscVerifier';
import {
  ensureGatewayState,
  parseJsonBodySafe,
  persistKeyUpsert,
  persistUserDelete,
  persistUserUpsert,
  requireAdminAuth,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const { id } = await context.params;
  const target = state.adminUsers.find((u) => u.id === id);
  if (!target) {
    return NextResponse.json({ error: 'User not found.' }, { status: 404 });
  }

  const body = await parseJsonBodySafe(req);
  const nextRole =
    body?.role !== undefined ? (String(body.role) as AdminUserRole) : target.role;
  const nextStatus =
    body?.status !== undefined ? (String(body.status) as AdminUserStatus) : target.status;
  const nextName =
    body?.name !== undefined ? String(body.name).trim() : target.name;

  if (!['super_admin', 'merchant', 'viewer'].includes(nextRole)) {
    return NextResponse.json({ error: 'Invalid user role.' }, { status: 400 });
  }
  if (!['active', 'suspended'].includes(nextStatus)) {
    return NextResponse.json({ error: 'Invalid user status.' }, { status: 400 });
  }
  if (!nextName || nextName.length < 2) {
    return NextResponse.json(
      { error: 'Name must be at least 2 characters.' },
      { status: 400 }
    );
  }

  if (body?.merchantName !== undefined) {
    const mn = String(body.merchantName).trim();
    if (mn && (mn.length < 2 || mn.length > 80)) {
      return NextResponse.json(
        { error: 'Merchant Name must be 2-80 characters.' },
        { status: 400 }
      );
    }
    target.merchantName = mn || undefined;
  }

  if (body?.receiverBscAddress !== undefined) {
    const addr = String(body.receiverBscAddress).trim();
    if (addr && !isValidBscAddress(addr)) {
      return NextResponse.json(
        { error: 'Receiver BSC address must be a valid 42-char 0x address.' },
        { status: 400 }
      );
    }
    target.receiverBscAddress = addr || undefined;
  }

  if (body?.defaultMerchantDomain !== undefined) {
    const rawDom = String(body.defaultMerchantDomain).trim();
    if (rawDom) {
      const domCheck = sanitizeDomain(rawDom);
      if (!domCheck.ok) {
        return NextResponse.json({ error: domCheck.error }, { status: 400 });
      }
      target.defaultMerchantDomain = domCheck.domain;
    } else {
      target.defaultMerchantDomain = undefined;
    }
  }

  if (body?.password !== undefined && String(body.password).length > 0) {
    const pw = String(body.password);
    if (pw.length < 8 || pw.length > 128) {
      return NextResponse.json(
        { error: 'Password must be 8-128 characters.' },
        { status: 400 }
      );
    }
    const hashed = hashAdminPasscode(pw);
    target.passwordSalt = hashed.salt;
    target.passwordHash = hashed.hash;
  }

  const otherActiveAdmins = state.adminUsers.filter(
    (u) => u.id !== target.id && u.role === 'super_admin' && u.status === 'active'
  );
  if (
    target.role === 'super_admin' &&
    target.status === 'active' &&
    (nextRole !== 'super_admin' || nextStatus !== 'active') &&
    otherActiveAdmins.length === 0
  ) {
    return NextResponse.json(
      { error: 'Cannot suspend or demote the last active super_admin account.' },
      { status: 400 }
    );
  }

  target.name = nextName;
  target.role = nextRole;
  target.status = nextStatus;
  await persistUserUpsert(state, target);
  return NextResponse.json({ user: sanitizeAdminUser(target) });
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const authCheck = requireAdminAuth(req, state);
    if (!authCheck.ok) return authCheck.response;

  const { id } = await context.params;
  const target = state.adminUsers.find((u) => u.id === id);
  if (!target) {
    return NextResponse.json({ error: 'User not found.' }, { status: 404 });
  }

  const otherActiveAdmins = state.adminUsers.filter(
    (u) => u.id !== target.id && u.role === 'super_admin' && u.status === 'active'
  );
  if (
    target.role === 'super_admin' &&
    target.status === 'active' &&
    otherActiveAdmins.length === 0
  ) {
    return NextResponse.json(
      { error: 'Cannot delete the last active super_admin account.' },
      { status: 400 }
    );
  }

  state.adminUsers = state.adminUsers.filter((u) => u.id !== target.id);
  await persistUserDelete(state, target.id);

  const revokedKeys: typeof state.merchantKeys = [];
  state.merchantKeys = state.merchantKeys.map((k) => {
    if (k.userId === target.id && k.status === 'active') {
      const updated = { ...k, status: 'revoked' as const };
      revokedKeys.push(updated);
      return updated;
    }
    return k;
  });
  for (const rk of revokedKeys) {
    await persistKeyUpsert(state, rk);
  }

  return NextResponse.json({ ok: true });
  });
}
