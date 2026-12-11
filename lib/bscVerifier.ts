export interface CheckoutRouteState {
  route: 'home' | 'pay' | 'admin' | 'dev' | 'merchant';
  mode: 'session' | 'merchant_domain' | 'hub';
  sessionToken: string;
  merchantDomain: string;
  uniqueId: string;
}

export interface MerchantInvoice {
  unique_id: string;
  receiver_bsc_address: string;
  amount: string;
  token: string;
  merchant_name?: string;
  merchant_domain: string;
  callback_url?: string;
  return_url?: string;
  session_token?: string;
  expires_at?: string;
  is_demo?: boolean;
  already_verified?: boolean;
  existing_record?: VerifiedPaymentRecord;
}

export const DEFAULT_DEMO_RECEIVER_ADDRESS =
  '0xEd9aEfc822042c7D7036d502E829497AD1122C6D';

export interface DemoOrderRecord {
  uniqueId: string;
  receiverAddress: string;
  amount: string;
  token: string;
  merchantName: string;
  merchantDomain?: string;
  callbackUrl?: string;
  returnUrl?: string;
  sessionToken?: string;
  payUrl?: string;
  isDemo?: boolean;
  createdAt: string;
  verified?: boolean;
  checkoutPath?: string;
}

export interface VerifiedPaymentRecord {
  id: string;
  verifiedAt: string;
  uniqueId: string;
  merchantDomain: string;
  txHash: string;
  receiverAddress: string;
  senderAddress: string;
  amount: string;
  token: string;
  blockNumber: string;
  status: 'VERIFIED';
  verificationEngine?: string;
  callbackStatus?: 'delivered' | 'failed' | 'none';
  callbackTarget?: string;
  callbackHttpCode?: number;
  callbackError?: string;
  callbackDeliveredAt?: string;
  callbackSigned?: boolean;
  returnUrl?: string;
  createdByUserId?: string;
}

export interface CallbackWebhookPayload {
  event: 'payment.verified';
  status: 'VERIFIED';
  engine: 'JAHID-X API v2';
  unique_id: string;
  merchant_domain: string;
  tx_hash: string;
  receiver_address: string;
  sender_address: string;
  amount: string;
  token: string;
  block_number: string;
  verified_at: string;
}

export interface Erc20LogInput {
  address?: string;
  topics?: string[];
  data?: string;
}

export interface ParsedTokenTransfer {
  tokenContract: string;
  from: string;
  to: string;
  rawValue: bigint;
  formattedAmount: string;
}

export interface VerifyMatchInput {
  expectedReceiver: string;
  expectedAmount: string | number;
  expectedToken?: string;
  txStatus: string;
  logs: Erc20LogInput[];
  nativeTo?: string | null;
  nativeValueWei?: string | null;
  tokenDecimals?: number;
}

export interface VerifyMatchResult {
  verified: boolean;
  reason?: string;
  matchedAmount?: string;
  matchedToken?: string;
  senderAddress?: string;
  tokenContract?: string;
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  conflictType?: 'tx_already_used' | 'order_already_verified';
  message?: string;
  existingRecord?: VerifiedPaymentRecord;
}

const TRANSFER_EVENT_TOPIC =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

// Common BSC Mainnet stablecoin contracts (18 decimals on BNB Smart Chain)
export const KNOWN_BSC_TOKEN_CONTRACTS: Record<string, { symbol: string; decimals: number }> = {
  '0x55d398326f99059ff775485246999027b3197955': { symbol: 'USDT (BEP-20)', decimals: 18 },
  '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': { symbol: 'USDC (BEP-20)', decimals: 18 },
  '0xe9e7cea3dedca5984780bafc599bd69add087d56': { symbol: 'BUSD (BEP-20)', decimals: 18 },
  '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': { symbol: 'WBNB (BEP-20)', decimals: 18 },
};

export function isValidBscAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address.trim());
}

export function isValidTxHash(hash: string): boolean {
  return /^0x[a-fA-F0-9]{64}$/.test(hash.trim());
}

export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

