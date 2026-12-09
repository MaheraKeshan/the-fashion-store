import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createServer } from 'node:http';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createClient } from 'redis';
import { Category } from '../src/models/category.js';
import { Order } from '../src/models/order.js';
import { Product } from '../src/models/product.js';
import { ProductVariant } from '../src/models/product-variant.js';
import { StoreSettings } from '../src/models/store-settings.js';

process.env.NODE_ENV = 'test';
process.env.PAYHERE_MERCHANT_ID = '1234567';
process.env.PAYHERE_MERCHANT_SECRET = 'route-test-secret';

const rateLimitRedis = await import('../src/config/rate-limit-store.js');
await rateLimitRedis.connectRateLimitRedis();
const [{ app }, { env }] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
]);

const TEST_CHECKOUT_PREFIX_PATTERN =
  /^the-fashion-store:rate-limit:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:checkout:$/i;

async function trackTestCheckoutKeys(): Promise<() => Promise<void>> {
  if (!env.RATE_LIMIT_REDIS_URL) {
    return async () => {};
  }

  const checkoutStore = rateLimitRedis.createRateLimitStore('checkout') as
    | { prefix?: string }
    | undefined;
  const prefix = checkoutStore?.prefix;
  if (!prefix || !TEST_CHECKOUT_PREFIX_PATTERN.test(prefix)) {
    throw new Error(`Unexpected test checkout rate-limit prefix: ${String(prefix)}`);
  }

  const keyPattern = `${prefix}*`;
  const client = createClient({ url: env.RATE_LIMIT_REDIS_URL });
  let baselineKeys: Set<string>;
  try {
    await client.connect();
    baselineKeys = new Set(await client.keys(keyPattern));
  } catch (error) {
    if (client.isOpen) {
      await client.quit();
    }
    throw error;
  }

  return async () => {
    try {
      if (client.isOpen) {
        const currentKeys = await client.keys(keyPattern);
        const createdKeys = currentKeys.filter((key) => !baselineKeys.has(key));
        if (createdKeys.length > 0) {
          await client.del(createdKeys);
        }
      }
    } finally {
      if (client.isOpen) {
        await client.quit();
      }
    }
  };
}

test('PayHere routes are registered when the API starts', async () => {
  let cleanupTestCheckoutKeys: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof createServer> | undefined;

  try {
    cleanupTestCheckoutKeys = await trackTestCheckoutKeys();
    server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject);
      server!.listen(0, '127.0.0.1', resolve);
    });

    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const root = await fetch(`${baseUrl}/`, {
      headers: { 'X-Request-Id': 'client-controlled-value' },
    });
    assert.equal(root.status, 200);
    assert.match(root.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/i);
    assert.notEqual(root.headers.get('x-request-id'), 'client-controlled-value');
    assert.deepEqual(await root.json(), {
      service: 'the-fashion-store-api',
      message: 'This is the API server, not the storefront.',
      health: '/api/v1/health',
      readiness: '/api/v1/health/ready',
    });

    const readiness = await fetch(`${baseUrl}/api/v1/health/ready`);
    assert.equal(readiness.status, 503);
    assert.deepEqual(await readiness.json(), {
      status: 'not_ready',
      database: 'disconnected',
      rateLimiter: 'ready',
    });

    const notification = await fetch(`${baseUrl}/api/v1/payments/payhere/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(notification.status, 400);
    assert.equal(await notification.text(), 'INVALID');

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const checkout = await fetch(`${baseUrl}/api/v1/orders/payhere/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: new URL(env.CLIENT_URL).origin,
        },
        body: '{}',
      });
      assert.equal(checkout.status, 400);
      assert.match((await checkout.json()).message, /Invalid PayHere checkout request/);
    }

    const limitedCheckout = await fetch(`${baseUrl}/api/v1/orders/payhere/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: new URL(env.CLIENT_URL).origin,
      },
      body: '{}',
    });
    assert.equal(limitedCheckout.status, 429);
  } finally {
    await cleanupTestCheckoutKeys?.();
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server!.close((error) => (error ? reject(error) : resolve()));
      });
    }
    await rateLimitRedis.disconnectRateLimitRedis();
  }
});

test(
  'Redis rate limits are shared across separate API instances',
  { skip: !env.RATE_LIMIT_REDIS_URL },
  async () => {
    await rateLimitRedis.connectRateLimitRedis();

    const createInstance = () => {
      const instance = express();
      instance.get(
        '/limited',
        rateLimit({
          store: rateLimitRedis.createRateLimitStore('cross-instance-checkout'),
          windowMs: 60_000,
          limit: 1,
          passOnStoreError: false,
          standardHeaders: true,
          legacyHeaders: false,
        }),
        (_request, response) => response.sendStatus(204),
      );
      return createServer(instance);
    };

    const servers = [createInstance(), createInstance()];
    const addresses: string[] = [];

    try {
      for (const server of servers) {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, '127.0.0.1', resolve);
        });

        const address = server.address();
        assert.ok(address && typeof address !== 'string');
        addresses.push(`http://127.0.0.1:${address.port}`);
      }

      assert.equal((await fetch(`${addresses[0]}/limited`)).status, 204);
      assert.equal((await fetch(`${addresses[1]}/limited`)).status, 429);
    } finally {
      await Promise.all(
        servers.map(
          (server) =>
            new Promise<void>((resolve, reject) => {
              if (!server.listening) {
                resolve();
                return;
              }
              server.close((error) => (error ? reject(error) : resolve()));
            }),
        ),
      );
      await rateLimitRedis.disconnectRateLimitRedis();
    }
  },
);

