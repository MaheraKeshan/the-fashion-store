import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AdminAuditEvent } from '../src/models/admin-audit-event.js';
import { Order } from '../src/models/order.js';
import { ProductVariant } from '../src/models/product-variant.js';

process.env.NODE_ENV = 'test';
process.env.PAYHERE_MERCHANT_ID = '1234567';
process.env.PAYHERE_MERCHANT_SECRET = 'integration-secret';

const { reconcilePayHereNotification } = await import('../src/services/payhere.service.js');
const { cancelAdminOrder } = await import('../src/services/admin-order.service.js');
const { ProductServiceError } = await import('../src/services/product.service.js');

const merchantId = process.env.PAYHERE_MERCHANT_ID;
const merchantSecret = process.env.PAYHERE_MERCHANT_SECRET;

function createNotification(
  statusCode: '2' | '0' | '-1' | '-2' | '-3',
  orderNumber: string,
  paymentId = 'PAYHERE-REFERENCE-001',
) {
  const amount = '1850.00';
  const currency = 'LKR';
  const secretHash = createHash('md5').update(merchantSecret!).digest('hex').toUpperCase();
  const signature = createHash('md5')
    .update(`${merchantId}${orderNumber}${amount}${currency}${statusCode}${secretHash}`)
    .digest('hex')
    .toUpperCase();
  return {
    merchant_id: merchantId!,
    order_id: orderNumber,
    payhere_amount: amount,
    payhere_currency: currency,
    status_code: statusCode,
    md5sig: signature,
    payment_id: paymentId,
  };
}

test('PayHere notifications validate amounts and apply monotonic, idempotent payment transitions', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-integration-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  try {
    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_integration',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Order.syncIndexes();

    const orderNumber = 'TFS-PAYHERE-INTEGRATION';
    const order = await Order.create({
      orderNumber,
      idempotencyKey: '2ac92f72-2994-4aeb-93b0-f8455fa53d30',
      customer: { name: 'Payment Test', phone: '0771234567' },
      deliveryAddress: { line1: '12 Test Road', area: 'Colombo 03' },
      items: [
        {
          variantId: new mongoose.Types.ObjectId(),
          productName: 'Test Product',
          productSlug: 'test-product',
          sku: 'TEST-001',
          size: 'M',
          color: 'Black',
          quantity: 1,
          unitPriceLkr: 1500,
          lineTotalLkr: 1500,
        },
      ],
      currency: 'LKR',
      subtotalLkr: 1500,
      deliveryFeeLkr: 350,
      totalLkr: 1850,
      paymentMethod: 'payhere',
      paymentStatus: 'unpaid',
      status: 'pending',
    });

    await assert.rejects(
      reconcilePayHereNotification(createNotification('-3', orderNumber, 'PAYHERE-CB-000')),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 409 &&
        /unpaid PayHere order cannot be marked chargeback/i.test(error.message),
    );
    const unpaidOrder = await Order.findById(order._id).lean().exec();
    assert.equal(unpaidOrder?.paymentStatus, 'unpaid');
    assert.equal(unpaidOrder?.chargebackAt, undefined);
    assert.equal(unpaidOrder?.chargebackReference, undefined);

    const paidNotification = createNotification('2', orderNumber, 'PAYHERE-REFERENCE-001');
    const paidAt = new Date();
    await reconcilePayHereNotification(paidNotification);
    const paidOrder = await Order.findById(order._id).lean().exec();
    assert.equal(paidOrder?.paymentStatus, 'paid');
    assert.equal(paidOrder?.paymentReference, 'PAYHERE-REFERENCE-001');
    assert.ok(paidOrder?.paymentPaidAt && paidOrder.paymentPaidAt >= paidAt);

    await reconcilePayHereNotification(paidNotification);
    assert.equal((await Order.findById(order._id).lean().exec())?.paymentStatus, 'paid');

    const chargebackStartedAt = new Date();
    await reconcilePayHereNotification(createNotification('-3', orderNumber, 'PAYHERE-CB-001'));
    const chargebackOrder = await Order.findById(order._id).lean().exec();
    assert.equal(chargebackOrder?.paymentStatus, 'chargeback');
    assert.equal(chargebackOrder?.paymentReference, 'PAYHERE-REFERENCE-001');
    assert.equal(chargebackOrder?.paymentPaidAt?.getTime(), paidOrder?.paymentPaidAt?.getTime());
    assert.equal(chargebackOrder?.chargebackReference, 'PAYHERE-CB-001');
    assert.ok(chargebackOrder?.chargebackAt && chargebackOrder.chargebackAt >= chargebackStartedAt);

    // Duplicate chargeback notification is idempotent and preserves original metadata
    await reconcilePayHereNotification(createNotification('-3', orderNumber, 'PAYHERE-CB-002'));
    const duplicateChargebackOrder = await Order.findById(order._id).lean().exec();
    assert.equal(duplicateChargebackOrder?.paymentStatus, 'chargeback');
    assert.equal(duplicateChargebackOrder?.chargebackReference, 'PAYHERE-CB-001');
    assert.equal(
      duplicateChargebackOrder?.chargebackAt?.getTime(),
      chargebackOrder?.chargebackAt?.getTime(),
    );

    await assert.rejects(
      reconcilePayHereNotification(paidNotification),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 409 &&
        /chargeback PayHere payment cannot be marked paid/i.test(error.message),
    );
    assert.equal((await Order.findById(order._id).lean().exec())?.paymentStatus, 'chargeback');
  } finally {
    await mongoose.disconnect();
    await replSet?.stop();
  }
});

