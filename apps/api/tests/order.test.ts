import assert from 'node:assert/strict';
import test from 'node:test';
import { phoneNumbersMatch } from '../src/domain/phone.js';
import {
  createOrderRequestSchema,
  createOrderRequestWithPaymentSchema,
  idempotencyKeySchema,
  trackOrderRequestSchema,
} from '../src/schemas/order.js';
import { createOrderRequestHash } from '../src/services/order.service.js';

const validOrder = {
  customer: {
    name: 'Customer Example',
    phone: '+94 77-123-4567',
    email: 'CUSTOMER@example.com',
  },
  deliveryAddress: {
    line1: '12 Example Street',
    area: 'Colombo 01',
  },
  items: [{ variantId: '507f1f77bcf86cd799439011', quantity: 1 }],
};

test('COD order schema normalizes contact data and excludes client totals', () => {
  const result = createOrderRequestSchema.safeParse(validOrder);
  const withClientTotal = createOrderRequestSchema.safeParse({ ...validOrder, totalLkr: 1 });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.customer.phone, '+94771234567');
    assert.equal(result.data.customer.email, 'customer@example.com');
  }
  assert.equal(withClientTotal.success, false);
});

test('idempotency key must be a UUID', () => {
  assert.equal(idempotencyKeySchema.safeParse('not-a-uuid').success, false);
  assert.equal(
    idempotencyKeySchema.safeParse('2ac92f72-2994-4aeb-93b0-f8455fa53d22').success,
    true,
  );
});

test('order tracking validates the order number and Sri Lankan phone without accepting extra data', () => {
  const result = trackOrderRequestSchema.safeParse({
    orderNumber: ' tfs-m8xyz-4a9b2c7d ',
    phone: '077 123 4567',
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.orderNumber, 'TFS-M8XYZ-4A9B2C7D');
    assert.equal(result.data.phone, '0771234567');
  }
  assert.equal(
    trackOrderRequestSchema.safeParse({
      orderNumber: 'TFS-invalid-order',
      phone: '0771234567',
    }).success,
    false,
  );
  assert.equal(
    trackOrderRequestSchema.safeParse({
      orderNumber: 'TFS-M8XYZ-4A9B2C7D',
      phone: '0771234567',
      email: 'not-needed@example.com',
    }).success,
    false,
  );
});

test('order tracking matches equivalent local and international mobile formats', () => {
  assert.equal(phoneNumbersMatch('+94 77-123-4567', '0771234567'), true);
  assert.equal(phoneNumbersMatch('0771234567', '+94 77 123 4568'), false);
});

test('checkout idempotency fingerprints are stable for equivalent item ordering', () => {
  const first = createOrderRequestSchema.parse(validOrder);
  const reordered = createOrderRequestSchema.parse({
    ...validOrder,
    items: [
      { variantId: '507f1f77bcf86cd799439012', quantity: 2 },
      { variantId: '507f1f77bcf86cd799439011', quantity: 1 },
    ],
  });
  const firstReordered = createOrderRequestSchema.parse({
    ...validOrder,
    items: [...validOrder.items].reverse(),
  });

  assert.equal(createOrderRequestHash(first, '507f1f77bcf86cd799439099'), createOrderRequestHash(
    createOrderRequestSchema.parse(validOrder),
    '507f1f77bcf86cd799439099',
  ));
  assert.notEqual(
    createOrderRequestHash(first, '507f1f77bcf86cd799439099'),
    createOrderRequestHash(reordered, '507f1f77bcf86cd799439099'),
  );
  assert.equal(
    createOrderRequestHash(firstReordered, '507f1f77bcf86cd799439099'),
    createOrderRequestHash(first, '507f1f77bcf86cd799439099'),
  );
});

test('createOrderRequestWithPaymentSchema keeps email optional for COD and requires valid email for PayHere', () => {
  const { email: _omitted, ...customerWithoutEmail } = validOrder.customer;
  const tooLongEmail = `${'a'.repeat(243)}@example.com`;
  assert.equal(tooLongEmail.length, 255);

  const codOmitted = createOrderRequestWithPaymentSchema.safeParse({
    ...validOrder,
    customer: customerWithoutEmail,
    paymentMethod: 'cash-on-delivery',
  });
  assert.equal(codOmitted.success, true);
  if (codOmitted.success) {
    assert.equal(codOmitted.data.customer.email, undefined);
  }

  const codEmpty = createOrderRequestWithPaymentSchema.safeParse({
    ...validOrder,
    customer: { ...validOrder.customer, email: '' },
    paymentMethod: 'cash-on-delivery',
  });
  assert.equal(codEmpty.success, true);
  if (codEmpty.success) {
    assert.equal(codEmpty.data.customer.email, undefined);
  }

  const codValid = createOrderRequestWithPaymentSchema.safeParse({
    ...validOrder,
    paymentMethod: 'cash-on-delivery',
  });
  assert.equal(codValid.success, true);
  if (codValid.success) {
    assert.equal(codValid.data.customer.email, 'customer@example.com');
  }

  const payHereOmitted = createOrderRequestWithPaymentSchema.safeParse({
    ...validOrder,
    customer: customerWithoutEmail,
    paymentMethod: 'payhere',
  });
  assert.equal(payHereOmitted.success, false);
  if (!payHereOmitted.success) {
    assert.deepEqual(payHereOmitted.error.issues[0]?.path, ['customer', 'email']);
  }

  const payHereEmpty = createOrderRequestWithPaymentSchema.safeParse({
    ...validOrder,
    customer: { ...validOrder.customer, email: '' },
    paymentMethod: 'payhere',
  });
  assert.equal(payHereEmpty.success, false);
  if (!payHereEmpty.success) {
    assert.deepEqual(payHereEmpty.error.issues[0]?.path, ['customer', 'email']);
  }

  const payHereValid = createOrderRequestWithPaymentSchema.safeParse({
    ...validOrder,
    paymentMethod: 'payhere',
  });
  assert.equal(payHereValid.success, true);
  if (payHereValid.success) {
    assert.equal(payHereValid.data.customer.email, 'customer@example.com');
  }

  const payHereInvalid = createOrderRequestWithPaymentSchema.safeParse({
    ...validOrder,
    customer: { ...validOrder.customer, email: 'not-an-email' },
    paymentMethod: 'payhere',
  });
  assert.equal(payHereInvalid.success, false);

  const payHereTooLong = createOrderRequestWithPaymentSchema.safeParse({
    ...validOrder,
    customer: { ...validOrder.customer, email: tooLongEmail },
    paymentMethod: 'payhere',
  });
  assert.equal(payHereTooLong.success, false);
});