test('PayHere notification route handles form-urlencoded payloads and rejects malformed input', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-route-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_route',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Order.syncIndexes();

    const orderNumber = 'TFS-PH-ROUTE-01';
    const order = await Order.create({
      orderNumber,
      idempotencyKey: randomUUID(),
      customer: { name: 'Route Test', phone: '0771234567', email: 'route@example.com' },
      deliveryAddress: { line1: '12 Route Road', area: 'Colombo 03' },
      items: [
        {
          variantId: new mongoose.Types.ObjectId(),
          productName: 'Route Product',
          productSlug: 'route-product',
          sku: 'ROUTE-001',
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

    const merchantId = env.PAYHERE_MERCHANT_ID!;
    const merchantSecret = env.PAYHERE_MERCHANT_SECRET!;
    const secretHash = createHash('md5').update(merchantSecret).digest('hex').toUpperCase();
    const md5sig = createHash('md5')
      .update(`${merchantId}${orderNumber}1850.00LKR2${secretHash}`)
      .digest('hex')
      .toUpperCase();

    // Malformed signature
    const malformedSigResponse = await fetch(`${baseUrl}/api/v1/payments/payhere/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        merchant_id: merchantId,
        order_id: orderNumber,
        payhere_amount: '1850.00',
        payhere_currency: 'LKR',
        status_code: '2',
        md5sig: 'not-a-32-char-hex-md5',
      }),
    });
    assert.equal(malformedSigResponse.status, 400);
    assert.equal(await malformedSigResponse.text(), 'INVALID');

    // Invalid status code
    const invalidStatusResponse = await fetch(`${baseUrl}/api/v1/payments/payhere/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        merchant_id: merchantId,
        order_id: orderNumber,
        payhere_amount: '1850.00',
        payhere_currency: 'LKR',
        status_code: '99',
        md5sig,
      }),
    });
    assert.equal(invalidStatusResponse.status, 400);
    assert.equal(await invalidStatusResponse.text(), 'INVALID');

    // Missing required field (order_id)
    const missingFieldResponse = await fetch(`${baseUrl}/api/v1/payments/payhere/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        merchant_id: merchantId,
        payhere_amount: '1850.00',
        payhere_currency: 'LKR',
        status_code: '2',
        md5sig,
      }),
    });
    assert.equal(missingFieldResponse.status, 400);
    assert.equal(await missingFieldResponse.text(), 'INVALID');

    // Missing md5sig in form-urlencoded notification
    const missingSigResponse = await fetch(`${baseUrl}/api/v1/payments/payhere/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        merchant_id: merchantId,
        order_id: orderNumber,
        payhere_amount: '1850.00',
        payhere_currency: 'LKR',
        status_code: '2',
      }),
    });
    assert.equal(missingSigResponse.status, 400);
    assert.equal(await missingSigResponse.text(), 'INVALID');

    const unchangedOrder = await Order.findById(order._id).lean().exec();
    assert.equal(unchangedOrder?.paymentStatus, 'unpaid');
    assert.equal(unchangedOrder?.paymentReference, undefined);

    // Valid form-urlencoded PayHere notification (with extra gateway fields)
    const validResponse = await fetch(`${baseUrl}/api/v1/payments/payhere/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        merchant_id: merchantId,
        order_id: orderNumber,
        payhere_amount: '1850.00',
        payhere_currency: 'LKR',
        status_code: '2',
        md5sig,
        payment_id: 'PAYHERE-FORM-001',
        method: 'VISA',
        status_message: 'Successfully received the payment',
      }),
    });
    assert.equal(validResponse.status, 200);
    assert.equal(await validResponse.text(), 'OK');

    const paidOrder = await Order.findById(order._id).lean().exec();
    assert.equal(paidOrder?.paymentStatus, 'paid');
    assert.equal(paidOrder?.paymentReference, 'PAYHERE-FORM-001');
    assert.ok(paidOrder?.paymentPaidAt instanceof Date);
  } finally {
    await mongoose.disconnect();
    await replSet?.stop();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test('PayHere checkout endpoint creates an order and signed checkout payload with a connected database', async (context) => {
  let replSet: MongoMemoryReplSet | undefined;

  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name: 'payhere-checkout-route-rs' },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }

  let cleanupTestCheckoutKeys: (() => Promise<void>) | undefined;
  let rateLimitConnected = false;
  let server: ReturnType<typeof createServer> | undefined;

  try {
    cleanupTestCheckoutKeys = await trackTestCheckoutKeys();
    await rateLimitRedis.connectRateLimitRedis();
    rateLimitConnected = true;

    server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject);
      server!.listen(0, '127.0.0.1', resolve);
    });

    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    await mongoose.connect(replSet.getUri(), {
      dbName: 'fashion_store_payhere_checkout_route',
      serverSelectionTimeoutMS: 5000,
    });
    await mongoose.connection.db?.dropDatabase();
    await Promise.all([
      Order.syncIndexes(),
      Category.syncIndexes(),
      Product.syncIndexes(),
      ProductVariant.syncIndexes(),
      StoreSettings.syncIndexes(),
    ]);

    await StoreSettings.create({
      storeKey: 'default',
      currency: 'LKR',
      deliveryPricingMethod: 'flat',
      deliveryFeeLkr: 350,
      coveredAreas: ['Colombo 03'],
      deliveryConfirmed: true,
    });

    const category = await Category.create({
      name: 'Checkout Route',
      slug: 'checkout-route',
      isActive: true,
    });
    const product = await Product.create({
      name: 'Checkout Route Shirt',
      slug: 'checkout-route-shirt',
      description: 'PayHere checkout route test product',
      categoryId: category._id,
      gender: 'unisex',
      isActive: true,
    });
    const variant = await ProductVariant.create({
      productId: product._id,
      sku: 'PH-ROUTE-CHK-01',
      size: 'M',
      color: 'Ivory',
      price: 2500,
      stockQuantity: 3,
      isActive: true,
    });

    const response = await fetch(`${baseUrl}/api/v1/orders/payhere/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: new URL(env.CLIENT_URL).origin,
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify({
        customer: {
          name: 'Checkout Route Customer',
          phone: '0771234567',
          email: 'checkout-route@example.com',
        },
        deliveryAddress: {
          line1: '12 Checkout Road',
          area: 'Colombo 03',
        },
        items: [{ variantId: variant._id.toString(), quantity: 2 }],
        paymentMethod: 'payhere',
      }),
    });

    assert.equal(response.status, 201);
    const payload = (await response.json()) as {
      success: boolean;
      data: {
        order: {
          orderNumber: string;
          paymentMethod: string;
          paymentStatus: string;
          subtotalLkr: number;
          deliveryFeeLkr: number;
          totalLkr: number;
        };
        checkout: {
          actionUrl: string;
          fields: Record<string, string>;
        };
      };
    };

    assert.equal(payload.success, true);
    assert.equal(payload.data.order.paymentMethod, 'payhere');
    assert.equal(payload.data.order.paymentStatus, 'unpaid');
    assert.equal(payload.data.order.subtotalLkr, 5000);
    assert.equal(payload.data.order.deliveryFeeLkr, 350);
    assert.equal(payload.data.order.totalLkr, 5350);
    assert.equal(payload.data.checkout.actionUrl, 'https://sandbox.payhere.lk/pay/checkout');
    assert.equal(payload.data.checkout.fields.order_id, payload.data.order.orderNumber);
    assert.equal(payload.data.checkout.fields.amount, '5350.00');
    assert.equal(payload.data.checkout.fields.currency, 'LKR');
    assert.equal(payload.data.checkout.fields.email, 'checkout-route@example.com');
    assert.match(payload.data.checkout.fields.hash ?? '', /^[A-F\d]{32}$/);

    const updatedVariant = await ProductVariant.findById(variant._id).lean().exec();
    assert.equal(updatedVariant?.stockQuantity, 1);
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await replSet?.stop();
    await cleanupTestCheckoutKeys?.();
    if (rateLimitConnected) {
      await rateLimitRedis.disconnectRateLimitRedis();
    }
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server!.close((error) => (error ? reject(error) : resolve()));
      });
    }
  }
});
