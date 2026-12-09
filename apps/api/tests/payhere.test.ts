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
