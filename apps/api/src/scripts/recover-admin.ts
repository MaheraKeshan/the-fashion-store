import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { connectDatabase } from '../config/database.js';
import { recoverAdminAccount } from '../services/admin-bootstrap.service.js';

export async function runRecoverAdminCli(args: string[] = process.argv.slice(2)) {
  if (args.length > 0) {
    throw new Error(
      'Do not pass credentials as command-line arguments. Use ADMIN_RECOVERY_EMAIL and ADMIN_RECOVERY_PASSWORD.',
    );
  }

  if (!(await connectDatabase())) {
    throw new Error('A connected MongoDB database is required for emergency administrator recovery.');
  }

  try {
    const recovered = await recoverAdminAccount({
      email: process.env.ADMIN_RECOVERY_EMAIL,
      password: process.env.ADMIN_RECOVERY_PASSWORD,
    });
    console.log(
      `Emergency administrator account recovered for ${recovered.email}. Remove recovery credentials now.`,
    );
    return recovered;
  } finally {
    await mongoose.disconnect();
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runRecoverAdminCli().catch((error: unknown) => {
    console.error(
      'Emergency administrator recovery failed:',
      error instanceof Error ? error.message : 'Unknown error.',
    );
    process.exitCode = 1;
  });
}
