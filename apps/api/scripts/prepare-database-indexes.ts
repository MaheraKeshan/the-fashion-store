import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { connectDatabase } from '../src/config/database.js';
import '../src/models/admin-audit-event.js';
import '../src/models/admin-session.js';
import '../src/models/admin-user.js';
import '../src/models/category.js';
import '../src/models/collection.js';
import '../src/models/customer-password-reset.js';
import '../src/models/customer-session.js';
import '../src/models/customer.js';
import '../src/models/order.js';
import '../src/models/product-variant.js';
import '../src/models/product.js';
import '../src/models/store-settings.js';
import '../src/models/admin-bootstrap-state.js';
import '../src/models/admin-invitation.js';

export interface IndexPreparableModel {
  modelName: string;
  collection: {
    collectionName: string;
  };
  createIndexes: () => Promise<void>;
}

/**
 * Creates missing declared indexes for each model without relying on the
 * void return value of Mongoose 8's `Model.createIndexes()` or removing
 * any existing indexes.
 */
export async function prepareModelIndexes(
  models: readonly IndexPreparableModel[] = mongoose
    .modelNames()
    .map((modelName) => mongoose.model(modelName) as unknown as IndexPreparableModel),
  log: (message: string) => void = console.log,
): Promise<number> {
  let processedModels = 0;

  for (const model of models) {
    await model.createIndexes();
    processedModels += 1;
    log(`${model.modelName} (${model.collection.collectionName}): indexes ready.`);
  }

  log(`Prepared indexes for ${processedModels} models.`);
  return processedModels;
}

export async function prepareDatabaseIndexes(): Promise<number> {
  if (!(await connectDatabase())) {
    throw new Error('A connected MongoDB database is required to prepare indexes.');
  }

  return prepareModelIndexes();
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  prepareDatabaseIndexes()
    .catch((error: unknown) => {
      console.error('Database index preparation failed:', error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await mongoose.disconnect();
    });
}