export function sanitizeDomain(raw: string): { ok: boolean; domain: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, domain: '', error: 'Merchant domain is required.' };
  }

  const candidate = trimmed
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .split('?')[0]
    .trim()
    .toLowerCase();

  if (!candidate) {
    return { ok: false, domain: '', error: 'Invalid merchant domain format.' };
  }

  if (candidate === 'demo.local') {
    return { ok: true, domain: 'demo.local' };
  }

  const hostnameOnly = candidate.split(':')[0];
  if (
    hostnameOnly === 'localhost' ||
    hostnameOnly === '127.0.0.1' ||
    hostnameOnly === '0.0.0.0' ||
    hostnameOnly === '::1' ||
    hostnameOnly.startsWith('10.') ||
    hostnameOnly.startsWith('192.168.') ||
    hostnameOnly.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostnameOnly) ||
    hostnameOnly.endsWith('.internal')
  ) {
    return { ok: false, domain: '', error: 'Private or local network hosts are not allowed.' };
  }

  if (candidate.includes('..') || !/^[a-z0-9.-]+\.[a-z]{2,}(:\d{1,5})?$/.test(candidate)) {
    return {
      ok: false,
      domain: '',
      error: 'Enter a valid public domain (e.g. store.example.com) or demo.local.',
    };
  }

  return { ok: true, domain: candidate };
}

export function parseCheckoutPath(pathname: string, search = ''): CheckoutRouteState {
  const params = new URLSearchParams(search);
  const querySession = decodeURIComponent(params.get('session') || '').trim();
  const queryDomain = decodeURIComponent(params.get('domain') || '').trim();
  const queryId = decodeURIComponent(params.get('orderId') || params.get('uniqueId') || '').trim();

  const cleanPath = pathname.replace(/\/+$/, '') || '/';

  if (cleanPath === '/' || cleanPath === '') {
    return {
      route: 'home',
      mode: 'hub',
      sessionToken: '',
      merchantDomain: '',
      uniqueId: '',
    };
  }

  if (cleanPath === '/admin') {
    return {
      route: 'admin',
      mode: 'hub',
      sessionToken: '',
      merchantDomain: '',
      uniqueId: '',
    };
  }

  if (cleanPath === '/dev') {
    return {
      route: 'dev',
      mode: 'hub',
      sessionToken: '',
      merchantDomain: '',
      uniqueId: '',
    };
  }

  if (cleanPath === '/merchant') {
    return {
      route: 'merchant',
      mode: 'hub',
      sessionToken: '',
      merchantDomain: '',
      uniqueId: '',
    };
  }

  if (cleanPath === '/pay') {
    if (querySession) {
      return {
        route: 'pay',
        mode: 'session',
        sessionToken: querySession,
        merchantDomain: '',
        uniqueId: '',
      };
    }
    if (queryDomain && queryId) {
      return {
        route: 'pay',
        mode: 'merchant_domain',
        sessionToken: '',
        merchantDomain: queryDomain,
        uniqueId: queryId,
      };
    }
    return {
      route: 'pay',
      mode: 'hub',
      sessionToken: '',
      merchantDomain: '',
      uniqueId: '',
    };
  }

  if (cleanPath.startsWith('/pay/')) {
    const rest = cleanPath.slice('/pay/'.length);
    const segments = rest.split('/').filter(Boolean).map((s) => decodeURIComponent(s));

    // Signed session URL: /pay/s/{sessionToken}
    if (segments[0] === 's' && segments[1]) {
      return {
        route: 'pay',
        mode: 'session',
        sessionToken: segments[1],
        merchantDomain: '',
        uniqueId: '',
      };
    }

    if (segments[0] && (segments[0] === 'https:' || segments[0] === 'http:')) {
      segments.shift();
    }

    if (segments.length >= 2) {
      return {
        route: 'pay',
        mode: 'merchant_domain',
        sessionToken: '',
        merchantDomain: segments[0],
        uniqueId: segments.slice(1).join('/'),
      };
    }

    if (segments.length === 1) {
      return {
        route: 'pay',
        mode: 'merchant_domain',
        sessionToken: '',
        merchantDomain: queryDomain || 'demo.local',
        uniqueId: segments[0],
      };
    }
  }

  return {
    route: 'home',
    mode: 'hub',
    sessionToken: '',
    merchantDomain: '',
    uniqueId: '',
  };
}

