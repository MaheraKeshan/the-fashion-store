import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Category } from '../src/models/category.js';
import { Collection } from '../src/models/collection.js';
import { Product } from '../src/models/product.js';
import { ProductVariant } from '../src/models/product-variant.js';
import {
  applyCatalogImport,
  importFileSchema,
  runCatalogImport,
  type ImportFile,
} from '../scripts/import-products.js';

function createSampleImport(): ImportFile {
  return importFileSchema.parse({
    categories: [
      {
        name: 'Women',
        slug: 'women',
        description: 'Womenswear root category',
        isActive: true,
        sortOrder: 1,
      },
      {
        name: 'Dresses',
        slug: 'dresses',
        description: 'Woven and linen dresses',
        parentSlug: 'women',
        isActive: true,
        sortOrder: 2,
      },
    ],
    collections: [
      {
        name: 'New Arrivals',
        slug: 'new-arrivals',
        description: 'Latest seasonal pieces',
        isActive: true,
      },
    ],
    products: [
      {
        name: 'Linen Column Dress',
        slug: 'linen-column-dress',
        description: 'Breathable woven linen silhouette.',
        categorySlug: 'dresses',
        collectionSlugs: ['new-arrivals'],
        gender: 'women',
        tags: ['linen'],
        images: [{ url: 'https://example.com/dress.jpg', alt: 'Linen Column Dress' }],
        isActive: true,
        isFeatured: true,
        variants: [
          {
            sku: 'LCD-S-IVORY',
            size: 'S',
            color: 'Ivory',
            price: 4500,
            stockQuantity: 4,
            isActive: true,
          },
          {
            sku: 'LCD-M-IVORY',
            size: 'M',
            color: 'Ivory',
            price: 4500,
            stockQuantity: 6,
            isActive: true,
          },
        ],
      },
    ],
  });
}