test('PayHere reconciliation rejects cancelled orders and avoids race inconsistencies with admin cancellation', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-cancel-race-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  const actorUserId = new mongoose.Types.ObjectId().toString();
  const buildOrderDoc = (
    orderNumber: string,
    variantId: mongoose.Types.ObjectId,
    overrides: Partial<{ status: string; paymentStatus: string }> = {},
  ) => ({
    orderNumber,
    idempotencyKey: randomUUID(),
    customer: { name: 'Race Test', phone: '0771234567', email: 'race@example.com' },
    deliveryAddress: { line1: '12 Race Road', area: 'Colombo 03' },
    items: [
      {
        variantId,
        productName: 'Race Product',
        productSlug: 'race-product',
        sku: `RACE-${orderNumber}`,
        size: 'M',
        color: 'Black',
        quantity: 2,
        unitPriceLkr: 750,
        lineTotalLkr: 1500,
      },
    ],
    currency: 'LKR',
    subtotalLkr: 1500,
    deliveryFeeLkr: 350,
    totalLkr: 1850,
    paymentMethod: 'payhere',
    paymentStatus: overrides.paymentStatus ?? 'unpaid',
    status: overrides.status ?? 'pending',
  });

  try {
    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_cancel_race',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Promise.all([
      Order.syncIndexes(),
      ProductVariant.syncIndexes(),
      AdminAuditEvent.syncIndexes(),
    ]);

    const productId = new mongoose.Types.ObjectId();

    // 1. Confirmed order is marked paid by a successful notification
    const confirmedVariant = await ProductVariant.create({
      productId,
      sku: 'RACE-CONFIRMED-01',
      size: 'M',
      color: 'Navy',
      price: 750,
      stockQuantity: 5,
      isActive: true,
    });
    const confirmedOrder = await Order.create(
      buildOrderDoc('TFS-PH-CONFIRMED', confirmedVariant._id, { status: 'confirmed' }),
    );
    await reconcilePayHereNotification(createNotification('2', confirmedOrder.orderNumber));
    const confirmedAfter = await Order.findById(confirmedOrder._id).lean().exec();
    assert.equal(confirmedAfter?.paymentStatus, 'paid');

    // 2. Cancelled order is NOT marked paid by a delayed notification
    const cancelledVariant = await ProductVariant.create({
      productId,
      sku: 'RACE-CANCELLED-01',
      size: 'L',
      color: 'Olive',
      price: 750,
      stockQuantity: 4,
      isActive: true,
    });
    const cancelledOrder = await Order.create(
      buildOrderDoc('TFS-PH-CANCELLED', cancelledVariant._id, { status: 'pending' }),
    );
    await cancelAdminOrder(cancelledOrder.orderNumber, 'Customer requested cancellation', actorUserId);
    const variantAfterCancel = await ProductVariant.findById(cancelledVariant._id).lean().exec();
    assert.equal(variantAfterCancel?.stockQuantity, 6);

    await assert.rejects(
      reconcilePayHereNotification(createNotification('2', cancelledOrder.orderNumber)),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 409 &&
        /cancelled PayHere order cannot be marked paid/i.test(error.message),
    );
    const cancelledAfterNotify = await Order.findById(cancelledOrder._id).lean().exec();
    assert.equal(cancelledAfterNotify?.status, 'cancelled');
    assert.equal(cancelledAfterNotify?.paymentStatus, 'unpaid');
    assert.equal(cancelledAfterNotify?.paymentPaidAt, undefined);
    assert.equal(cancelledAfterNotify?.paymentReference, undefined);

    // 3. Cancellation after accepted payment does not restore stock or cancel the order
    const paidVariant = await ProductVariant.create({
      productId,
      sku: 'RACE-PAID-01',
      size: 'S',
      color: 'Ivory',
      price: 750,
      stockQuantity: 3,
      isActive: true,
    });
    const paidOrder = await Order.create(
      buildOrderDoc('TFS-PH-PAID', paidVariant._id, { status: 'pending' }),
    );
    await reconcilePayHereNotification(createNotification('2', paidOrder.orderNumber));
    await assert.rejects(
      cancelAdminOrder(paidOrder.orderNumber, 'Too late', actorUserId),
      (error: unknown) => error instanceof ProductServiceError && error.statusCode === 409,
    );
    const paidAfterCancelAttempt = await Order.findById(paidOrder._id).lean().exec();
    const paidVariantAfter = await ProductVariant.findById(paidVariant._id).lean().exec();
    assert.equal(paidAfterCancelAttempt?.status, 'pending');
    assert.equal(paidAfterCancelAttempt?.paymentStatus, 'paid');
    assert.equal(paidVariantAfter?.stockQuantity, 3);
    assert.equal(
      await AdminAuditEvent.countDocuments({
        resourceType: 'order',
        resourceId: paidOrder.orderNumber,
        action: 'order.cancelled',
      }),
      0,
    );

    // 4. Concurrent cancellation and successful PayHere notification across multiple rounds
    for (let round = 0; round < 5; round += 1) {
      const initialStock = 10;
      const raceVariant = await ProductVariant.create({
        productId,
        sku: `RACE-CONCURRENT-${round}`,
        size: 'XL',
        color: `Color-${round}`,
        price: 750,
        stockQuantity: initialStock,
        isActive: true,
      });
      const raceOrderNumber = `TFS-PH-RACE-${round}`;
      await Order.create(buildOrderDoc(raceOrderNumber, raceVariant._id, { status: 'pending' }));

      const [cancelResult, notifyResult] = await Promise.allSettled([
        cancelAdminOrder(raceOrderNumber, 'Concurrent cancellation', actorUserId),
        reconcilePayHereNotification(createNotification('2', raceOrderNumber)),
      ]);

      const fulfilledCount =
        (cancelResult.status === 'fulfilled' ? 1 : 0) +
        (notifyResult.status === 'fulfilled' ? 1 : 0);
      assert.equal(fulfilledCount, 1, `Round ${round}: exactly one operation must succeed`);

      const finalOrder = await Order.findOne({ orderNumber: raceOrderNumber }).lean().exec();
      const finalVariant = await ProductVariant.findById(raceVariant._id).lean().exec();
      const cancelAuditCount = await AdminAuditEvent.countDocuments({
        resourceType: 'order',
        resourceId: raceOrderNumber,
        action: 'order.cancelled',
      });

      if (cancelResult.status === 'fulfilled') {
        assert.equal(notifyResult.status, 'rejected');
        assert.equal(finalOrder?.status, 'cancelled');
        assert.equal(finalOrder?.paymentStatus, 'unpaid');
        assert.equal(finalVariant?.stockQuantity, initialStock + 2);
        assert.equal(cancelAuditCount, 1);
      } else {
        assert.equal(notifyResult.status, 'fulfilled');
        assert.equal(finalOrder?.status, 'pending');
        assert.equal(finalOrder?.paymentStatus, 'paid');
        assert.equal(finalVariant?.stockQuantity, initialStock);
        assert.equal(cancelAuditCount, 0);
      }
    }
  } finally {
    await mongoose.disconnect();
    await replSet?.stop();
  }
});

