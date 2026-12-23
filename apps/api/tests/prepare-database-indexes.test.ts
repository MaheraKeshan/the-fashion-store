import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { AdminInvitation } from '../src/models/admin-invitation.js';
import {
  prepareModelIndexes,
  type IndexPreparableModel,
} from '../scripts/prepare-database-indexes.js';

test('importing prepare-database-indexes registers all expected models without side effects', () => {
  const registered = new Set(mongoose.modelNames());
  for (const expectedModel of [
    'AdminAuditEvent',
    'AdminBootstrapState',
    'AdminInvitation',
    'AdminSession',
    'AdminUser',
    'Category',
    'Collection',
    'CustomerPasswordReset',
    'CustomerSession',
    'Customer',
    'Order',
    'ProductVariant',
    'Product',
    'StoreSettings',
  ]) {
    assert.ok(registered.has(expectedModel), `Expected model ${expectedModel} to be registered`);
  }
  assert.equal(process.exitCode, undefined);

  const invitationIndexes = AdminInvitation.schema.indexes();
  const hasPendingDeliveryIndex = invitationIndexes.some(
    ([fields, options]) =>
      fields.deliveryStatus === 1 &&
      fields.deliveryNextAttemptAt === 1 &&
      fields.deliveryClaimedAt === 1 &&
      (options as { partialFilterExpression?: { status?: string } })?.partialFilterExpression
        ?.status === 'pending',
  );
  assert.equal(hasPendingDeliveryIndex, true);
});

test('prepareModelIndexes awaits void createIndexes() in Mongoose 8 and logs progress', async () => {
  const calls: string[] = [];
  const logs: string[] = [];

  const fakeModels: IndexPreparableModel[] = [
    {
      modelName: 'AdminUser',
      collection: { collectionName: 'admin_users' },
      createIndexes: async () => {
        await Promise.resolve();
        calls.push('AdminUser');
      },
    },
    {
      modelName: 'Order',
      collection: { collectionName: 'orders' },
      createIndexes: async () => {
        await Promise.resolve();
        calls.push('Order');
      },
    },
  ];

  const processed = await prepareModelIndexes(fakeModels, (message) => logs.push(message));

  assert.equal(processed, 2);
  assert.deepEqual(calls, ['AdminUser', 'Order']);
  assert.deepEqual(logs, [
    'AdminUser (admin_users): indexes ready.',
    'Order (orders): indexes ready.',
    'Prepared indexes for 2 models.',
  ]);
});

test('prepareModelIndexes propagates errors from createIndexes()', async () => {
  const fakeModels: IndexPreparableModel[] = [
    {
      modelName: 'StoreSettings',
      collection: { collectionName: 'store_settings' },
      createIndexes: async () => {
        throw new Error('Duplicate key prevents index build');
      },
    },
  ];

  await assert.rejects(
    () => prepareModelIndexes(fakeModels, () => undefined),
    /Duplicate key prevents index build/,
  );
});
