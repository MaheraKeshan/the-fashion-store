import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Order } from '../src/models/order.js';

process.env.NODE_ENV = 'test';
process.env.PAYHERE_MERCHANT_ID = '1234567';
process.env.PAYHERE_MERCHANT_SECRET = 'unit-test-secret';

const { getDatabaseStatus } = await import('../src/config/database.js');
const { ProductServiceError } = await import('../src/services/product.service.js');
const {
  assertPayHereConfigured,
  assertPayHereOrderPayable,
  buildPayHereCheckout,
  reconcilePayHereNotification,
} = await import('../src/services/payhere.service.js');

test('PayHere configuration is validated before an order can be created', () => {
  assert.throws(
    () =>
      assertPayHereConfigured({
        PAYHERE_MERCHANT_ID: undefined,
        PAYHERE_MERCHANT_SECRET: undefined,
      }),
    (error: unknown) => error instanceof ProductServiceError && error.statusCode === 503,
  );
  assert.doesNotThrow(() =>
    assertPayHereConfigured({
      PAYHERE_MERCHANT_ID: 'merchant-id',
      PAYHERE_MERCHANT_SECRET: 'merchant-secret',
    }),
  );
});

test('PayHere checkout cannot be recreated for paid, cancelled, or fulfilled orders', () => {
  assert.doesNotThrow(() =>
    assertPayHereOrderPayable({ status: 'pending', paymentStatus: 'unpaid' }),
  );
  assert.doesNotThrow(() =>
    assertPayHereOrderPayable({ status: 'confirmed', paymentStatus: 'unpaid' }),
  );
  for (const order of [
    { status: 'pending', paymentStatus: 'paid' },
    { status: 'cancelled', paymentStatus: 'unpaid' },
    { status: 'processing', paymentStatus: 'unpaid' },
  ]) {
    assert.throws(
      () => assertPayHereOrderPayable(order),
      (error: unknown) => error instanceof ProductServiceError && error.statusCode === 409,
    );
  }
});

test('reconcilePayHereNotification rejects with 503 and skips DB lookup when disconnected', async (context) => {
  assert.equal(getDatabaseStatus(), 'disconnected');
  const findOneMock = context.mock.method(Order, 'findOne');

  const merchantId = process.env.PAYHERE_MERCHANT_ID!;
  const merchantSecret = process.env.PAYHERE_MERCHANT_SECRET!;
  const orderNumber = 'TFS-PH-DISCONNECTED';
  const amount = '1850.00';
  const currency = 'LKR';
  const statusCode = '2';
  const secretHash = createHash('md5').update(merchantSecret).digest('hex').toUpperCase();
  const md5sig = createHash('md5')
    .update(`${merchantId}${orderNumber}${amount}${currency}${statusCode}${secretHash}`)
    .digest('hex')
    .toUpperCase();

  try {
    await assert.rejects(
      reconcilePayHereNotification({
        merchant_id: merchantId,
        order_id: orderNumber,
        payhere_amount: amount,
        payhere_currency: currency,
        status_code: statusCode,
        md5sig,
        payment_id: 'PAYHERE-DISCONNECTED-001',
      }),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 503 &&
        error.message === 'PayHere reconciliation is temporarily unavailable.',
    );
    assert.equal(findOneMock.mock.callCount(), 0);
  } finally {
    findOneMock.mock.restore();
  }
});

test('buildPayHereCheckout generates official uppercase MD5 hash and sandbox checkout fields', () => {
  const merchantId = process.env.PAYHERE_MERCHANT_ID!;
  const merchantSecret = process.env.PAYHERE_MERCHANT_SECRET!;
  const orderNumber = 'TFS-HASH-00000001';
  const totalLkr = 5840;
  const expectedSecretHash = createHash('md5').update(merchantSecret).digest('hex').toUpperCase();
  const expectedHash = createHash('md5')
    .update(`${merchantId}${orderNumber}${totalLkr.toFixed(2)}LKR${expectedSecretHash}`)
    .digest('hex')
    .toUpperCase();

  const checkout = buildPayHereCheckout(
    { orderNumber, totalLkr },
    { name: 'Hash Customer', phone: '0771234567', email: 'hash@example.com' },
    { line1: '12 Hash Road', area: 'Colombo 03' },
  );

  assert.equal(checkout.actionUrl, 'https://sandbox.payhere.lk/pay/checkout');
  assert.equal(checkout.fields.merchant_id, merchantId);
  assert.equal(checkout.fields.order_id, orderNumber);
  assert.equal(checkout.fields.amount, '5840.00');
  assert.equal(checkout.fields.currency, 'LKR');
  assert.equal(checkout.fields.email, 'hash@example.com');
  assert.equal(checkout.fields.hash, expectedHash);
});