test('Concurrent duplicate PayHere chargeback notifications are idempotent and preserve metadata', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-concurrent-cb-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  try {
    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_concurrent_cb',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Order.syncIndexes();

    const orderNumber = 'TFS-PH-CONCURRENT-CB';
    const order = await Order.create({
      orderNumber,
      idempotencyKey: randomUUID(),
      customer: { name: 'Chargeback Race', phone: '0771234567', email: 'cb@example.com' },
      deliveryAddress: { line1: '12 Race Road', area: 'Colombo 03' },
      items: [
        {
          variantId: new mongoose.Types.ObjectId(),
          productName: 'Concurrent CB Product',
          productSlug: 'concurrent-cb-product',
          sku: 'CB-RACE-001',
          size: 'M',
          color: 'Black',
          quantity: 1,
          unitPriceLkr: 1500,
          lineTotalLkr: 1500,
        },
      ],
      currency: 'LKR',
      subtotalLkr: 1500,
      deliveryFeeLkr: 350,
      totalLkr: 1850,
      paymentMethod: 'payhere',
      paymentStatus: 'unpaid',
      status: 'pending',
    });

    await reconcilePayHereNotification(
      createNotification('2', orderNumber, 'PAYHERE-ORIG-PAY-001'),
    );
    const paidOrder = await Order.findById(order._id).lean().exec();
    assert.equal(paidOrder?.paymentStatus, 'paid');
    assert.equal(paidOrder?.paymentReference, 'PAYHERE-ORIG-PAY-001');
    assert.ok(paidOrder?.paymentPaidAt);

    const [firstResult, secondResult] = await Promise.allSettled([
      reconcilePayHereNotification(createNotification('-3', orderNumber, 'PAYHERE-CB-CONCURRENT-A')),
      reconcilePayHereNotification(createNotification('-3', orderNumber, 'PAYHERE-CB-CONCURRENT-B')),
    ]);

    assert.equal(firstResult.status, 'fulfilled');
    assert.equal(secondResult.status, 'fulfilled');
    assert.deepEqual(firstResult.value, { reconciled: true });
    assert.deepEqual(secondResult.value, { reconciled: true });

    const afterConcurrent = await Order.findById(order._id).lean().exec();
    assert.equal(afterConcurrent?.paymentStatus, 'chargeback');
    assert.ok(afterConcurrent?.chargebackAt instanceof Date);
    assert.ok(
      afterConcurrent?.chargebackReference === 'PAYHERE-CB-CONCURRENT-A' ||
        afterConcurrent?.chargebackReference === 'PAYHERE-CB-CONCURRENT-B',
    );
    assert.equal(afterConcurrent?.paymentReference, 'PAYHERE-ORIG-PAY-001');
    assert.equal(afterConcurrent?.paymentPaidAt?.getTime(), paidOrder.paymentPaidAt.getTime());

    // Confirm subsequent duplicate does not alter the winning chargeback metadata
    await reconcilePayHereNotification(
      createNotification('-3', orderNumber, 'PAYHERE-CB-CONCURRENT-C'),
    );
    const afterFollowUp = await Order.findById(order._id).lean().exec();
    assert.equal(afterFollowUp?.paymentStatus, 'chargeback');
    assert.equal(afterFollowUp?.chargebackReference, afterConcurrent.chargebackReference);
    assert.equal(afterFollowUp?.chargebackAt?.getTime(), afterConcurrent.chargebackAt?.getTime());
    assert.equal(afterFollowUp?.paymentReference, 'PAYHERE-ORIG-PAY-001');
    assert.equal(afterFollowUp?.paymentPaidAt?.getTime(), paidOrder.paymentPaidAt.getTime());
  } finally {
    await mongoose.disconnect();
    await replSet?.stop();
  }
});

