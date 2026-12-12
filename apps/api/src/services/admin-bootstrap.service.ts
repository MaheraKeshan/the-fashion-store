import mongoose from 'mongoose';
import { getDatabaseStatus } from '../config/database.js';
import { AdminAuditEvent } from '../models/admin-audit-event.js';
import { AdminBootstrapState } from '../models/admin-bootstrap-state.js';
import { AdminUser } from '../models/admin-user.js';
import { createAdminAccountSchema } from '../schemas/admin-auth.js';
import { hashAdminPassword } from './admin-auth.service.js';

export type AdminProvisionMode = 'bootstrap' | 'recovery';

export interface ProvisionAdminInput {
  email: string | undefined;
  password: string | undefined;
}

export interface ProvisionedAdminSummary {
  id: string;
  email: string;
  role: 'admin';
  mode: AdminProvisionMode;
}

const BOOTSTRAP_STATE_KEY = 'singleton';

function isTransactionUnsupportedError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 20;
}

function isDuplicateKeyError(
  error: unknown,
): error is { code: number; keyPattern?: Record<string, unknown>; message?: string } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

function refusalMessage(mode: AdminProvisionMode) {
  return mode === 'recovery'
    ? 'An active administrator already exists; emergency recovery was refused.'
    : 'An active administrator already exists; bootstrap account creation was refused.';
}

async function provisionAdminAccount(
  rawInput: ProvisionAdminInput,
  mode: AdminProvisionMode,
): Promise<ProvisionedAdminSummary> {
  const parsed = createAdminAccountSchema.safeParse(rawInput);
  if (!parsed.success) {
    const fields = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'credentials'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid administrator credentials (${fields}).`);
  }

  if (getDatabaseStatus() !== 'connected') {
    throw new Error('A connected MongoDB database is required to provision an administrator.');
  }

  if (mode === 'bootstrap') {
    const state = await AdminBootstrapState.findOne({ key: BOOTSTRAP_STATE_KEY })
      .select('initialBootstrapCompletedAt')
      .lean()
      .exec();
    if (state?.initialBootstrapCompletedAt) {
      throw new Error(
        'Initial administrator bootstrap has already been completed; bootstrap account creation was refused.',
      );
    }
  }

  if (await AdminUser.exists({ role: 'admin', isActive: true })) {
    throw new Error(refusalMessage(mode));
  }

  if (mode === 'bootstrap' && (await AdminUser.exists({ role: 'admin' }))) {
    throw new Error(
      'Administrator records already exist; initial bootstrap was refused. Use emergency recovery if no active administrator remains.',
    );
  }

  if (mode === 'recovery' && !(await AdminUser.exists({ role: 'admin' }))) {
    throw new Error(
      'No administrator records exist; emergency recovery was refused. Use initial bootstrap instead.',
    );
  }

  const passwordHash = await hashAdminPassword(parsed.data.password);
  const session = await mongoose.startSession();
  const auditAction = mode === 'recovery' ? 'admin.account.recovered' : 'admin.account.created';

  try {
    const provisioned = await session.withTransaction(async () => {
      const state = await AdminBootstrapState.findOne({ key: BOOTSTRAP_STATE_KEY })
        .session(session)
        .exec();

      if (mode === 'bootstrap' && state?.initialBootstrapCompletedAt) {
        throw new Error(
          'Initial administrator bootstrap has already been completed; bootstrap account creation was refused.',
        );
      }

      if (await AdminUser.exists({ role: 'admin', isActive: true }).session(session)) {
        throw new Error(refusalMessage(mode));
      }

      if (mode === 'bootstrap' && (await AdminUser.exists({ role: 'admin' }).session(session))) {
        throw new Error(
          'Administrator records already exist; initial bootstrap was refused. Use emergency recovery if no active administrator remains.',
        );
      }

      if (mode === 'recovery' && !(await AdminUser.exists({ role: 'admin' }).session(session))) {
        throw new Error(
          'No administrator records exist; emergency recovery was refused. Use initial bootstrap instead.',
        );
      }

      const [admin] = await AdminUser.create(
        [{ email: parsed.data.email, passwordHash, role: 'admin', isActive: true }],
        { session },
      );

      const now = new Date();
      const shouldEstablishInitialBootstrap =
        mode === 'bootstrap' || !state?.initialBootstrapCompletedAt;
      await AdminBootstrapState.findOneAndUpdate(
        { key: BOOTSTRAP_STATE_KEY },
        {
          $set: {
            lastProvisionedAt: now,
            lastProvisionedAdminId: admin._id,
            lastMode: mode,
            ...(shouldEstablishInitialBootstrap ? { initialBootstrapCompletedAt: now } : {}),
            ...(mode === 'bootstrap' ? { initialAdminId: admin._id } : {}),
          },
        },
        { upsert: true, new: true, session },
      ).exec();

      await AdminAuditEvent.create(
        [
          {
            actorUserId: admin._id,
            action: auditAction,
            resourceType: 'admin-user',
            resourceId: admin._id.toString(),
            before: null,
            after: { email: admin.email, role: admin.role, mode },
          },
        ],
        { session },
      );

      return {
        id: admin._id.toString(),
        email: admin.email,
        role: admin.role as 'admin',
        mode,
      };
    });

    if (!provisioned) {
      throw new Error('The administrator account was not created.');
    }

    return provisioned;
  } catch (error) {
    if (isTransactionUnsupportedError(error)) {
      throw new Error('Administrator provisioning requires MongoDB replica set transactions.');
    }
    if (isDuplicateKeyError(error)) {
      if (error.keyPattern?.email || error.message?.includes('email_1')) {
        throw new Error(
          'An administrator record with this email already exists; use a different email.',
        );
      }
      throw new Error(refusalMessage(mode));
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function provisionInitialAdmin(
  input: ProvisionAdminInput,
): Promise<ProvisionedAdminSummary> {
  return provisionAdminAccount(input, 'bootstrap');
}

export async function recoverAdminAccount(
  input: ProvisionAdminInput,
): Promise<ProvisionedAdminSummary> {
  return provisionAdminAccount(input, 'recovery');
}
