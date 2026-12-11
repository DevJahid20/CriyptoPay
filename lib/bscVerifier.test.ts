import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCallbackPayload,
  checkDuplicateOrderOrTx,
  formatTokenUnits,
  generateAiIntegrationPrompt,
  getMerchantCodeSnippets,
  isValidBscAddress,
  isValidTxHash,
  parseCheckoutPath,
  parseErc20TransferLogs,
  sanitizeDomain,
  validateCallbackUrl,
  verifyBscTransactionMatch,
  type VerifiedPaymentRecord,
} from './bscVerifier';

test('parseCheckoutPath parses home, standalone /pay, signed /pay/s/:token, and merchant/order routes', () => {
  assert.deepEqual(parseCheckoutPath('/'), {
    route: 'home',
    mode: 'hub',
    sessionToken: '',
    merchantDomain: '',
    uniqueId: '',
  });

  assert.deepEqual(parseCheckoutPath('/pay'), {
    route: 'pay',
    mode: 'hub',
    sessionToken: '',
    merchantDomain: '',
    uniqueId: '',
  });

  assert.deepEqual(parseCheckoutPath('/pay/s/jxd_abc.123'), {
    route: 'pay',
    mode: 'session',
    sessionToken: 'jxd_abc.123',
    merchantDomain: '',
    uniqueId: '',
  });

  assert.deepEqual(parseCheckoutPath('/pay/demo.local/ORD-9042'), {
    route: 'pay',
    mode: 'merchant_domain',
    sessionToken: '',
    merchantDomain: 'demo.local',
    uniqueId: 'ORD-9042',
  });

  assert.deepEqual(parseCheckoutPath('/pay', '?domain=shop.example.com&orderId=INV-77'), {
    route: 'pay',
    mode: 'merchant_domain',
    sessionToken: '',
    merchantDomain: 'shop.example.com',
    uniqueId: 'INV-77',
  });

  assert.deepEqual(parseCheckoutPath('/dev'), {
    route: 'dev',
    mode: 'hub',
    sessionToken: '',
    merchantDomain: '',
    uniqueId: '',
  });

  assert.deepEqual(parseCheckoutPath('/merchant'), {
    route: 'merchant',
    mode: 'hub',
    sessionToken: '',
    merchantDomain: '',
    uniqueId: '',
  });
});

test('sanitizeDomain allows demo.local and public domains while blocking private hosts', () => {
  assert.deepEqual(sanitizeDomain('https://Shop.Example.com/api.php'), {
    ok: true,
    domain: 'shop.example.com',
  });
  assert.deepEqual(sanitizeDomain('demo.local'), {
    ok: true,
    domain: 'demo.local',
  });
  assert.equal(sanitizeDomain('localhost:3000').ok, false);
  assert.equal(sanitizeDomain('127.0.0.1').ok, false);
  assert.equal(sanitizeDomain('192.168.1.10').ok, false);
});

test('address and transaction hash validators enforce exact EVM hex lengths', () => {
  assert.equal(isValidBscAddress('0x742d35Cc6634C0532925a3b844Bc454e4438f44e'), true);
  assert.equal(isValidBscAddress('0x1234'), false);

  const validHash = '0x' + 'a'.repeat(64);
  assert.equal(isValidTxHash(validHash), true);
  assert.equal(isValidTxHash('0x' + 'a'.repeat(63)), false);
});

test('formatTokenUnits converts 18-decimal raw wei values without float drift', () => {
  assert.equal(formatTokenUnits(25_000000000000000000n, 18), '25');
  assert.equal(formatTokenUnits(12_500000000000000000n, 18), '12.5');
  assert.equal(formatTokenUnits(1_000000000000000n, 18), '0.001');
});

test('parseErc20TransferLogs and verifyBscTransactionMatch verify valid BEP-20 USDT transfers', () => {
  const receiver = '0x742d35Cc6634C0532925a3b844Bc454e4438f44e';
  const sender = '0x1111111111111111111111111111111111111111';
  const amountHex = '0x' + (25n * 10n ** 18n).toString(16);

  const logs = [
    {
      address: '0x55d398326f99059ff775485246999027b3197955',
      topics: [
        '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
        '0x000000000000000000000000' + sender.slice(2),
        '0x000000000000000000000000' + receiver.slice(2).toLowerCase(),
      ],
      data: amountHex,
    },
  ];

  const parsed = parseErc20TransferLogs(logs, receiver);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].formattedAmount, '25');

  const ok = verifyBscTransactionMatch({
    expectedReceiver: receiver,
    expectedAmount: '25.00',
    txStatus: '0x1',
    logs,
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.matchedToken, 'USDT (BEP-20)');
  assert.equal(ok.matchedAmount, '25');

  const underpaid = verifyBscTransactionMatch({
    expectedReceiver: receiver,
    expectedAmount: '50.00',
    txStatus: '0x1',
    logs,
  });
  assert.equal(underpaid.verified, false);
  assert.match(underpaid.reason || '', /Underpayment/);

  const reverted = verifyBscTransactionMatch({
    expectedReceiver: receiver,
    expectedAmount: '25.00',
    txStatus: '0x0',
    logs,
  });
  assert.equal(reverted.verified, false);
});