test('PayHere reconciliation rejects invalid merchant, signature, amount, currency, and unknown orders without modifying data', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-security-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  try {
    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_security',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Order.syncIndexes();

    const orderNumber = 'TFS-PH-SECURITY-01';
    const order = await Order.create({
      orderNumber,
      idempotencyKey: randomUUID(),
      customer: { name: 'Security Test', phone: '0771234567', email: 'sec@example.com' },
      deliveryAddress: { line1: '12 Security Road', area: 'Colombo 03' },
      items: [
        {
          variantId: new mongoose.Types.ObjectId(),
          productName: 'Security Product',
          productSlug: 'security-product',
          sku: 'SEC-001',
          size: 'M',
          color: 'Black',
          quantity: 1,
          unitPriceLkr: 1500,
          lineTotalLkr: 1500,
        },
      ],
      currency: 'LKR',
      subtotalLkr: 1500,
      deliveryFeeLkr: 350,
      totalLkr: 1850,
      paymentMethod: 'payhere',
      paymentStatus: 'unpaid',
      status: 'pending',
    });

    const sign = (overrides: Partial<ReturnType<typeof createNotification>> = {}) => {
      const base = createNotification('2', orderNumber, 'PAYHERE-SEC-001');
      const payload = { ...base, ...overrides };
      const secretHash = createHash('md5').update(merchantSecret!).digest('hex').toUpperCase();
      payload.md5sig = createHash('md5')
        .update(
          `${payload.merchant_id}${payload.order_id}${payload.payhere_amount}${payload.payhere_currency}${payload.status_code}${secretHash}`,
        )
        .digest('hex')
        .toUpperCase();
      return payload;
    };

    const assertOrderUnchanged = async () => {
      const current = await Order.findById(order._id).lean().exec();
      assert.equal(current?.paymentStatus, 'unpaid');
      assert.equal(current?.paymentPaidAt, undefined);
      assert.equal(current?.paymentReference, undefined);
      assert.equal(current?.chargebackAt, undefined);
      assert.equal(current?.chargebackReference, undefined);
    };

    // Incorrect merchant ID
    await assert.rejects(
      reconcilePayHereNotification(sign({ merchant_id: '9999999' })),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 400 &&
        /Invalid PayHere merchant/.test(error.message),
    );
    await assertOrderUnchanged();

    // Incorrect MD5 signature
    await assert.rejects(
      reconcilePayHereNotification({
        ...createNotification('2', orderNumber),
        md5sig: '0'.repeat(32),
      }),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 400 &&
        /Invalid PayHere notification signature/.test(error.message),
    );
    await assertOrderUnchanged();

    // Incorrect payment amount
    await assert.rejects(
      reconcilePayHereNotification(sign({ payhere_amount: '1851.00' })),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 409 &&
        /amount or currency is invalid/.test(error.message),
    );
    await assertOrderUnchanged();

    // Incorrect currency
    await assert.rejects(
      reconcilePayHereNotification(sign({ payhere_currency: 'USD' })),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 409 &&
        /amount or currency is invalid/.test(error.message),
    );
    await assertOrderUnchanged();

    // Unknown order number
    await assert.rejects(
      reconcilePayHereNotification(sign({ order_id: 'TFS-UNKNOWN-99999999' })),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 404 &&
        /could not be found/.test(error.message),
    );
    await assertOrderUnchanged();
  } finally {
    await mongoose.disconnect();
    await replSet?.stop();
  }
});

