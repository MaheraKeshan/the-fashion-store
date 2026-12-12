import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AdminAuditEvent } from '../src/models/admin-audit-event.js';
import { AdminBootstrapState } from '../src/models/admin-bootstrap-state.js';
import { AdminUser } from '../src/models/admin-user.js';
import { hashAdminPassword, verifyAdminPassword } from '../src/services/admin-auth.service.js';
import {
  provisionInitialAdmin,
  recoverAdminAccount,
} from '../src/services/admin-bootstrap.service.js';
import { runCreateAdminCli } from '../src/scripts/create-admin.js';
import { runRecoverAdminCli } from '../src/scripts/recover-admin.js';

const validPassword = 'Bootstrap-Test-Password-2026!';
const secondPassword = 'Recovery-Test-Password-2026!';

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
    AdminUser.syncIndexes(),
    AdminAuditEvent.syncIndexes(),
    AdminBootstrapState.syncIndexes(),
  ]);
  return replSet;
}

test('Initial bootstrap creates one active admin, hashes password, and records audit event', async (context) => {
  const replSet = await setupReplSet(context, 'admin-bootstrap-ok-rs', 'admin_bootstrap_ok');
  if (!replSet) return;

  try {
    const created = await provisionInitialAdmin({
      email: ' ADMIN@EXAMPLE.COM ',
      password: validPassword,
    });

    assert.equal(created.email, 'admin@example.com');
    assert.equal(created.role, 'admin');
    assert.equal(created.mode, 'bootstrap');

    // Default projection excludes passwordHash
    const defaultProjected = await AdminUser.findById(created.id).lean().exec();
    assert.ok(defaultProjected);
    assert.equal('passwordHash' in defaultProjected, false);

    // Stored hash is salted scrypt and verifies
    const withHash = await AdminUser.findById(created.id).select('+passwordHash').lean().exec();
    assert.ok(withHash);
    assert.match(withHash.passwordHash, /^scrypt\$32768\$8\$1\$[a-f\d]{32}\$[a-f\d]{128}$/);
    assert.notEqual(withHash.passwordHash, validPassword);
    assert.equal(await verifyAdminPassword(validPassword, withHash.passwordHash), true);

    // Audit event recorded without credentials
    const auditEvents = await AdminAuditEvent.find().lean().exec();
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].action, 'admin.account.created');
    assert.equal(auditEvents[0].resourceType, 'admin-user');
    assert.equal(auditEvents[0].resourceId, created.id);
    assert.equal(String(auditEvents[0].actorUserId), created.id);
    assert.deepEqual(auditEvents[0].after, {
      email: 'admin@example.com',
      role: 'admin',
      mode: 'bootstrap',
    });
    const serializedAudit = JSON.stringify(auditEvents[0]);
    assert.equal(serializedAudit.includes(validPassword), false);
    assert.equal(serializedAudit.includes(withHash.passwordHash), false);
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Bootstrap refuses when an active administrator already exists', async (context) => {
  const replSet = await setupReplSet(context, 'admin-bootstrap-exists-rs', 'admin_bootstrap_exists');
  if (!replSet) return;

  try {
    await provisionInitialAdmin({
      email: 'first-admin@example.com',
      password: validPassword,
    });

    await assert.rejects(
      () =>
        provisionInitialAdmin({
          email: 'second-admin@example.com',
          password: secondPassword,
        }),
      /Initial administrator bootstrap has already been completed; bootstrap account creation was refused\./,
    );

    const admins = await AdminUser.find().lean().exec();
    assert.equal(admins.length, 1);
    assert.equal(admins[0].email, 'first-admin@example.com');

    // Initial bootstrap also refuses if the first admin is later deactivated (must use recovery)
    await AdminUser.updateOne(
      { _id: admins[0]._id },
      { $set: { isActive: false } },
    ).exec();
    await assert.rejects(
      () =>
        provisionInitialAdmin({
          email: 'third-admin@example.com',
          password: secondPassword,
        }),
      /Initial administrator bootstrap has already been completed/,
    );
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Concurrent bootstrap attempts allow only one active administrator to be created', async (context) => {
  const replSet = await setupReplSet(
    context,
    'admin-bootstrap-concurrent-rs',
    'admin_bootstrap_concurrent',
  );
  if (!replSet) return;

  try {
    const results = await Promise.allSettled([
      provisionInitialAdmin({
        email: 'concurrent-one@example.com',
        password: validPassword,
      }),
      provisionInitialAdmin({
        email: 'concurrent-two@example.com',
        password: secondPassword,
      }),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    const activeAdmins = await AdminUser.find({ role: 'admin', isActive: true }).lean().exec();
    assert.equal(activeAdmins.length, 1);

    const auditEvents = await AdminAuditEvent.find({ action: 'admin.account.created' })
      .lean()
      .exec();
    assert.equal(auditEvents.length, 1);
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Emergency recovery succeeds when no active administrator exists and leaves inactive admins intact', async (context) => {
  const replSet = await setupReplSet(context, 'admin-recovery-ok-rs', 'admin_recovery_ok');
  if (!replSet) return;

  try {
    const initial = await provisionInitialAdmin({
      email: 'locked-out@example.com',
      password: validPassword,
    });
    await AdminUser.updateOne({ _id: initial.id }, { $set: { isActive: false } }).exec();

    const recovered = await recoverAdminAccount({
      email: 'recovery-admin@example.com',
      password: secondPassword,
    });

    assert.equal(recovered.email, 'recovery-admin@example.com');
    assert.equal(recovered.mode, 'recovery');

    const admins = await AdminUser.find().sort({ createdAt: 1 }).lean().exec();
    assert.equal(admins.length, 2);
    assert.equal(admins[0].email, 'locked-out@example.com');
    assert.equal(admins[0].isActive, false);
    assert.equal(admins[1].email, 'recovery-admin@example.com');
    assert.equal(admins[1].isActive, true);

    const recoveryAudit = await AdminAuditEvent.findOne({ action: 'admin.account.recovered' })
      .lean()
      .exec();
    assert.ok(recoveryAudit);
    assert.equal(recoveryAudit.resourceId, recovered.id);
    assert.deepEqual(recoveryAudit.after, {
      email: 'recovery-admin@example.com',
      role: 'admin',
      mode: 'recovery',
    });
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Emergency recovery refuses when an active administrator exists without modifying it', async (context) => {
  const replSet = await setupReplSet(context, 'admin-recovery-refused-rs', 'admin_recovery_refused');
  if (!replSet) return;

  try {
    const initial = await provisionInitialAdmin({
      email: 'active-admin@example.com',
      password: validPassword,
    });

    await assert.rejects(
      () =>
        recoverAdminAccount({
          email: 'attacker-recovery@example.com',
          password: secondPassword,
        }),
      /An active administrator already exists; emergency recovery was refused\./,
    );

    const admins = await AdminUser.find().lean().exec();
    assert.equal(admins.length, 1);
    assert.equal(admins[0]._id.toString(), initial.id);
    assert.equal(admins[0].isActive, true);
    assert.equal(await AdminAuditEvent.countDocuments({ action: 'admin.account.recovered' }), 0);
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Bootstrap and recovery reject missing/invalid credentials and CLI arguments without leaking passwords', async () => {
  await assert.rejects(
    () => runCreateAdminCli(['--password', 'secret-on-cli']),
    /Do not pass credentials as command-line arguments/,
  );
  await assert.rejects(
    () => runRecoverAdminCli(['--password', 'secret-on-cli']),
    /Do not pass credentials as command-line arguments/,
  );

  const shortSecret = 'too-short-1';
  await assert.rejects(
    () => provisionInitialAdmin({ email: 'admin@example.com', password: shortSecret }),
    (error: unknown) =>
      error instanceof Error &&
      /Invalid administrator credentials/.test(error.message) &&
      !error.message.includes(shortSecret),
  );

  await assert.rejects(
    () => recoverAdminAccount({ email: undefined, password: validPassword }),
    (error: unknown) =>
      error instanceof Error &&
      /Invalid administrator credentials/.test(error.message) &&
      !error.message.includes(validPassword),
  );
});

test('Multiple active administrators can exist after initial provisioning', async (context) => {
  const replSet = await setupReplSet(
    context,
    'admin-multi-active-rs',
    'admin_multi_active',
  );
  if (!replSet) return;

  try {
    await provisionInitialAdmin({
      email: 'primary-admin@example.com',
      password: validPassword,
    });

    const invitedHash = await hashAdminPassword(secondPassword);
    const secondAdmin = await AdminUser.create({
      email: 'invited-admin@example.com',
      passwordHash: invitedHash,
      role: 'admin',
      isActive: true,
    });

    assert.equal(secondAdmin.isActive, true);
    const activeAdmins = await AdminUser.find({ role: 'admin', isActive: true })
      .sort({ email: 1 })
      .lean()
      .exec();
    assert.equal(activeAdmins.length, 2);
    assert.deepEqual(
      activeAdmins.map((admin) => admin.email),
      ['invited-admin@example.com', 'primary-admin@example.com'],
    );
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Bootstrap transaction rolls back AdminUser and bootstrap lock if audit event creation fails', async (context) => {
  const replSet = await setupReplSet(context, 'admin-bootstrap-rollback-rs', 'admin_bootstrap_rollback');
  if (!replSet) return;

  const auditMock = context.mock.method(AdminAuditEvent, 'create', async () => {
    throw new Error('Simulated audit event failure');
  });

  try {
    await assert.rejects(
      () =>
        provisionInitialAdmin({
          email: 'rollback-admin@example.com',
          password: validPassword,
        }),
      /Simulated audit event failure/,
    );

    assert.equal(await AdminUser.countDocuments().exec(), 0);
    assert.equal(await AdminAuditEvent.countDocuments().exec(), 0);
    assert.equal(await AdminBootstrapState.countDocuments().exec(), 0);

    // Restoring audit creation allows bootstrap to succeed since the lock was rolled back
    auditMock.mock.restore();
    const retried = await provisionInitialAdmin({
      email: 'rollback-admin@example.com',
      password: validPassword,
    });
    assert.equal(retried.email, 'rollback-admin@example.com');
    assert.equal(await AdminUser.countDocuments({ role: 'admin', isActive: true }).exec(), 1);
    assert.equal(await AdminBootstrapState.countDocuments().exec(), 1);
  } finally {
    auditMock.mock.restore();
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Emergency recovery refuses on a completely empty database', async (context) => {
  const replSet = await setupReplSet(context, 'admin-recovery-empty-rs', 'admin_recovery_empty');
  if (!replSet) return;

  try {
    await assert.rejects(
      () =>
        recoverAdminAccount({
          email: 'recovery-empty@example.com',
          password: secondPassword,
        }),
      /No administrator records exist; emergency recovery was refused\./,
    );

    assert.equal(await AdminUser.countDocuments().exec(), 0);
    assert.equal(await AdminBootstrapState.countDocuments().exec(), 0);
    assert.equal(await AdminAuditEvent.countDocuments().exec(), 0);
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Legacy recovery succeeds with only inactive admins, establishes initialBootstrapCompletedAt, and permanently blocks initial bootstrap', async (context) => {
  const replSet = await setupReplSet(context, 'admin-legacy-recovery-rs', 'admin_legacy_recovery');
  if (!replSet) return;

  try {
    const legacyHash = await hashAdminPassword(validPassword);
    const legacyInactive = await AdminUser.create({
      email: 'legacy-inactive@example.com',
      passwordHash: legacyHash,
      role: 'admin',
      isActive: false,
    });

    assert.equal(await AdminBootstrapState.countDocuments().exec(), 0);

    const recovered = await recoverAdminAccount({
      email: 'legacy-recovered@example.com',
      password: secondPassword,
    });

    assert.equal(recovered.email, 'legacy-recovered@example.com');
    assert.equal(recovered.mode, 'recovery');

    // Preserves existing inactive administrator record
    const admins = await AdminUser.find().sort({ createdAt: 1 }).lean().exec();
    assert.equal(admins.length, 2);
    assert.equal(admins[0]._id.toString(), legacyInactive._id.toString());
    assert.equal(admins[0].isActive, false);
    assert.equal(admins[1].email, 'legacy-recovered@example.com');
    assert.equal(admins[1].isActive, true);

    // Establishes initialBootstrapCompletedAt in AdminBootstrapState
    const state = await AdminBootstrapState.findOne({ key: 'singleton' }).lean().exec();
    assert.ok(state);
    assert.ok(state.initialBootstrapCompletedAt instanceof Date);
    assert.equal(state.lastMode, 'recovery');
    assert.equal(String(state.lastProvisionedAdminId), recovered.id);

    // Initial bootstrap remains unavailable after successful legacy recovery
    await assert.rejects(
      () =>
        provisionInitialAdmin({
          email: 'post-legacy-bootstrap@example.com',
          password: validPassword,
        }),
      /Initial administrator bootstrap has already been completed; bootstrap account creation was refused\./,
    );

    // Deactivating the recovered administrator does not reopen initial bootstrap
    await AdminUser.updateOne({ _id: recovered.id }, { $set: { isActive: false } }).exec();
    await assert.rejects(
      () =>
        provisionInitialAdmin({
          email: 'after-deactivation-bootstrap@example.com',
          password: validPassword,
        }),
      /Initial administrator bootstrap has already been completed; bootstrap account creation was refused\./,
    );
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Existing bootstrap completion timestamp is preserved during recovery', async (context) => {
  const replSet = await setupReplSet(
    context,
    'admin-recovery-preserve-ts-rs',
    'admin_recovery_preserve_ts',
  );
  if (!replSet) return;

  try {
    const initial = await provisionInitialAdmin({
      email: 'initial-admin@example.com',
      password: validPassword,
    });

    const stateBefore = await AdminBootstrapState.findOne({ key: 'singleton' }).lean().exec();
    assert.ok(stateBefore?.initialBootstrapCompletedAt);
    const originalTimestamp = stateBefore.initialBootstrapCompletedAt.getTime();
    const originalInitialAdminId = String(stateBefore.initialAdminId);

    await AdminUser.updateOne({ _id: initial.id }, { $set: { isActive: false } }).exec();

    // Ensure a distinct timestamp for recovery
    await new Promise((resolve) => setTimeout(resolve, 25));

    const recovered = await recoverAdminAccount({
      email: 'recovered-preserve@example.com',
      password: secondPassword,
    });

    const stateAfter = await AdminBootstrapState.findOne({ key: 'singleton' }).lean().exec();
    assert.ok(stateAfter?.initialBootstrapCompletedAt);
    assert.equal(stateAfter.initialBootstrapCompletedAt.getTime(), originalTimestamp);
    assert.equal(String(stateAfter.initialAdminId), originalInitialAdminId);
    assert.equal(stateAfter.lastMode, 'recovery');
    assert.equal(String(stateAfter.lastProvisionedAdminId), recovered.id);
    assert.ok(stateAfter.lastProvisionedAt.getTime() > originalTimestamp);
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Initial bootstrap refuses when inactive administrator records exist without bootstrap state', async (context) => {
  const replSet = await setupReplSet(
    context,
    'admin-bootstrap-legacy-inactive-rs',
    'admin_bootstrap_legacy_inactive',
  );
  if (!replSet) return;

  try {
    const legacyHash = await hashAdminPassword(validPassword);
    await AdminUser.create({
      email: 'legacy-only-inactive@example.com',
      passwordHash: legacyHash,
      role: 'admin',
      isActive: false,
    });

    assert.equal(await AdminBootstrapState.countDocuments().exec(), 0);

    await assert.rejects(
      () =>
        provisionInitialAdmin({
          email: 'bootstrap-on-legacy@example.com',
          password: secondPassword,
        }),
      /Administrator records already exist; initial bootstrap was refused\./,
    );

    assert.equal(await AdminUser.countDocuments().exec(), 1);
    assert.equal(await AdminBootstrapState.countDocuments().exec(), 0);
    assert.equal(await AdminAuditEvent.countDocuments().exec(), 0);
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});
