import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isValidBscAddress, validateCallbackUrl } from '@/lib/bscVerifier';
import {
  DEMO_RECEIVER_ADDRESS,
  ensureGatewayState,
  persistDemoOrderRecord,
  persistSessionRecord,
  runWithGatewayAudit,
  withApiErrorGuard,
  type DemoOrderRecord,
  type PaymentSessionRecord,
} from '@/lib/gatewayServer';
import { createSignedSessionToken } from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function GET() {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState();
    const verifiedIds = new Set(
      state.ledger.map((r) => r.uniqueId.trim().toLowerCase())
    );
    const enriched = state.demoOrders.map((order) => ({
      ...order,
      verified: verifiedIds.has(order.uniqueId.trim().toLowerCase()),
      checkoutPath: order.sessionToken
        ? `/pay/s/${encodeURIComponent(order.sessionToken)}`
        : `/pay/demo.local/${encodeURIComponent(order.uniqueId)}`,
    }));
    return NextResponse.json({
      defaultReceiverAddress: DEMO_RECEIVER_ADDRESS,
      orders: enriched,
    });
  });
}

export async function POST(req: NextRequest) {
  return runWithGatewayAudit(req, '/api/demo/orders', async (body, state) => {
    const uniqueId = String(body?.uniqueId || '').trim();
    const amountRaw = String(body?.amount || '').trim();
    const token = String(body?.token || 'USDT (BEP-20)').trim();
    const merchantName = String(body?.merchantName || 'Demo Digital Store').trim();
    const receiverAddress = String(
      body?.receiverAddress || DEMO_RECEIVER_ADDRESS
    ).trim();
    const rawCallbackUrl = String(
      body?.callbackUrl ?? '/api/demo/callback-receiver'
    ).trim();
    const rawReturnUrl = String(body?.returnUrl || '').trim();

    if (!uniqueId || !/^[a-zA-Z0-9_-]{2,48}$/.test(uniqueId)) {
      return NextResponse.json(
        {
          error:
            'Unique Order ID must be 2-48 alphanumeric, dash, or underscore characters.',
        },
        { status: 400 }
      );
    }
    const amountNum = Number(amountRaw);
    if (!amountRaw || !Number.isFinite(amountNum) || amountNum <= 0) {
      return NextResponse.json(
        { error: 'Amount must be a positive number.' },
        { status: 400 }
      );
    }
    if (!isValidBscAddress(receiverAddress)) {
      return NextResponse.json(
        {
          error:
            'Receiver BSC address must be a valid 42-character 0x BEP-20 address.',
        },
        { status: 400 }
      );
    }

    const cbCheck = validateCallbackUrl(rawCallbackUrl);
    if (!cbCheck.ok) {
      return NextResponse.json({ error: cbCheck.error }, { status: 400 });
    }
    const retCheck = validateCallbackUrl(rawReturnUrl);
    if (!retCheck.ok) {
      return NextResponse.json({ error: retCheck.error }, { status: 400 });
    }

    const alreadyVerified = state.ledger.some(
      (r) => r.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase()
    );
    if (alreadyVerified) {
      return NextResponse.json(
        {
          error: `Order ID ${uniqueId} is already verified in the ledger. Use a new unique ID.`,
        },
        { status: 409 }
      );
    }

    const existingDemo = state.demoOrders.some(
      (o) => o.uniqueId.trim().toLowerCase() === uniqueId.toLowerCase()
    );
    if (existingDemo) {
      return NextResponse.json(
        {
          error: `Demo order ${uniqueId} already exists. Choose another Order ID.`,
        },
        { status: 409 }
      );
    }

    const sid = `ses_${crypto.randomBytes(8).toString('hex')}`;
    const { token: sessionToken, expiresAt } = createSignedSessionToken(
      { sid, uid: uniqueId },
      3600
    );

    const sessionRecord: PaymentSessionRecord = {
      sid,
      uniqueId,
      receiverAddress,
      amount: amountNum.toFixed(2),
      token: token || 'USDT (BEP-20)',
      merchantName: merchantName || 'Demo Digital Store',
      merchantDomain: 'demo.local',
      callbackUrl: cbCheck.url || undefined,
      returnUrl: retCheck.url || undefined,
      isDemo: true,
      sessionToken,
      createdAt: new Date().toISOString(),
      expiresAt,
    };
    state.paymentSessions = [sessionRecord, ...state.paymentSessions].slice(0, 500);
    await persistSessionRecord(state, sessionRecord);

    const newOrder: DemoOrderRecord = {
      uniqueId,
      receiverAddress,
      amount: amountNum.toFixed(2),
      token: token || 'USDT (BEP-20)',
      merchantName: merchantName || 'Demo Digital Store',
      callbackUrl: cbCheck.url || undefined,
      returnUrl: retCheck.url || undefined,
      sessionToken,
      createdAt: sessionRecord.createdAt,
    };

    state.demoOrders = [newOrder, ...state.demoOrders];
    await persistDemoOrderRecord(state, newOrder);

    return NextResponse.json(
      {
        order: {
          ...newOrder,
          verified: false,
          checkoutPath: `/pay/s/${encodeURIComponent(sessionToken)}`,
        },
      },
      { status: 201 }
    );
  });
}
