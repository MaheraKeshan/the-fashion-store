import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { connectDatabase } from '../config/database.js';
import { provisionInitialAdmin } from '../services/admin-bootstrap.service.js';

export async function runCreateAdminCli(args: string[] = process.argv.slice(2)) {
  if (args.length > 0) {
    throw new Error(
      'Do not pass credentials as command-line arguments. Use ADMIN_INITIAL_EMAIL and ADMIN_INITIAL_PASSWORD.',
    );
  }

  if (!(await connectDatabase())) {
    throw new Error('A connected MongoDB database is required to create an administrator.');
  }

  try {
    const created = await provisionInitialAdmin({
      email: process.env.ADMIN_INITIAL_EMAIL,
      password: process.env.ADMIN_INITIAL_PASSWORD,
    });
    console.log(
      `Administrator account created for ${created.email}. Remove bootstrap credentials now.`,
    );
    return created;
  } finally {
    await mongoose.disconnect();
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runCreateAdminCli().catch((error: unknown) => {
    console.error(
      'Administrator account creation failed:',
      error instanceof Error ? error.message : 'Unknown error.',
    );
    process.exitCode = 1;
  });
}