export function formatTokenUnits(raw: bigint, decimals = 18): string {
  const divisor = 10n ** BigInt(decimals);
  const whole = raw / divisor;
  const remainder = raw % divisor;
  if (remainder === 0n) {
    return whole.toString();
  }
  const frac = remainder.toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${whole.toString()}.${frac}`;
}

export function hexWeiToBigInt(hexOrDecimal: string | null | undefined): bigint {
  if (!hexOrDecimal) return 0n;
  const trimmed = hexOrDecimal.trim();
  if (!trimmed || trimmed === '0x' || trimmed === '0x0') return 0n;
  return BigInt(trimmed);
}

export function parseErc20TransferLogs(
  logs: Erc20LogInput[],
  expectedReceiver?: string,
  defaultDecimals = 18
): ParsedTokenTransfer[] {
  const results: ParsedTokenTransfer[] = [];
  const target = expectedReceiver ? normalizeAddress(expectedReceiver) : null;

  for (const log of logs) {
    const topics = log.topics || [];
    if (topics.length < 3) continue;
    if (topics[0]?.toLowerCase() !== TRANSFER_EVENT_TOPIC) continue;

    const fromTopic = topics[1]?.toLowerCase() || '';
    const toTopic = topics[2]?.toLowerCase() || '';
    if (fromTopic.length < 42 || toTopic.length < 42) continue;

    const from = `0x${fromTopic.slice(-40)}`;
    const to = `0x${toTopic.slice(-40)}`;

    if (target && to !== target) continue;

    const rawValue = hexWeiToBigInt(log.data || '0x0');
    const contract = (log.address || '').toLowerCase();
    const knownMeta = KNOWN_BSC_TOKEN_CONTRACTS[contract];
    const decimals = knownMeta ? knownMeta.decimals : defaultDecimals;

    results.push({
      tokenContract: contract,
      from,
      to,
      rawValue,
      formattedAmount: formatTokenUnits(rawValue, decimals),
    });
  }

  return results;
}

export function verifyBscTransactionMatch(input: VerifyMatchInput): VerifyMatchResult {
  const normalizedStatus = input.txStatus.trim().toLowerCase();
  if (normalizedStatus !== '0x1' && normalizedStatus !== '1') {
    return {
      verified: false,
      reason: 'Transaction failed or reverted on BNB Smart Chain.',
    };
  }

  const expectedReceiver = normalizeAddress(input.expectedReceiver);
  const expectedAmountNum = Number(input.expectedAmount);
  if (!isValidBscAddress(expectedReceiver)) {
    return { verified: false, reason: 'Invalid expected receiver BSC address.' };
  }
  if (!Number.isFinite(expectedAmountNum) || expectedAmountNum <= 0) {
    return { verified: false, reason: 'Invalid expected payment amount.' };
  }

  const tolerance = 1e-9;
  const matchingTokenTransfers = parseErc20TransferLogs(
    input.logs,
    expectedReceiver,
    input.tokenDecimals ?? 18
  );

  for (const transfer of matchingTokenTransfers) {
    const sentAmount = Number(transfer.formattedAmount);
    if (sentAmount + tolerance >= expectedAmountNum) {
      const known = KNOWN_BSC_TOKEN_CONTRACTS[transfer.tokenContract];
      return {
        verified: true,
        matchedAmount: transfer.formattedAmount,
        matchedToken: known?.symbol || input.expectedToken || 'BEP-20 Token',
        senderAddress: transfer.from,
        tokenContract: transfer.tokenContract,
      };
    }
  }

  if (input.nativeTo && normalizeAddress(input.nativeTo) === expectedReceiver) {
    const wei = hexWeiToBigInt(input.nativeValueWei);
    const bnbAmountStr = formatTokenUnits(wei, 18);
    const bnbAmountNum = Number(bnbAmountStr);
    if (bnbAmountNum + tolerance >= expectedAmountNum) {
      return {
        verified: true,
        matchedAmount: bnbAmountStr,
        matchedToken: 'BNB (Native)',
        senderAddress: 'Native BSC Sender',
      };
    }
    return {
      verified: false,
      reason: `Underpayment detected: received ${bnbAmountStr} BNB, expected ${input.expectedAmount}.`,
    };
  }

  if (matchingTokenTransfers.length > 0) {
    return {
      verified: false,
      reason: `Underpayment detected: received ${matchingTokenTransfers[0].formattedAmount}, expected ${input.expectedAmount}.`,
    };
  }

  return {
    verified: false,
    reason: `No BEP-20 or BNB transfer to ${input.expectedReceiver} was found in this transaction.`,
  };
}

export function checkDuplicateOrderOrTx(
  records: VerifiedPaymentRecord[],
  uniqueId: string,
  txHash: string
): DuplicateCheckResult {
  const normId = uniqueId.trim().toLowerCase();
  const normTx = txHash.trim().toLowerCase();

  const txMatch = records.find((r) => r.txHash.trim().toLowerCase() === normTx);
  if (txMatch) {
    return {
      isDuplicate: true,
      conflictType: 'tx_already_used',
      message: `Transaction ID ${txMatch.txHash} has already been verified for order ${txMatch.uniqueId}.`,
      existingRecord: txMatch,
    };
  }

  const orderMatch = records.find((r) => r.uniqueId.trim().toLowerCase() === normId);
  if (orderMatch) {
    return {
      isDuplicate: true,
      conflictType: 'order_already_verified',
      message: `Order ID ${orderMatch.uniqueId} is already verified and locked in the ledger.`,
      existingRecord: orderMatch,
    };
  }

  return { isDuplicate: false };
}

function isBlockedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.endsWith('.internal')
  );
}

export function validateCallbackUrl(rawUrl: string): {
  ok: boolean;
  url: string;
  isInternalSandbox: boolean;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: true, url: '', isInternalSandbox: false };
  }

  if (
    trimmed === '/api/demo/callback-receiver' ||
    trimmed.toLowerCase() === 'demo.local/callback' ||
    trimmed.toLowerCase() === 'https://demo.local/callback'
  ) {
    return {
      ok: true,
      url: '/api/demo/callback-receiver',
      isInternalSandbox: true,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      url: '',
      isInternalSandbox: false,
      error: 'Callback / Return URL must be a valid https:// URL.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      url: '',
      isInternalSandbox: false,
      error: 'Only http:// or https:// URLs are supported.',
    };
  }

  if (isBlockedPrivateHost(parsed.hostname)) {
    return {
      ok: false,
      url: '',
      isInternalSandbox: false,
      error: 'Private or local network callback hosts are not allowed.',
    };
  }

  return {
    ok: true,
    url: parsed.toString(),
    isInternalSandbox: false,
  };
}

export function buildCallbackPayload(record: VerifiedPaymentRecord): CallbackWebhookPayload {
  return {
    event: 'payment.verified',
    status: 'VERIFIED',
    engine: 'JAHID-X API v2',
    unique_id: record.uniqueId,
    merchant_domain: record.merchantDomain,
    tx_hash: record.txHash,
    receiver_address: record.receiverAddress,
    sender_address: record.senderAddress,
    amount: record.amount,
    token: record.token,
    block_number: record.blockNumber,
    verified_at: record.verifiedAt,
  };
}

export type PromptTargetStack = 'php' | 'python' | 'html' | 'nextjs' | 'nodejs';

export type DocSnippetTab = PromptTargetStack | 'curl' | 'vercel';

export function generateAiIntegrationPrompt(options: {
  gatewayOrigin: string;
  merchantDomain: string;
  receiverAddress: string;
  stack: PromptTargetStack;
  merchantName?: string;
}): string {
  const origin = options.gatewayOrigin.replace(/\/+$/, '');
  const domain =
    options.merchantDomain.trim().replace(/^https?:\/\//i, '').split('/')[0] || 'myshop.com';
  const receiver = options.receiverAddress.trim() || DEFAULT_DEMO_RECEIVER_ADDRESS;
  const merchantName = options.merchantName?.trim() || domain;

  const stackMap: Record<PromptTargetStack, string> = {
    php: 'PHP (create_payment.php + callback.php + return.php)',
    python: 'Python (FastAPI or Flask create_payment + /webhook/jahid-x + return route)',
    html: 'HTML/JavaScript frontend button paired with a secure backend create-order & signed webhook handler',
    nextjs: 'Next.js App Router Route Handlers (/api/checkout/route.ts + /api/jahid-x-callback/route.ts)',
    nodejs: 'Node.js / Express (/api/checkout + /api/jahid-x-callback)',
  };

  const callbackUrl =
    options.stack === 'php'
      ? `https://${domain}/callback.php`
      : options.stack === 'python'
      ? `https://${domain}/webhook/jahid-x`
      : `https://${domain}/api/jahid-x-callback`;

  return `Build a complete, tamper-proof BSC (BEP-20) payment integration in ${stackMap[options.stack]} connecting my website (${domain} — "${merchantName}") to my Vercel Checkout Gateway (${origin}) powered by JAHID-X API v2.

Follow this exact secure server-to-server flow:

1. CREATE SIGNED CHECKOUT SESSION (My Site Backend -> Vercel Gateway)
- When a customer initiates payment on ${domain}, save a pending order in my database with:
  - "unique_id": unique order string (e.g. "ORD-10042")
  - "amount": exact expected USDT (BEP-20) amount (never trust amount sent from browser forms—compute from my server catalog/cart)
  - "receiver_bsc_address": "${receiver}"
  - "status": "PENDING"
- From my backend server, send a POST request to:
  POST ${origin}/api/payments/create
  Headers:
    Content-Type: application/json
    Authorization: Bearer <MY_JAHID_X_MERCHANT_KEY_ENV>
  Body:
  {
    "unique_id": "ORD-10042",
    "receiver_bsc_address": "${receiver}",
    "amount": "25.00",
    "token": "USDT (BEP-20)",
    "merchant_name": "${merchantName}",
    "merchant_domain": "${domain}",
    "callback_url": "${callbackUrl}",
    "return_url": "https://${domain}/payment-success?order_id=ORD-10042"
  }
- The gateway responds with an HMAC-signed, tamper-proof checkout URL:
  { "ok": true, "session_token": "jxd_...", "pay_url": "${origin}/pay/s/jxd_...", "expires_at": "..." }

2. REDIRECT CUSTOMER TO PAY URL
- Redirect the customer's browser to "pay_url".
- Because the invoice amount and receiver address are locked server-side inside the signed session, the customer cannot alter the price or receiver wallet from the browser.

3. VERIFICATION VIA JAHID-X API v2 & SIGNED CALLBACK WEBHOOK
- After the customer pays and submits their BSC TxHash on ${origin}, JAHID-X API v2 verifies the on-chain BEP-20 transfer, locks "unique_id" and "tx_hash" against replay, and POSTs a signed JSON webhook to my "callback_url":
  Headers:
    X-JAHID-X-Event: payment.verified
    X-JAHID-X-Timestamp: <unix_ms>
    X-JAHID-X-Signature: sha256=<HMAC_SHA256(timestamp + "." + raw_body, JAHID_X_WEBHOOK_SECRET)>
  Body:
  {
    "event": "payment.verified",
    "status": "VERIFIED",
    "engine": "JAHID-X API v2",
    "unique_id": "ORD-10042",
    "merchant_domain": "${domain}",
    "tx_hash": "0x...",
    "receiver_address": "${receiver}",
    "sender_address": "0x...",
    "amount": "25.00",
    "token": "USDT (BEP-20)",
    "block_number": "45012980",
    "verified_at": "2026-12-09T12:00:00.000Z"
  }

4. ANTI-HACK CALLBACK VALIDATION ON MY SERVER
- Inside my callback handler, enforce ALL 5 checks before adding balance or marking paid:
  1) Verify "X-JAHID-X-Signature" using constant-time HMAC comparison (hash_equals / hmac.compare_digest / crypto.timingSafeEqual) and check timestamp freshness (<= 5 minutes).
  2) Check payload.status === "VERIFIED" and payload.receiver_address matches "${receiver}" (case-insensitive).
  3) Look up "unique_id" in my database and verify Number(payload.amount) >= order.amount.
  4) Enforce idempotency: if order.status is already "PAID" OR payload.tx_hash was already used anywhere in my database, return HTTP 200 immediately without double-crediting balance.
  5) Inside a database transaction, mark order PAID, credit balance once, store tx_hash, and return HTTP 200 { "ok": true }.

5. RETURN URL CONFIRMATION PAGE
- Build "return_url" to read the order's current database status via polling/SSR. Never add balance or mark an order paid from query parameters or client-side redirects alone.`;
}

