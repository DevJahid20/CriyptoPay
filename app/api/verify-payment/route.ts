import { NextRequest, NextResponse } from 'next/server';
import { isHostWhitelisted } from '@/lib/adminStore';
import {
  buildCallbackPayload,
  checkDuplicateOrderOrTx,
  isValidTxHash,
  sanitizeDomain,
  validateCallbackUrl,
  verifyBscTransactionMatch,
  type CallbackWebhookPayload,
  type VerifiedPaymentRecord,
} from '@/lib/bscVerifier';
import {
  buildDemoInvoice,
  ensureGatewayState,
  fetchBscTransactionViaJahidX,
  fetchMerchantDomainInvoice,
  getClientIp,
  persistDemoCallbackRecord,
  persistLedgerRecord,
  runWithGatewayAudit,
  stripCheckoutPrivateFields,
  type DemoCallbackLogEntry,
} from '@/lib/gatewayServer';
import { signWebhookPayload, verifySignedSessionToken } from '@/lib/security';

export async function POST(req: NextRequest) {
  return runWithGatewayAudit(req, '/api/verify-payment', async (body, initialState) => {
    let state = initialState;
    const rate = state.verifyRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error:
            'Too many verification attempts. Please wait a few seconds before retrying.',
        },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
      );
    }

    const sessionToken = String(body?.sessionToken || '').trim();
    const txHash = String(body?.txHash || '').trim();

    if (!isValidTxHash(txHash)) {
      return NextResponse.json(
        { error: 'Enter a valid 66-character BSC transaction hash starting with 0x.' },
        { status: 400 }
      );
    }

    // Resolve authoritative server-side invoice (NEVER trust browser-supplied amount/receiver!)
    let authDomain = '';
    let authUniqueId = '';
    let authReceiver = '';
    let authAmount = '';
    let authToken = 'USDT (BEP-20)';
    let authCallbackUrl = '';
    let authReturnUrl = '';
    let authCreatedByUserId: string | undefined;
    let allowDemoSandboxHash = false;

    if (sessionToken) {
      const verified = verifySignedSessionToken(sessionToken);
      if (!verified.ok) {
        return NextResponse.json({ error: verified.error }, { status: 401 });
      }
      let session = state.paymentSessions.find((s) => s.sid === verified.claims.sid);
      if (!session) {
        state = await ensureGatewayState({ force: true });
        session = state.paymentSessions.find((s) => s.sid === verified.claims.sid);
      }
      if (!session) {
        return NextResponse.json(
          { error: 'Payment session expired or missing.' },
          { status: 404 }
        );
      }
      authDomain = session.merchantDomain;
      authUniqueId = session.uniqueId;
      authReceiver = session.receiverAddress;
      authAmount = session.amount;
      authToken = session.token;
      authCallbackUrl = session.callbackUrl || '';
      authReturnUrl = session.returnUrl || '';
      authCreatedByUserId = session.createdByUserId;
      allowDemoSandboxHash = session.isDemo;
    } else {
      const rawDomain = String(body?.merchantDomain || '').trim();
      const uniqueId = String(body?.uniqueId || '').trim();
      if (!uniqueId) {
        return NextResponse.json(
          { error: 'Unique Order ID or signed session token is required.' },
          { status: 400 }
        );
      }
      const domainCheck = sanitizeDomain(rawDomain);
      if (!domainCheck.ok) {
        return NextResponse.json({ error: domainCheck.error }, { status: 400 });
      }
      authDomain = domainCheck.domain;
      authUniqueId = uniqueId;

      if (authDomain === 'demo.local') {
        const inv = buildDemoInvoice(uniqueId, state.demoOrders);
        authReceiver = inv.receiver_bsc_address;
        authAmount = inv.amount;
        authToken = inv.token;
        authCallbackUrl = inv.callback_url || '';
        authReturnUrl = inv.return_url || '';
        allowDemoSandboxHash = true;
      } else {
        const fetched = await fetchMerchantDomainInvoice(authDomain, uniqueId);
        if (!fetched.ok) {
          return NextResponse.json({ error: fetched.error }, { status: fetched.status });
        }
        authReceiver = fetched.invoice.receiver_bsc_address;
        authAmount = fetched.invoice.amount;
        authToken = fetched.invoice.token;
        authCallbackUrl = fetched.invoice.callback_url || '';
        authReturnUrl = fetched.invoice.return_url || '';
        allowDemoSandboxHash = false;
      }
    }

    // 1. Server-side Anti-Replay Check
    const dupCheck = checkDuplicateOrderOrTx(state.ledger, authUniqueId, txHash);
    if (dupCheck.isDuplicate) {
      return NextResponse.json(
        {
          error: dupCheck.message,
          conflictType: dupCheck.conflictType,
          existingRecord: dupCheck.existingRecord
            ? stripCheckoutPrivateFields(dupCheck.existingRecord)
            : undefined,
        },
        { status: 409 }
      );
    }

    // 2. Verify on BNB Smart Chain via JAHID-X API v2
    let matchedAmount = authAmount;
    let matchedToken = authToken;
    let senderAddress = '';
    let blockNumber = '';
    const verificationEngine = 'JAHID-X API v2';

    const isDemoSandboxHash =
      allowDemoSandboxHash &&
      (txHash.toLowerCase().startsWith('0xde00') ||
        txHash.toLowerCase().startsWith('0xdead'));

    if (isDemoSandboxHash) {
      if (txHash.toLowerCase().startsWith('0xdead')) {
        return NextResponse.json(
          {
            error:
              'JAHID-X API v2 verification failed: receiver address or amount mismatch on BNB Smart Chain.',
          },
          { status: 422 }
        );
      }
      senderAddress = '0x8b4c92d10a3f4e5c6b7a8d9e0f1a2b3c4d5e6f70';
      blockNumber = '45012980';
    } else {
      try {
        const netResult = await fetchBscTransactionViaJahidX(txHash);
        if (!netResult.receipt) {
          return NextResponse.json(
            {
              error:
                'Transaction hash not found yet on BNB Smart Chain (or pending confirmation) via JAHID-X API v2.',
            },
            { status: 404 }
          );
        }

        const match = verifyBscTransactionMatch({
          expectedReceiver: authReceiver,
          expectedAmount: authAmount,
          expectedToken: authToken,
          txStatus: String(netResult.receipt.status || '0x0'),
          logs: netResult.receipt.logs || [],
          nativeTo: netResult.tx?.to || null,
          nativeValueWei: netResult.tx?.value || null,
        });

        if (!match.verified) {
          return NextResponse.json(
            {
              error:
                match.reason || 'Transaction did not match locked invoice requirements.',
            },
            { status: 422 }
          );
        }

        matchedAmount = match.matchedAmount || authAmount;
        matchedToken = match.matchedToken || authToken;
        senderAddress = match.senderAddress || 'Verified BSC Sender';
        blockNumber = netResult.receipt.blockNumber
          ? parseInt(netResult.receipt.blockNumber, 16).toString()
          : 'Confirmed';
      } catch (err) {
        return NextResponse.json(
          {
            error:
              err instanceof Error
                ? err.message
                : 'Failed to communicate with JAHID-X API v2.',
          },
          { status: 502 }
        );
      }
    }

    const cbValidation = validateCallbackUrl(authCallbackUrl);
    const retValidation = validateCallbackUrl(authReturnUrl);

    const allowedReturnUrl =
      retValidation.ok &&
      retValidation.url &&
      (!state.adminSettings.enforceRedirectWhitelist ||
        isHostWhitelisted(retValidation.url, state.domainWhitelist))
        ? retValidation.url
        : undefined;

    const record: VerifiedPaymentRecord = {
      id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      verifiedAt: new Date().toISOString(),
      uniqueId: authUniqueId,
      merchantDomain: authDomain,
      txHash: txHash.toLowerCase(),
      receiverAddress: authReceiver,
      senderAddress,
      amount: matchedAmount,
      token: matchedToken,
      blockNumber,
      status: 'VERIFIED',
      verificationEngine,
      callbackStatus: 'none',
      callbackSigned: false,
      returnUrl: allowedReturnUrl,
      createdByUserId: authCreatedByUserId,
    };

    // 3. Dispatch HMAC-SHA256 Signed Callback Webhook
    let callbackPayload: CallbackWebhookPayload | undefined;
    let callbackSignatureHeader = '';
    const cbWhitelisted =
      cbValidation.ok &&
      cbValidation.url &&
      (!state.adminSettings.enforceRedirectWhitelist ||
        isHostWhitelisted(cbValidation.url, state.domainWhitelist, {
          allowInternalDemoPath: true,
        }));

    if (cbValidation.ok && cbValidation.url && !cbWhitelisted) {
      record.callbackTarget = cbValidation.url;
      record.callbackStatus = 'failed';
      record.callbackError = 'Callback host blocked by Redirect Domain Whitelist.';
    } else if (cbValidation.ok && cbValidation.url) {
      callbackPayload = buildCallbackPayload(record);
      const rawBody = JSON.stringify(callbackPayload);
      const ts = String(Date.now());
      callbackSignatureHeader = signWebhookPayload(rawBody, ts);
      record.callbackTarget = cbValidation.url;
      record.callbackSigned = true;

      if (cbValidation.isInternalSandbox) {
        const entry: DemoCallbackLogEntry = {
          id: `cb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          receivedAt: new Date().toISOString(),
          target: cbValidation.url,
          httpCode: 200,
          signed: true,
          payload: callbackPayload,
        };
        state.demoCallbacks = [entry, ...state.demoCallbacks].slice(0, 50);
        await persistDemoCallbackRecord(state, entry);
        record.callbackStatus = 'delivered';
        record.callbackHttpCode = 200;
        record.callbackDeliveredAt = entry.receivedAt;
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const cbRes = await fetch(cbValidation.url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-JAHID-X-Event': 'payment.verified',
              'X-JAHID-X-Timestamp': ts,
              'X-JAHID-X-Signature': callbackSignatureHeader,
            },
            body: rawBody,
            signal: controller.signal,
          });
          record.callbackHttpCode = cbRes.status;
          record.callbackDeliveredAt = new Date().toISOString();
          record.callbackStatus = cbRes.ok ? 'delivered' : 'failed';
          if (!cbRes.ok) {
            record.callbackError = `Callback endpoint returned HTTP ${cbRes.status}`;
          }
        } catch (cbErr) {
          record.callbackStatus = 'failed';
          record.callbackError =
            cbErr instanceof Error ? cbErr.message : 'Callback webhook request failed.';
        } finally {
          clearTimeout(timer);
        }
      }
    }

    state.ledger = [record, ...state.ledger];
    await persistLedgerRecord(state, record);

    return NextResponse.json({
      verified: true,
      verificationEngine,
      record: stripCheckoutPrivateFields(record),
      callbackPayload,
      callbackSigned: Boolean(callbackSignatureHeader),
    });
  });
}