test('checkDuplicateOrderOrTx blocks both duplicate txHash and duplicate uniqueId', () => {
  const existing: VerifiedPaymentRecord[] = [
    {
      id: '1',
      verifiedAt: '2026-12-09T10:00:00.000Z',
      uniqueId: 'ORD-9042',
      merchantDomain: 'demo.local',
      txHash: '0x' + 'b'.repeat(64),
      receiverAddress: '0x742d35Cc6634C0532925a3b844Bc454e4438f44e',
      senderAddress: '0x1111111111111111111111111111111111111111',
      amount: '25',
      token: 'USDT (BEP-20)',
      blockNumber: '44291000',
      status: 'VERIFIED',
    },
  ];

  const dupTx = checkDuplicateOrderOrTx(existing, 'ORD-9999', '0x' + 'B'.repeat(64));
  assert.equal(dupTx.isDuplicate, true);
  assert.equal(dupTx.conflictType, 'tx_already_used');

  const dupOrder = checkDuplicateOrderOrTx(existing, 'ord-9042', '0x' + 'c'.repeat(64));
  assert.equal(dupOrder.isDuplicate, true);
  assert.equal(dupOrder.conflictType, 'order_already_verified');

  const fresh = checkDuplicateOrderOrTx(existing, 'ORD-9999', '0x' + 'c'.repeat(64));
  assert.equal(fresh.isDuplicate, false);
});

test('validateCallbackUrl allows public https URLs and demo sandbox while blocking private hosts', () => {
  assert.deepEqual(validateCallbackUrl('https://merchant.com/callback.php'), {
    ok: true,
    url: 'https://merchant.com/callback.php',
    isInternalSandbox: false,
  });
  assert.deepEqual(validateCallbackUrl('/api/demo/callback-receiver'), {
    ok: true,
    url: '/api/demo/callback-receiver',
    isInternalSandbox: true,
  });
  assert.equal(validateCallbackUrl('http://127.0.0.1:8080/hook').ok, false);
  assert.equal(validateCallbackUrl('http://192.168.0.1/hook').ok, false);
  assert.equal(validateCallbackUrl('javascript:alert(1)').ok, false);
});

test('buildCallbackPayload, multi-language snippets, and AI Integration Prompt omit Sheets/BscScan and output JAHID-X API v2', () => {
  const payload = buildCallbackPayload({
    id: '1',
    verifiedAt: '2026-12-09T12:00:00.000Z',
    uniqueId: 'ORD-55',
    merchantDomain: 'shop.example.com',
    txHash: '0x' + 'a'.repeat(64),
    receiverAddress: '0xEd9aEfc822042c7D7036d502E829497AD1122C6D',
    senderAddress: '0x1111111111111111111111111111111111111111',
    amount: '19.99',
    token: 'USDT (BEP-20)',
    blockNumber: '45000001',
    status: 'VERIFIED',
  });

  assert.equal(payload.event, 'payment.verified');
  assert.equal(payload.engine, 'JAHID-X API v2');
  assert.equal(payload.unique_id, 'ORD-55');

  for (const stack of ['php', 'python', 'html', 'nextjs', 'nodejs'] as const) {
    const prompt = generateAiIntegrationPrompt({
      gatewayOrigin: 'https://pay.example.com',
      merchantDomain: 'myshop.io',
      receiverAddress: '0xEd9aEfc822042c7D7036d502E829497AD1122C6D',
      stack,
    });
    assert.match(prompt, /\/api\/payments\/create/);
    assert.match(prompt, /JAHID-X API v2/);
    assert.match(prompt, /X-JAHID-X-Signature/);
    assert.equal(/google sheets|bscscan/i.test(prompt), false);
  }

  const snippets = getMerchantCodeSnippets({
    gatewayOrigin: 'https://pay.example.com',
    receiverAddress: '0xEd9aEfc822042c7D7036d502E829497AD1122C6D',
    merchantDomain: 'myshop.io',
    merchantName: 'Jahid Digital Mart',
    merchantKeyPlaceholder: 'jxk_live_custompreview',
  });
  assert.ok(snippets.php.content.includes('/api/payments/create'));
  assert.ok(snippets.python.content.includes('hmac.compare_digest'));
  assert.ok(snippets.html.content.includes('pay_url'));
  assert.ok(snippets.nextjs.content.includes('timingSafeEqual'));
  assert.ok(snippets.nodejs.content.includes('X-JAHID-X-Signature'.toLowerCase()));
  assert.ok(snippets.curl.content.includes('curl -sS -X POST "https://pay.example.com/api/payments/create"'));
  assert.ok(snippets.curl.content.includes('Jahid Digital Mart'));
  assert.ok(snippets.curl.content.includes('jxk_live_custompreview'));
});