async function setupReplSet(context: test.TestContext, name: string, dbName: string) {
  let replSet: MongoMemoryReplSet | undefined;
  try {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, name },
    });
  } catch (error) {
    context.skip(
      `MongoDB replica-set integration unavailable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return undefined;
  }

  await mongoose.connect(replSet.getUri(), {
    dbName,
    serverSelectionTimeoutMS: 5000,
  });
  await mongoose.connection.db?.dropDatabase();
  await Promise.all([
    Category.syncIndexes(),
    Collection.syncIndexes(),
    Product.syncIndexes(),
    ProductVariant.syncIndexes(),
  ]);

  return replSet;
}

test('Catalog import applies categories, collections, products, and variants atomically', async (context) => {
  const replSet = await setupReplSet(context, 'catalog-import-success-rs', 'catalog_import_success');
  if (!replSet) return;

  try {
    const sample = createSampleImport();
    const summary = await applyCatalogImport(sample);

    assert.deepEqual(summary, { importedProducts: 1, importedVariants: 2 });

    const [categories, collections, products, variants] = await Promise.all([
      Category.find().lean().exec(),
      Collection.find().lean().exec(),
      Product.find().lean().exec(),
      ProductVariant.find().sort({ sku: 1 }).lean().exec(),
    ]);

    assert.equal(categories.length, 2);
    const parent = categories.find((category) => category.slug === 'women');
    const child = categories.find((category) => category.slug === 'dresses');
    assert.ok(parent && child);
    assert.equal(parent.parentId, null);
    assert.equal(String(child.parentId), String(parent._id));

    assert.equal(collections.length, 1);
    assert.equal(collections[0].slug, 'new-arrivals');

    assert.equal(products.length, 1);
    assert.equal(String(products[0].categoryId), String(child._id));
    assert.deepEqual(
      products[0].collectionIds.map((id) => String(id)),
      [String(collections[0]._id)],
    );

    assert.equal(variants.length, 2);
    assert.deepEqual(
      variants.map((variant) => variant.sku),
      ['LCD-M-IVORY', 'LCD-S-IVORY'],
    );
    assert.ok(variants.every((variant) => String(variant.productId) === String(products[0]._id)));
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Catalog import rolls back categories, collections, products, and variants when a later variant write fails', async (context) => {
  const replSet = await setupReplSet(context, 'catalog-import-rollback-rs', 'catalog_import_rollback');
  if (!replSet) return;

  const originalFindOneAndUpdate = ProductVariant.findOneAndUpdate.bind(ProductVariant);
  let variantWriteAttempts = 0;
  const variantMock = context.mock.method(
    ProductVariant,
    'findOneAndUpdate',
    (...args: Parameters<typeof ProductVariant.findOneAndUpdate>) => {
      variantWriteAttempts += 1;
      if (variantWriteAttempts === 2) {
        return {
          exec: async () => {
            throw new Error('Simulated second variant write failure');
          },
        } as ReturnType<typeof ProductVariant.findOneAndUpdate>;
      }
      return originalFindOneAndUpdate(...args);
    },
  );

  try {
    const sample = createSampleImport();
    await assert.rejects(
      () => applyCatalogImport(sample),
      /Simulated second variant write failure/,
    );
    assert.equal(variantWriteAttempts, 2);

    const [categoryCount, collectionCount, productCount, variantCount] = await Promise.all([
      Category.countDocuments().exec(),
      Collection.countDocuments().exec(),
      Product.countDocuments().exec(),
      ProductVariant.countDocuments().exec(),
    ]);

    assert.equal(categoryCount, 0);
    assert.equal(collectionCount, 0);
    assert.equal(productCount, 0);
    assert.equal(variantCount, 0);
  } finally {
    variantMock.mock.restore();
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Catalog import rejects SKU ownership conflicts inside the transaction without modifying existing data', async (context) => {
  const replSet = await setupReplSet(context, 'catalog-import-sku-rs', 'catalog_import_sku');
  if (!replSet) return;

  try {
    const existingCategory = await Category.create({
      name: 'Tops',
      slug: 'tops',
      isActive: true,
      sortOrder: 0,
    });
    const existingProduct = await Product.create({
      name: 'Existing Silk Top',
      slug: 'existing-silk-top',
      description: 'Original owner of LCD-S-IVORY.',
      categoryId: existingCategory._id,
      collectionIds: [],
      gender: 'women',
      isActive: true,
      isFeatured: false,
    });
    await ProductVariant.create({
      productId: existingProduct._id,
      sku: 'LCD-S-IVORY',
      size: 'S',
      color: 'Ivory',
      price: 3900,
      stockQuantity: 3,
      isActive: true,
    });

    const conflictingImport = createSampleImport();
    await assert.rejects(
      () => applyCatalogImport(conflictingImport),
      /SKU "LCD-S-IVORY" already belongs to a different product\./,
    );

    const [categories, collections, products, variants] = await Promise.all([
      Category.find().lean().exec(),
      Collection.find().lean().exec(),
      Product.find().lean().exec(),
      ProductVariant.find().lean().exec(),
    ]);

    assert.equal(categories.length, 1);
    assert.equal(categories[0].slug, 'tops');
    assert.equal(collections.length, 0);
    assert.equal(products.length, 1);
    assert.equal(products[0].slug, 'existing-silk-top');
    assert.equal(variants.length, 1);
    assert.equal(variants[0].sku, 'LCD-S-IVORY');
    assert.equal(String(variants[0].productId), String(existingProduct._id));
    assert.equal(variants[0].price, 3900);
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Catalog import dry-run validates input without connecting to MongoDB or starting a transaction', async (context) => {
  assert.equal(mongoose.connection.readyState, 0);
  const startSessionMock = context.mock.method(mongoose, 'startSession');
  const tempDir = await mkdtemp(join(tmpdir(), 'tfs-catalog-dryrun-'));
  const filePath = join(tempDir, 'catalog.json');

  try {
    await writeFile(filePath, JSON.stringify(createSampleImport()), 'utf8');
    await runCatalogImport(['--file', filePath]);

    assert.equal(mongoose.connection.readyState, 0);
    assert.equal(startSessionMock.mock.callCount(), 0);
    assert.equal(process.exitCode, undefined);
  } finally {
    startSessionMock.mock.restore();
    await rm(tempDir, { recursive: true, force: true });
  }
});