test('Concurrent duplicate PayHere success notifications are idempotent and preserve metadata', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-concurrent-paid-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  try {
    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_concurrent_paid',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Order.syncIndexes();

    const orderNumber = 'TFS-PH-CONCURRENT-PAID';
    const order = await Order.create({
      orderNumber,
      idempotencyKey: randomUUID(),
      customer: { name: 'Paid Race', phone: '0771234567', email: 'paid-race@example.com' },
      deliveryAddress: { line1: '12 Paid Road', area: 'Colombo 03' },
      items: [
        {
          variantId: new mongoose.Types.ObjectId(),
          productName: 'Concurrent Paid Product',
          productSlug: 'concurrent-paid-product',
          sku: 'PAID-RACE-001',
          size: 'M',
          color: 'Black',
          quantity: 1,
          unitPriceLkr: 1500,
          lineTotalLkr: 1500,
        },
      ],
      currency: 'LKR',
      subtotalLkr: 1500,
      deliveryFeeLkr: 350,
      totalLkr: 1850,
      paymentMethod: 'payhere',
      paymentStatus: 'unpaid',
      status: 'pending',
    });

    const [firstResult, secondResult] = await Promise.allSettled([
      reconcilePayHereNotification(createNotification('2', orderNumber, 'PAYHERE-SUCCESS-A')),
      reconcilePayHereNotification(createNotification('2', orderNumber, 'PAYHERE-SUCCESS-B')),
    ]);

    assert.equal(firstResult.status, 'fulfilled');
    assert.equal(secondResult.status, 'fulfilled');
    assert.deepEqual(firstResult.value, { reconciled: true });
    assert.deepEqual(secondResult.value, { reconciled: true });

    const afterConcurrent = await Order.findById(order._id).lean().exec();
    assert.equal(afterConcurrent?.paymentStatus, 'paid');
    assert.ok(afterConcurrent?.paymentPaidAt instanceof Date);
    assert.ok(
      afterConcurrent?.paymentReference === 'PAYHERE-SUCCESS-A' ||
        afterConcurrent?.paymentReference === 'PAYHERE-SUCCESS-B',
    );

    await reconcilePayHereNotification(
      createNotification('2', orderNumber, 'PAYHERE-SUCCESS-C'),
    );
    const afterFollowUp = await Order.findById(order._id).lean().exec();
    assert.equal(afterFollowUp?.paymentStatus, 'paid');
    assert.equal(afterFollowUp?.paymentReference, afterConcurrent.paymentReference);
    assert.equal(afterFollowUp?.paymentPaidAt?.getTime(), afterConcurrent.paymentPaidAt?.getTime());
  } finally {
    await mongoose.disconnect();
    await replSet?.stop();
  }
});

