import { NextRequest, NextResponse } from 'next/server';
import type { MerchantInvoice } from '@/lib/bscVerifier';
import {
  ensureGatewayState,
  getClientIp,
  runWithGatewayAudit,
  stripCheckoutPrivateFields,
} from '@/lib/gatewayServer';
import { verifySignedSessionToken } from '@/lib/security';

export async function POST(req: NextRequest) {
  return runWithGatewayAudit(req, '/api/payments/session', async (body, initialState) => {
    const rate = initialState.readRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
    }

    const sessionToken = String(body?.sessionToken || '').trim();
    const verified = verifySignedSessionToken(sessionToken);
    if (!verified.ok) {
      return NextResponse.json({ error: verified.error }, { status: 401 });
    }

    let state = initialState;
    let session = state.paymentSessions.find((s) => s.sid === verified.claims.sid);
    if (!session) {
      state = await ensureGatewayState({ force: true });
      session = state.paymentSessions.find((s) => s.sid === verified.claims.sid);
    }
    if (!session) {
      return NextResponse.json(
        {
          error:
            'Payment session not found or expired. Create a new checkout link.',
        },
        { status: 404 }
      );
    }

    const existingOrder = state.ledger.find(
      (r) => r.uniqueId.trim().toLowerCase() === session.uniqueId.trim().toLowerCase()
    );

    const invoice: MerchantInvoice = {
      unique_id: session.uniqueId,
      receiver_bsc_address: session.receiverAddress,
      amount: session.amount,
      token: session.token,
      merchant_name: session.merchantName,
      merchant_domain: session.merchantDomain,
      return_url: session.returnUrl,
      session_token: sessionToken,
      expires_at: session.expiresAt,
      is_demo: session.isDemo,
      already_verified: Boolean(existingOrder),
      existing_record: existingOrder
        ? stripCheckoutPrivateFields(existingOrder)
        : undefined,
    };

    return NextResponse.json(invoice);
  });
}