export function getMerchantCodeSnippets(options: {
  gatewayOrigin: string;
  receiverAddress: string;
  merchantDomain: string;
  merchantName?: string;
  merchantKeyPlaceholder?: string;
}): Record<DocSnippetTab, { filename: string; content: string }> {
  const origin = options.gatewayOrigin.replace(/\/+$/, '');
  const receiver = options.receiverAddress.trim() || DEFAULT_DEMO_RECEIVER_ADDRESS;
  const domain =
    options.merchantDomain.trim().replace(/^https?:\/\//i, '').split('/')[0] || 'myshop.com';
  const merchantName = options.merchantName?.trim() || domain;
  const merchantKeyRef = options.merchantKeyPlaceholder?.trim() || '$JAHID_X_MERCHANT_KEY';

  return {
    php: {
      filename: 'PHP — create_payment.php & callback.php',
      content: `<?php
// 1. Server-side: Request signed pay_url from JAHID-X API v2 Gateway
$orderId = 'ORD-' . bin2hex(random_bytes(4));
$amount  = '25.00'; // Computed from your server database, never $_POST['amount']

$ch = curl_init('${origin}/api/payments/create');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    'Content-Type: application/json',
    'Authorization: Bearer ' . (getenv('JAHID_X_MERCHANT_KEY') ?: '${merchantKeyRef}'),
  ],
  CURLOPT_POSTFIELDS => json_encode([
    'unique_id' => $orderId,
    'receiver_bsc_address' => '${receiver}',
    'amount' => $amount,
    'token' => 'USDT (BEP-20)',
    'merchant_name' => '${merchantName}',
    'merchant_domain' => '${domain}',
    'callback_url' => 'https://${domain}/callback.php',
    'return_url' => 'https://${domain}/success.php?order_id=' . urlencode($orderId),
  ]),
]);
$res = json_decode(curl_exec($ch), true);
header('Location: ' . $res['pay_url']);
exit;

// 2. callback.php — Verify HMAC signature & credit balance once
$raw = file_get_contents('php://input');
$ts  = $_SERVER['HTTP_X_JAHID_X_TIMESTAMP'] ?? '';
$sig = $_SERVER['HTTP_X_JAHID_X_SIGNATURE'] ?? '';
$expected = 'sha256=' . hash_hmac('sha256', $ts . '.' . $raw, getenv('JAHID_X_WEBHOOK_SECRET'));

if (!hash_equals($expected, $sig)) { http_response_code(401); exit('Invalid signature'); }
$data = json_decode($raw, true);
if (($data['status'] ?? '') === 'VERIFIED' && strtolower($data['receiver_address']) === strtolower('${receiver}')) {
  // Check DB idempotency on unique_id & tx_hash before crediting balance
  creditOrderIdempotent($data['unique_id'], $data['tx_hash'], $data['amount']);
}
header('Content-Type: application/json');
echo json_encode(['ok' => true]);`,
    },
    python: {
      filename: 'Python (FastAPI) — checkout.py',
      content: `import hmac, hashlib, os, requests
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import RedirectResponse

app = FastAPI()
GATEWAY = "${origin}"
RECEIVER = "${receiver}".lower()

@app.post("/checkout")
def start_checkout(order_id: str):
    # Always look up amount from your DB, never trust browser amount
    amount = get_order_amount_from_db(order_id)
    r = requests.post(f"{GATEWAY}/api/payments/create", json={
        "unique_id": order_id,
        "receiver_bsc_address": "${receiver}",
        "amount": amount,
        "token": "USDT (BEP-20)",
        "merchant_name": "${merchantName}",
        "merchant_domain": "${domain}",
        "callback_url": "https://${domain}/webhook/jahid-x",
        "return_url": f"https://${domain}/success?order_id={order_id}",
    }, headers={"Authorization": f"Bearer {os.environ.get('JAHID_X_MERCHANT_KEY', '${merchantKeyRef}')}"}, timeout=10)
    r.raise_for_status()
    return RedirectResponse(r.json()["pay_url"], status_code=303)

@app.post("/webhook/jahid-x")
async def jahid_x_webhook(request: Request):
    raw = await request.body()
    ts = request.headers.get("X-JAHID-X-Timestamp", "")
    sig = request.headers.get("X-JAHID-X-Signature", "")
    secret = os.environ["JAHID_X_WEBHOOK_SECRET"].encode()
    expected = "sha256=" + hmac.new(secret, f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()

    if not hmac.compare_digest(expected, sig):
        raise HTTPException(status_code=401, detail="Invalid webhook signature")

    payload = await request.json()
    if payload.get("status") == "VERIFIED" and payload.get("receiver_address", "").lower() == RECEIVER:
        credit_user_once(payload["unique_id"], payload["tx_hash"], float(payload["amount"]))
    return {"ok": True}`,
    },
    html: {
      filename: 'HTML + JS Frontend (Calls Your Secure Backend)',
      content: `<!-- Never put receiver/amount logic only in HTML!
     HTML triggers your backend, which requests a signed pay_url from JAHID-X API v2 -->
<button id="payBtn" type="button">Pay 25.00 USDT (BEP-20)</button>

<script>
  document.getElementById('payBtn').addEventListener('click', async () => {
    // 1. Call YOUR site backend (e.g. /api/start-payment) with item/plan ID only
    const res = await fetch('/api/start-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planId: 'pro-monthly' })
    });
    const data = await res.json();

    // 2. Your backend called ${origin}/api/payments/create and returned signed pay_url
    if (data.pay_url) {
      window.location.assign(data.pay_url);
    }
  });
</script>`,
    },
    nextjs: {
      filename: 'Next.js App Router — app/api/checkout/route.ts & callback',
      content: `// app/api/checkout/route.ts
import { NextResponse } from 'next/server';

export async function POST(req: Request) {
  const { orderId } = await req.json();
  const order = await db.orders.findUnique({ where: { id: orderId } });

  const gwRes = await fetch('${origin}/api/payments/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: \`Bearer \${process.env.JAHID_X_MERCHANT_KEY || '${merchantKeyRef}'}\`,
    },
    body: JSON.stringify({
      unique_id: order.id,
      receiver_bsc_address: '${receiver}',
      amount: order.amount,
      token: 'USDT (BEP-20)',
      merchant_name: '${merchantName}',
      merchant_domain: '${domain}',
      callback_url: 'https://${domain}/api/jahid-x-callback',
      return_url: \`https://${domain}/payment-success?order_id=\${order.id}\`,
    }),
  });
  const data = await gwRes.json();
  return NextResponse.json({ pay_url: data.pay_url });
}

// app/api/jahid-x-callback/route.ts (Verify HMAC + atomic DB credit)
import crypto from 'crypto';

export async function POST(req: Request) {
  const raw = await req.text();
  const ts = req.headers.get('x-jahid-x-timestamp') || '';
  const sig = req.headers.get('x-jahid-x-signature') || '';
  const expected = 'sha256=' + crypto
    .createHmac('sha256', process.env.JAHID_X_WEBHOOK_SECRET!)
    .update(\`\${ts}.\${raw}\`).digest('hex');

  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const payload = JSON.parse(raw);
  await markPaidIdempotent(payload);
  return NextResponse.json({ ok: true });
}`,
    },
    nodejs: {
      filename: 'Node.js (Express) — server.js',
      content: `import express from 'express';
import crypto from 'crypto';

const app = express();

// 1. Create signed payment session with JAHID-X API v2 Gateway
app.post('/api/checkout', express.json(), async (req, res) => {
  const order = await lookupPendingOrder(req.body.orderId);
  const gwRes = await fetch('${origin}/api/payments/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: \`Bearer \${process.env.JAHID_X_MERCHANT_KEY || '${merchantKeyRef}'}\`,
    },
    body: JSON.stringify({
      unique_id: order.uniqueId,
      receiver_bsc_address: '${receiver}',
      amount: order.amount,
      token: 'USDT (BEP-20)',
      merchant_name: '${merchantName}',
      merchant_domain: '${domain}',
      callback_url: 'https://${domain}/api/jahid-x-callback',
      return_url: \`https://${domain}/order-complete?id=\${order.uniqueId}\`,
    }),
  });
  res.json(await gwRes.json());
});

// 2. Signed callback receiver — prevents fake balance spoofing
app.post('/api/jahid-x-callback', express.raw({ type: 'application/json' }), async (req, res) => {
  const raw = req.body.toString('utf8');
  const ts = String(req.headers['x-jahid-x-timestamp'] || '');
  const sig = String(req.headers['x-jahid-x-signature'] || '');
  const expected = 'sha256=' + crypto
    .createHmac('sha256', process.env.JAHID_X_WEBHOOK_SECRET)
    .update(\`\${ts}.\${raw}\`).digest('hex');

  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return res.status(401).json({ error: 'Invalid HMAC signature' });
  }
  const event = JSON.parse(raw);
  await creditBalanceOnce(event.unique_id, event.tx_hash, event.amount);
  res.json({ ok: true });
});`,
    },
    curl: {
      filename: 'cURL — POST /api/payments/create & Verify Webhook HMAC',
      content: `# 1. Create a signed payment checkout session via JAHID-X API v2
curl -sS -X POST "${origin}/api/payments/create" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${merchantKeyRef}" \\
  -d '{
    "unique_id": "ORD-10042",
    "receiver_bsc_address": "${receiver}",
    "amount": "25.00",
    "token": "USDT (BEP-20)",
    "merchant_name": "${merchantName}",
    "merchant_domain": "${domain}",
    "callback_url": "https://${domain}/api/jahid-x-callback",
    "return_url": "https://${domain}/payment-success?order_id=ORD-10042"
  }'

# Expected JSON Response:
# {
#   "ok": true,
#   "engine": "JAHID-X API v2",
#   "session_token": "jxd_...",
#   "unique_id": "ORD-10042",
#   "pay_url": "/pay/s/jxd_...",
#   "full_pay_url": "${origin}/pay/s/jxd_...",
#   "expires_at": "2026-12-10T12:00:00.000Z"
# }

# 2. Verify incoming webhook signature (X-JAHID-X-Signature = sha256=...)
# Compare: printf "%s.%s" "$X_JAHID_X_TIMESTAMP" "$RAW_BODY" \\
#   | openssl dgst -sha256 -hmac "$JAHID_X_WEBHOOK_SECRET"`,
    },
    vercel: {
      filename: 'Next.js on Vercel — Environment Variables (JAHID-X API v2)',
      content: `# Deployed natively with Next.js App Router (app/ + app/api/* Route Handlers)
# Set these Environment Variables in Vercel Project Settings:

JAHID_X_API_KEY="optional-bsc-explorer-api-key"
JAHID_X_SESSION_SECRET="32-byte-random-hex-secret-for-signed-pay-urls"
JAHID_X_WEBHOOK_SECRET="shared-hmac-secret-for-signed-callbacks"
JAHID_X_MERCHANT_KEY="optional-bearer-token-to-lock-create-endpoint"
JAHID_X_ADMIN_SECRET="optional-admin-console-master-passcode"

# Merchant Flow (${merchantName} · ${domain}):
# 1. Your Site -> POST ${origin}/api/payments/create (receiver_bsc_address, amount, unique_id)
# 2. Gateway returns signed pay_url -> /pay/s/{session_token}
# 3. JAHID-X API v2 verifies BEP-20 TxID -> locks replay -> signs callback_url`,
    },
  };
}
