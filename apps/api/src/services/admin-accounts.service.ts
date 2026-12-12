import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { getDatabaseStatus } from '../config/database.js';
import { env } from '../config/env.js';
import { AdminAuditEvent } from '../models/admin-audit-event.js';
import { AdminInvitation } from '../models/admin-invitation.js';
import { AdminSession } from '../models/admin-session.js';
import { AdminUser } from '../models/admin-user.js';
import {
  assertInvitationEncryptionConfigured,
  decryptInvitationToken,
  encryptInvitationToken,
} from '../utils/admin-invitation-crypto.js';
import { hashAdminPassword, hashOpaqueToken } from './admin-auth.service.js';
import { ProductServiceError } from './product.service.js';

export const ADMIN_INVITATION_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_INVITATION_DELIVERY_ATTEMPTS = 5;
export const DELIVERY_CLAIM_TIMEOUT_MS = 30_000;
export const RETRY_BASE_DELAY_MS = 30_000;

export type InvitationDeliveryStatus =
  | 'queued'
  | 'delivering'
  | 'delivered'
  | 'retry_scheduled'
  | 'failed';

export interface SafeAdminAccountSummary {
  id: string;
  email: string;
  role: 'admin';
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SafeAdminInvitationSummary {
  id: string;
  email: string;
  status: 'pending';
  deliveryStatus: InvitationDeliveryStatus;
  expiresAt: string;
}

export interface SafeRevokedAdminInvitationSummary {
  id: string;
  email: string;
  status: 'revoked';
  revokedAt: string;
}

export interface AcceptedAdminInvitationSummary {
  id: string;
  email: string;
  role: 'admin';
  isActive: boolean;
}

export interface DeliveryAttemptResult {
  attempted: boolean;
  deliveryStatus: InvitationDeliveryStatus | null;
}

function assertDatabaseConnected() {
  if (getDatabaseStatus() !== 'connected') {
    throw new ProductServiceError('Administrator account management is temporarily unavailable.', 503);
  }
}

function isTransactionUnsupportedError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 20;
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

async function withAdminTransaction<T>(
  operation: (session: mongoose.ClientSession) => Promise<T>,
  duplicateMessage: string,
): Promise<T> {
  assertDatabaseConnected();
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => operation(session));
  } catch (error) {
    if (isTransactionUnsupportedError(error)) {
      throw new ProductServiceError(
        'Administrator account management requires MongoDB replica set transactions.',
        503,
      );
    }
    if (isDuplicateKeyError(error)) {
      throw new ProductServiceError(duplicateMessage, 409);
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

function toSafeAdminSummary(user: {
  _id: mongoose.Types.ObjectId;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}): SafeAdminAccountSummary {
  return {
    id: user._id.toString(),
    email: user.email,
    role: 'admin',
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

async function recordDeliveryFailure(
  invitationId: mongoose.Types.ObjectId,
  attempts: number,
  errorCode: string,
  retryDelayMs?: number,
): Promise<InvitationDeliveryStatus> {
  const exhausted = attempts >= MAX_INVITATION_DELIVERY_ATTEMPTS;
  if (exhausted) {
    await AdminInvitation.updateOne(
      { _id: invitationId, deliveryStatus: 'delivering' },
      {
        $set: {
          deliveryStatus: 'failed',
          deliveryNextAttemptAt: null,
          deliveryClaimedAt: null,
          deliveryLastError: errorCode,
          encryptedToken: null,
        },
      },
    ).exec();
    return 'failed';
  }

  const delayMs = retryDelayMs ?? RETRY_BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1);
  await AdminInvitation.updateOne(
    { _id: invitationId, deliveryStatus: 'delivering' },
    {
      $set: {
        deliveryStatus: 'retry_scheduled',
        deliveryNextAttemptAt: new Date(Date.now() + delayMs),
        deliveryClaimedAt: null,
        deliveryLastError: errorCode,
      },
    },
  ).exec();
  return 'retry_scheduled';
}

export async function processAdminInvitationDelivery(
  invitationId: string,
  options?: { retryDelayMs?: number; claimTimeoutMs?: number },
): Promise<DeliveryAttemptResult> {
  assertDatabaseConnected();
  const now = new Date();
  const claimTimeoutMs = options?.claimTimeoutMs ?? DELIVERY_CLAIM_TIMEOUT_MS;

  const claimed = await AdminInvitation.findOneAndUpdate(
    {
      _id: invitationId,
      status: 'pending',
      expiresAt: { $gt: now },
      deliveryAttempts: { $lt: MAX_INVITATION_DELIVERY_ATTEMPTS },
      $or: [
        { deliveryStatus: 'queued' },
        { deliveryStatus: 'retry_scheduled', deliveryNextAttemptAt: { $lte: now } },
        {
          deliveryStatus: 'delivering',
          deliveryClaimedAt: { $lte: new Date(now.getTime() - claimTimeoutMs) },
        },
      ],
    },
    {
      $set: {
        deliveryStatus: 'delivering',
        deliveryClaimedAt: now,
        deliveryLastAttemptAt: now,
      },
      $inc: { deliveryAttempts: 1 },
    },
    { new: true },
  )
    .select('+encryptedToken')
    .exec();

  if (!claimed) {
    return { attempted: false, deliveryStatus: null };
  }

  if (!claimed.encryptedToken || !env.PASSWORD_RESET_WEBHOOK_URL) {
    const errorCode = !env.PASSWORD_RESET_WEBHOOK_URL ? 'webhook_unconfigured' : 'missing_payload';
    const status = await recordDeliveryFailure(
      claimed._id,
      claimed.deliveryAttempts,
      errorCode,
      options?.retryDelayMs,
    );
    return { attempted: true, deliveryStatus: status };
  }

  let rawToken: string;
  try {
    rawToken = decryptInvitationToken(
      claimed.encryptedToken,
      claimed._id.toString(),
      claimed.email,
    );
  } catch (error) {
    console.error('Administrator invitation payload decryption failed.', {
      reason: error instanceof Error ? error.name : 'unknown',
    });
    await AdminInvitation.updateOne(
      { _id: claimed._id, deliveryStatus: 'delivering' },
      {
        $set: {
          deliveryStatus: 'failed',
          deliveryNextAttemptAt: null,
          deliveryClaimedAt: null,
          deliveryLastError: 'decryption_failed',
          encryptedToken: null,
        },
      },
    ).exec();
    return { attempted: true, deliveryStatus: 'failed' };
  }

  try {
    const response = await fetch(env.PASSWORD_RESET_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'admin.invitation',
        email: claimed.email,
        invitationToken: rawToken,
        expiresAt: claimed.expiresAt.toISOString(),
        invitationUrl: `${env.CLIENT_URL}/admin/invitations/accept?token=${encodeURIComponent(rawToken)}`,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (response.ok) {
      await AdminInvitation.updateOne(
        { _id: claimed._id, deliveryStatus: 'delivering' },
        {
          $set: {
            deliveryStatus: 'delivered',
            deliveredAt: new Date(),
            deliveryNextAttemptAt: null,
            deliveryClaimedAt: null,
            deliveryLastError: null,
            encryptedToken: null,
          },
        },
      ).exec();
      return { attempted: true, deliveryStatus: 'delivered' };
    }

    console.error('Administrator invitation delivery webhook returned an unsuccessful status.', {
      status: response.status,
    });
    const status = await recordDeliveryFailure(
      claimed._id,
      claimed.deliveryAttempts,
      `http_${response.status}`,
      options?.retryDelayMs,
    );
    return { attempted: true, deliveryStatus: status };
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'unknown';
    console.error('Administrator invitation delivery webhook failed.', { reason });
    const status = await recordDeliveryFailure(
      claimed._id,
      claimed.deliveryAttempts,
      reason,
      options?.retryDelayMs,
    );
    return { attempted: true, deliveryStatus: status };
  }
}

export async function processPendingAdminInvitationDeliveries(options?: {
  limit?: number;
  retryDelayMs?: number;
  claimTimeoutMs?: number;
}): Promise<number> {
  assertDatabaseConnected();
  const now = new Date();
  const claimTimeoutMs = options?.claimTimeoutMs ?? DELIVERY_CLAIM_TIMEOUT_MS;
  const limit = options?.limit ?? 10;

  const candidates = await AdminInvitation.find({
    status: 'pending',
    expiresAt: { $gt: now },
    deliveryAttempts: { $lt: MAX_INVITATION_DELIVERY_ATTEMPTS },
    $or: [
      { deliveryStatus: 'queued' },
      { deliveryStatus: 'retry_scheduled', deliveryNextAttemptAt: { $lte: now } },
      {
        deliveryStatus: 'delivering',
        deliveryClaimedAt: { $lte: new Date(now.getTime() - claimTimeoutMs) },
      },
    ],
  })
    .sort({ deliveryNextAttemptAt: 1, createdAt: 1 })
    .limit(limit)
    .select('_id')
    .lean()
    .exec();

  let attemptedCount = 0;
  for (const candidate of candidates) {
    const result = await processAdminInvitationDelivery(candidate._id.toString(), options);
    if (result.attempted) attemptedCount += 1;
  }
  return attemptedCount;
}

export async function createAdminInvitation(
  actorId: string,
  email: string,
): Promise<SafeAdminInvitationSummary> {
  if (!env.PASSWORD_RESET_WEBHOOK_URL) {
    throw new ProductServiceError('Administrator invitation delivery is not configured.', 503);
  }
  assertInvitationEncryptionConfigured();

  const invitationId = new mongoose.Types.ObjectId();
  const rawToken = randomBytes(32).toString('base64url');
  const tokenHash = hashOpaqueToken(rawToken);
  const encryptedToken = encryptInvitationToken(rawToken, invitationId.toString(), email);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ADMIN_INVITATION_TTL_MS);

  const invitation = await withAdminTransaction(async (session) => {
    const actor = await AdminUser.exists({ _id: actorId, role: 'admin', isActive: true })
      .session(session)
      .exec();
    if (!actor) {
      throw new ProductServiceError('Administrator session is no longer active.', 401);
    }

    if (await AdminUser.exists({ email }).session(session).exec()) {
      throw new ProductServiceError('An administrator account with this email already exists.', 409);
    }

    await AdminInvitation.deleteMany(
      { email, status: 'pending', expiresAt: { $lte: now } },
      { session },
    ).exec();

    if (
      await AdminInvitation.exists({ email, status: 'pending', expiresAt: { $gt: now } })
        .session(session)
        .exec()
    ) {
      throw new ProductServiceError('An active invitation for this email already exists.', 409);
    }

    const [created] = await AdminInvitation.create(
      [
        {
          _id: invitationId,
          email,
          tokenHash,
          encryptedToken,
          invitedByUserId: actorId,
          status: 'pending',
          deliveryStatus: 'queued',
          deliveryAttempts: 0,
          deliveryNextAttemptAt: now,
          expiresAt,
        },
      ],
      { session },
    );

    await AdminAuditEvent.create(
      [
        {
          actorUserId: actorId,
          action: 'admin.invitation.created',
          resourceType: 'admin-invitation',
          resourceId: created._id.toString(),
          before: null,
          after: {
            email: created.email,
            status: created.status,
            expiresAt: created.expiresAt,
            invitedByUserId: actorId,
          },
        },
      ],
      { session },
    );

    return {
      id: created._id.toString(),
      email: created.email,
      status: 'pending' as const,
      deliveryStatus: 'queued' as InvitationDeliveryStatus,
      expiresAt: created.expiresAt.toISOString(),
    };
  }, 'An active invitation for this email already exists.');

  const deliveryResult = await processAdminInvitationDelivery(invitation.id);

  return {
    ...invitation,
    deliveryStatus: deliveryResult.deliveryStatus ?? invitation.deliveryStatus,
  };
}

export async function revokeAdminInvitation(
  actorId: string,
  invitationId: string,
): Promise<SafeRevokedAdminInvitationSummary> {
  return withAdminTransaction(async (session) => {
    const actor = await AdminUser.exists({ _id: actorId, role: 'admin', isActive: true })
      .session(session)
      .exec();
    if (!actor) {
      throw new ProductServiceError('Administrator session is no longer active.', 401);
    }

    const now = new Date();
    const revoked = await AdminInvitation.findOneAndUpdate(
      { _id: invitationId, status: 'pending' },
      {
        $set: {
          status: 'revoked',
          revokedAt: now,
          revokedByUserId: actorId,
          encryptedToken: null,
          deliveryNextAttemptAt: null,
          deliveryClaimedAt: null,
        },
      },
      { new: true, session },
    ).exec();

    if (!revoked) {
      const existing = await AdminInvitation.findById(invitationId)
        .select('status')
        .session(session)
        .exec();
      if (!existing) {
        throw new ProductServiceError('Administrator invitation could not be found.', 404);
      }
      throw new ProductServiceError('Only pending administrator invitations can be revoked.', 409);
    }

    await AdminAuditEvent.create(
      [
        {
          actorUserId: actorId,
          action: 'admin.invitation.revoked',
          resourceType: 'admin-invitation',
          resourceId: revoked._id.toString(),
          before: { status: 'pending' },
          after: {
            status: 'revoked',
            email: revoked.email,
            revokedByUserId: actorId,
          },
        },
      ],
      { session },
    );

    return {
      id: revoked._id.toString(),
      email: revoked.email,
      status: 'revoked' as const,
      revokedAt: now.toISOString(),
    };
  }, 'Only pending administrator invitations can be revoked.');
}

export async function acceptAdminInvitation(
  token: string,
  email: string,
  password: string,
): Promise<AcceptedAdminInvitationSummary> {
  assertDatabaseConnected();
  const tokenHash = hashOpaqueToken(token);
  const passwordHash = await hashAdminPassword(password);

  return withAdminTransaction(async (session) => {
    const now = new Date();
    const invitation = await AdminInvitation.findOneAndUpdate(
      {
        tokenHash,
        email,
        status: 'pending',
        expiresAt: { $gt: now },
      },
      {
        $set: {
          status: 'accepted',
          acceptedAt: now,
          encryptedToken: null,
          deliveryNextAttemptAt: null,
          deliveryClaimedAt: null,
        },
      },
      { new: true, session },
    ).exec();

    if (!invitation) {
      throw new ProductServiceError('The administrator invitation is invalid or has expired.', 400);
    }

    if (await AdminUser.exists({ email: invitation.email }).session(session).exec()) {
      throw new ProductServiceError('An administrator account with this email already exists.', 409);
    }

    const [admin] = await AdminUser.create(
      [
        {
          email: invitation.email,
          passwordHash,
          role: 'admin',
          isActive: true,
        },
      ],
      { session },
    );

    await AdminInvitation.updateOne(
      { _id: invitation._id },
      { $set: { acceptedUserId: admin._id } },
      { session },
    ).exec();

    await AdminAuditEvent.create(
      [
        {
          actorUserId: admin._id,
          action: 'admin.invitation.accepted',
          resourceType: 'admin-invitation',
          resourceId: invitation._id.toString(),
          before: { status: 'pending' },
          after: {
            status: 'accepted',
            email: admin.email,
            adminUserId: admin._id.toString(),
            invitedByUserId: invitation.invitedByUserId.toString(),
          },
        },
      ],
      { session },
    );

    return {
      id: admin._id.toString(),
      email: admin.email,
      role: 'admin' as const,
      isActive: true,
    };
  }, 'An administrator account with this email already exists.');
}

export async function listAdminAccounts(): Promise<SafeAdminAccountSummary[]> {
  assertDatabaseConnected();
  const users = await AdminUser.find({ role: 'admin' })
    .sort({ createdAt: 1 })
    .select('_id email role isActive createdAt updatedAt')
    .lean()
    .exec();

  return users.map(toSafeAdminSummary);
}

async function setAdminAccountActive(
  actorId: string,
  targetAdminId: string,
  isActive: boolean,
): Promise<SafeAdminAccountSummary> {
  return withAdminTransaction(async (session) => {
    const actor = await AdminUser.exists({ _id: actorId, role: 'admin', isActive: true })
      .session(session)
      .exec();
    if (!actor) {
      throw new ProductServiceError('Administrator session is no longer active.', 401);
    }

    const target = await AdminUser.findOne({ _id: targetAdminId, role: 'admin' })
      .select('_id email role isActive createdAt updatedAt')
      .session(session)
      .exec();
    if (!target) {
      throw new ProductServiceError('Administrator account could not be found.', 404);
    }

    if (target.isActive === isActive) {
      return toSafeAdminSummary(target);
    }

    if (!isActive) {
      const activeCount = await AdminUser.countDocuments({ role: 'admin', isActive: true })
        .session(session)
        .exec();
      if (activeCount <= 1) {
        throw new ProductServiceError(
          'Cannot deactivate the last active administrator account.',
          409,
        );
      }

      // Serialize concurrent deactivations across disjoint AdminUser documents.
      await AdminUser.updateMany(
        { role: 'admin', isActive: true },
        { $set: { updatedAt: new Date() } },
        { session },
      ).exec();

      await AdminSession.deleteMany({ userId: target._id }, { session }).exec();
    }

    const updated = await AdminUser.findOneAndUpdate(
      { _id: target._id, role: 'admin', isActive: !isActive },
      { $set: { isActive } },
      { new: true, session },
    )
      .select('_id email role isActive createdAt updatedAt')
      .exec();

    if (!updated) {
      throw new ProductServiceError(
        'Administrator account state changed concurrently; please retry.',
        409,
      );
    }

    await AdminAuditEvent.create(
      [
        {
          actorUserId: actorId,
          action: isActive ? 'admin.account.activated' : 'admin.account.deactivated',
          resourceType: 'admin-user',
          resourceId: target._id.toString(),
          before: { isActive: !isActive },
          after: { isActive, email: updated.email },
        },
      ],
      { session },
    );

    return toSafeAdminSummary(updated);
  }, 'Administrator account state changed concurrently; please retry.');
}

export function activateAdminAccount(
  actorId: string,
  targetAdminId: string,
): Promise<SafeAdminAccountSummary> {
  return setAdminAccountActive(actorId, targetAdminId, true);
}

export function deactivateAdminAccount(
  actorId: string,
  targetAdminId: string,
): Promise<SafeAdminAccountSummary> {
  return setAdminAccountActive(actorId, targetAdminId, false);
}