test('PayHere notification updates only the matching order and leaves other orders untouched', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-isolation-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  try {
    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_isolation',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Order.syncIndexes();

    const makeOrder = (orderNumber: string) => ({
      orderNumber,
      idempotencyKey: randomUUID(),
      customer: { name: 'Isolation Test', phone: '0771234567', email: 'iso@example.com' },
      deliveryAddress: { line1: '12 Isolation Road', area: 'Colombo 03' },
      items: [
        {
          variantId: new mongoose.Types.ObjectId(),
          productName: 'Isolation Product',
          productSlug: 'isolation-product',
          sku: `ISO-${orderNumber}`,
          size: 'M',
          color: 'Black',
          quantity: 1,
          unitPriceLkr: 1500,
          lineTotalLkr: 1500,
        },
      ],
      currency: 'LKR',
      subtotalLkr: 1500,
      deliveryFeeLkr: 350,
      totalLkr: 1850,
      paymentMethod: 'payhere',
      paymentStatus: 'unpaid',
      status: 'pending',
    });

    const orderA = await Order.create(makeOrder('TFS-PH-ISO-A'));
    const orderB = await Order.create(makeOrder('TFS-PH-ISO-B'));

    await reconcilePayHereNotification(
      createNotification('2', orderA.orderNumber, 'PAYHERE-ISO-A-001'),
    );

    const updatedA = await Order.findById(orderA._id).lean().exec();
    const untouchedB = await Order.findById(orderB._id).lean().exec();

    assert.equal(updatedA?.paymentStatus, 'paid');
    assert.equal(updatedA?.paymentReference, 'PAYHERE-ISO-A-001');
    assert.ok(updatedA?.paymentPaidAt instanceof Date);

    assert.equal(untouchedB?.status, 'pending');
    assert.equal(untouchedB?.paymentStatus, 'unpaid');
    assert.equal(untouchedB?.paymentReference, undefined);
    assert.equal(untouchedB?.paymentPaidAt, undefined);
    assert.equal(untouchedB?.chargebackAt, undefined);
    assert.equal(untouchedB?.chargebackReference, undefined);
  } finally {
    await mongoose.disconnect();
    await replSet?.stop();
  }
});

test('PayHere non-terminal notification statuses 0, -1, and -2 leave unpaid orders unchanged', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-nonterminal-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  try {
    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_nonterminal',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Order.syncIndexes();

    const orderNumber = 'TFS-PH-NONTERM-01';
    const order = await Order.create({
      orderNumber,
      idempotencyKey: randomUUID(),
      customer: { name: 'NonTerminal Test', phone: '0771234567', email: 'nt@example.com' },
      deliveryAddress: { line1: '12 NonTerminal Road', area: 'Colombo 03' },
      items: [
        {
          variantId: new mongoose.Types.ObjectId(),
          productName: 'NonTerminal Product',
          productSlug: 'nonterminal-product',
          sku: 'NT-001',
          size: 'M',
          color: 'Black',
          quantity: 1,
          unitPriceLkr: 1500,
          lineTotalLkr: 1500,
        },
      ],
      currency: 'LKR',
      subtotalLkr: 1500,
      deliveryFeeLkr: 350,
      totalLkr: 1850,
      paymentMethod: 'payhere',
      paymentStatus: 'unpaid',
      status: 'pending',
    });

    for (const statusCode of ['0', '-1', '-2'] as const) {
      const result = await reconcilePayHereNotification(
        createNotification(statusCode, orderNumber, `PAYHERE-NT-${statusCode}`),
      );
      assert.deepEqual(result, { reconciled: true });

      const current = await Order.findById(order._id).lean().exec();
      assert.equal(current?.paymentStatus, 'unpaid');
      assert.equal(current?.paymentPaidAt, undefined);
      assert.equal(current?.paymentReference, undefined);
      assert.equal(current?.chargebackAt, undefined);
      assert.equal(current?.chargebackReference, undefined);
    }
  } finally {
    await mongoose.disconnect();
    await replSet?.stop();
  }
});

test('PayHere reconciliation rejects cash-on-delivery orders with 400 without modifying data', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-cod-reject-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  try {
    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_cod_reject',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Order.syncIndexes();

    const orderNumber = 'TFS-COD-REJECT-01';
    const order = await Order.create({
      orderNumber,
      idempotencyKey: randomUUID(),
      customer: { name: 'COD Test', phone: '0771234567' },
      deliveryAddress: { line1: '12 COD Road', area: 'Colombo 03' },
      items: [
        {
          variantId: new mongoose.Types.ObjectId(),
          productName: 'COD Product',
          productSlug: 'cod-product',
          sku: 'COD-001',
          size: 'M',
          color: 'Black',
          quantity: 1,
          unitPriceLkr: 1500,
          lineTotalLkr: 1500,
        },
      ],
      currency: 'LKR',
      subtotalLkr: 1500,
      deliveryFeeLkr: 350,
      totalLkr: 1850,
      paymentMethod: 'cash-on-delivery',
      paymentStatus: 'unpaid',
      status: 'pending',
    });

    await assert.rejects(
      reconcilePayHereNotification(createNotification('2', orderNumber, 'PAYHERE-COD-001')),
      (error: unknown) =>
        error instanceof ProductServiceError &&
        error.statusCode === 400 &&
        /does not use PayHere/.test(error.message),
    );

    const current = await Order.findById(order._id).lean().exec();
    assert.equal(current?.status, 'pending');
    assert.equal(current?.paymentStatus, 'unpaid');
    assert.equal(current?.paymentPaidAt, undefined);
    assert.equal(current?.paymentReference, undefined);
    assert.equal(current?.chargebackAt, undefined);
    assert.equal(current?.chargebackReference, undefined);
  } finally {
    await mongoose.disconnect();
    await replSet?.stop();
  }
});
