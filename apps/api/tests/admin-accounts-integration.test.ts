import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AdminAuditEvent } from '../src/models/admin-audit-event.js';
import { AdminBootstrapState } from '../src/models/admin-bootstrap-state.js';
import { AdminInvitation } from '../src/models/admin-invitation.js';
import { AdminSession } from '../src/models/admin-session.js';
import { AdminUser } from '../src/models/admin-user.js';

process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = process.platform === 'win32' ? 'NUL' : '/dev/null';

const rateLimitRedis = await import('../src/config/rate-limit-store.js');
await rateLimitRedis.connectRateLimitRedis();
const [
  { app },
  { env },
  {
    DELIVERY_CLAIM_TIMEOUT_MS,
    MAX_INVITATION_DELIVERY_ATTEMPTS,
    activateAdminAccount,
    createAdminInvitation,
    deactivateAdminAccount,
    listAdminAccounts,
    processAdminInvitationDelivery,
    processPendingAdminInvitationDeliveries,
    revokeAdminInvitation,
  },
  { decryptInvitationToken, encryptInvitationToken },
  { verifyAdminPassword },
  { provisionInitialAdmin },
] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/services/admin-accounts.service.js'),
  import('../src/utils/admin-invitation-crypto.js'),
  import('../src/services/admin-auth.service.js'),
  import('../src/services/admin-bootstrap.service.js'),
]);

test.after(async () => {
  await rateLimitRedis.disconnectRateLimitRedis();
});

const validPassword = 'Admin-Accounts-Password-2026!';
const secondPassword = 'Invited-Admin-Password-2026!';
const testEncryptionKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const allowedOrigin = new URL(env.CLIENT_URL).origin;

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
    AdminSession.syncIndexes(),
    AdminAuditEvent.syncIndexes(),
    AdminBootstrapState.syncIndexes(),
    AdminInvitation.syncIndexes(),
  ]);
  return replSet;
}

async function startTestServer() {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral HTTP test server.');
  }
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

function extractSessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie, 'Expected Set-Cookie header on admin login');
  return setCookie.split(';')[0];
}

test('HTTP routes enforce authentication, CSRF, same-origin, and safe invitation/account responses', async (context) => {
  const replSet = await setupReplSet(context, 'admin-accounts-http-rs', 'admin_accounts_http');
  if (!replSet) return;

  const { server, baseUrl } = await startTestServer();
  const previousWebhook = env.PASSWORD_RESET_WEBHOOK_URL;
  const previousEncryptionKey = env.ADMIN_INVITATION_ENCRYPTION_KEY;
  const deliveredPayloads: Array<{
    type: string;
    email: string;
    invitationToken: string;
    invitationUrl: string;
  }> = [];

  const originalFetch = globalThis.fetch;
  const webhookUrl = 'https://hooks.example.test/admin-invitations';
  env.PASSWORD_RESET_WEBHOOK_URL = webhookUrl;
  env.ADMIN_INVITATION_ENCRYPTION_KEY = testEncryptionKey;

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === webhookUrl) {
      deliveredPayloads.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return originalFetch(input, init);
  };

  try {
    const primary = await provisionInitialAdmin({
      email: 'primary-admin@example.com',
      password: validPassword,
    });

    // 1. Reject unauthenticated invitation creation and account listing
    const unauthInvite = await originalFetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({ email: 'invited@example.com' }),
    });
    assert.equal(unauthInvite.status, 401);

    const unauthList = await originalFetch(`${baseUrl}/api/v1/admin/accounts`);
    assert.equal(unauthList.status, 401);

    // Sign in as primary admin
    const loginResponse = await originalFetch(`${baseUrl}/api/v1/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({ email: 'primary-admin@example.com', password: validPassword }),
    });
    assert.equal(loginResponse.status, 200);
    const cookie = extractSessionCookie(loginResponse);
    const loginBody = (await loginResponse.json()) as {
      success: true;
      data: { csrfToken: string };
    };
    const csrfToken = loginBody.data.csrfToken;

    // 2. Enforce same-origin and CSRF on authenticated mutations
    const crossOriginInvite = await originalFetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com',
        Cookie: cookie,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ email: 'invited@example.com' }),
    });
    assert.equal(crossOriginInvite.status, 403);

    const missingCsrfInvite = await originalFetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: allowedOrigin,
        Cookie: cookie,
      },
      body: JSON.stringify({ email: 'invited@example.com' }),
    });
    assert.equal(missingCsrfInvite.status, 403);

    // 3. Authenticated invitation creation succeeds without exposing token in API response
    const createInviteRes = await originalFetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: allowedOrigin,
        Cookie: cookie,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ email: ' INVITED-ADMIN@EXAMPLE.COM ' }),
    });
    assert.equal(createInviteRes.status, 201);
    const inviteBody = (await createInviteRes.json()) as {
      success: true;
      data: { invitation: { id: string; email: string; status: string; expiresAt: string } };
    };
    assert.equal(inviteBody.data.invitation.email, 'invited-admin@example.com');
    assert.equal(inviteBody.data.invitation.status, 'pending');
    assert.equal(deliveredPayloads.length, 1);
    assert.equal(deliveredPayloads[0].type, 'admin.invitation');

    const rawToken = deliveredPayloads[0].invitationToken;
    assert.ok(rawToken.length >= 32);
    assert.equal(JSON.stringify(inviteBody).includes(rawToken), false);

    // Stored invitation has hashed token only (not raw token) and ~24h expiry
    const storedInvitation = await AdminInvitation.findById(inviteBody.data.invitation.id)
      .select('+tokenHash')
      .lean()
      .exec();
    assert.ok(storedInvitation);
    assert.equal(storedInvitation.tokenHash, createHash('sha256').update(rawToken).digest('hex'));
    assert.notEqual(storedInvitation.tokenHash, rawToken);
    const ttlMs = storedInvitation.expiresAt.getTime() - storedInvitation.createdAt.getTime();
    assert.ok(ttlMs >= 23 * 60 * 60 * 1000 && ttlMs <= 25 * 60 * 60 * 1000);

    // 4. Duplicate active invitation for same email is rejected
    const duplicateInviteRes = await originalFetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: allowedOrigin,
        Cookie: cookie,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ email: 'invited-admin@example.com' }),
    });
    assert.equal(duplicateInviteRes.status, 409);

    // 5. Same-origin enforced on invitation acceptance; mismatched email rejected
    const crossOriginAccept = await originalFetch(
      `${baseUrl}/api/v1/admin/auth/invitations/accept`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
        body: JSON.stringify({
          token: rawToken,
          email: 'invited-admin@example.com',
          password: secondPassword,
        }),
      },
    );
    assert.equal(crossOriginAccept.status, 403);

    const mismatchedEmailAccept = await originalFetch(
      `${baseUrl}/api/v1/admin/auth/invitations/accept`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
        body: JSON.stringify({
          token: rawToken,
          email: 'other-email@example.com',
          password: secondPassword,
        }),
      },
    );
    assert.equal(mismatchedEmailAccept.status, 400);

    // 6. Valid invitation acceptance creates active admin with hashed password
    const acceptRes = await originalFetch(`${baseUrl}/api/v1/admin/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({
        token: rawToken,
        email: 'invited-admin@example.com',
        password: secondPassword,
      }),
    });
    assert.equal(acceptRes.status, 201);
    const acceptBody = (await acceptRes.json()) as {
      success: true;
      data: { account: { id: string; email: string; role: string; isActive: boolean } };
    };
    assert.equal(acceptBody.data.account.email, 'invited-admin@example.com');
    assert.equal(acceptBody.data.account.isActive, true);
    assert.equal(JSON.stringify(acceptBody).includes(rawToken), false);

    const invitedWithHash = await AdminUser.findById(acceptBody.data.account.id)
      .select('+passwordHash')
      .lean()
      .exec();
    assert.ok(invitedWithHash);
    assert.equal(await verifyAdminPassword(secondPassword, invitedWithHash.passwordHash), true);

    // 7. Reusing the same invitation token fails
    const reuseRes = await originalFetch(`${baseUrl}/api/v1/admin/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({
        token: rawToken,
        email: 'invited-admin@example.com',
        password: secondPassword,
      }),
    });
    assert.equal(reuseRes.status, 400);

    // 8. List admin accounts returns safe fields only (no passwordHash)
    const listRes = await originalFetch(`${baseUrl}/api/v1/admin/accounts`, {
      headers: { Cookie: cookie },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      success: true;
      data: {
        accounts: Array<Record<string, unknown>>;
      };
    };
    assert.equal(listBody.data.accounts.length, 2);
    for (const account of listBody.data.accounts) {
      assert.equal('passwordHash' in account, false);
      assert.deepEqual(
        Object.keys(account).sort(),
        ['createdAt', 'email', 'id', 'isActive', 'role', 'updatedAt'],
      );
    }

    // 9. CSRF enforced on deactivate/activate; deactivate & activate succeed with proper audit attribution
    const missingCsrfDeactivate = await originalFetch(
      `${baseUrl}/api/v1/admin/accounts/${acceptBody.data.account.id}/deactivate`,
      {
        method: 'PATCH',
        headers: { Origin: allowedOrigin, Cookie: cookie },
      },
    );
    assert.equal(missingCsrfDeactivate.status, 403);

    const deactivateRes = await originalFetch(
      `${baseUrl}/api/v1/admin/accounts/${acceptBody.data.account.id}/deactivate`,
      {
        method: 'PATCH',
        headers: { Origin: allowedOrigin, Cookie: cookie, 'X-CSRF-Token': csrfToken },
      },
    );
    assert.equal(deactivateRes.status, 200);

    // Last active admin (primary) cannot be deactivated
    const deactivateLastRes = await originalFetch(
      `${baseUrl}/api/v1/admin/accounts/${primary.id}/deactivate`,
      {
        method: 'PATCH',
        headers: { Origin: allowedOrigin, Cookie: cookie, 'X-CSRF-Token': csrfToken },
      },
    );
    assert.equal(deactivateLastRes.status, 409);

    const activateRes = await originalFetch(
      `${baseUrl}/api/v1/admin/accounts/${acceptBody.data.account.id}/activate`,
      {
        method: 'PATCH',
        headers: { Origin: allowedOrigin, Cookie: cookie, 'X-CSRF-Token': csrfToken },
      },
    );
    assert.equal(activateRes.status, 200);

    // Verify audit attribution: actorUserId is acting admin (primary), resourceId is target admin
    const deactivationAudit = await AdminAuditEvent.findOne({
      action: 'admin.account.deactivated',
    })
      .lean()
      .exec();
    assert.ok(deactivationAudit);
    assert.equal(String(deactivationAudit.actorUserId), primary.id);
    assert.equal(deactivationAudit.resourceId, acceptBody.data.account.id);
    assert.deepEqual(deactivationAudit.before, { isActive: true });
    assert.deepEqual(deactivationAudit.after, {
      isActive: false,
      email: 'invited-admin@example.com',
    });

    const activationAudit = await AdminAuditEvent.findOne({
      action: 'admin.account.activated',
    })
      .lean()
      .exec();
    assert.ok(activationAudit);
    assert.equal(String(activationAudit.actorUserId), primary.id);
    assert.equal(activationAudit.resourceId, acceptBody.data.account.id);

    const createdInvitationAudit = await AdminAuditEvent.findOne({
      action: 'admin.invitation.created',
    })
      .lean()
      .exec();
    assert.ok(createdInvitationAudit);
    assert.equal(String(createdInvitationAudit.actorUserId), primary.id);
    assert.equal(JSON.stringify(createdInvitationAudit).includes(rawToken), false);

    const acceptedInvitationAudit = await AdminAuditEvent.findOne({
      action: 'admin.invitation.accepted',
    })
      .lean()
      .exec();
    assert.ok(acceptedInvitationAudit);
    assert.equal(String(acceptedInvitationAudit.actorUserId), acceptBody.data.account.id);
    assert.equal(JSON.stringify(acceptedInvitationAudit).includes(rawToken), false);
  } finally {
    globalThis.fetch = originalFetch;
    env.PASSWORD_RESET_WEBHOOK_URL = previousWebhook;
    env.ADMIN_INVITATION_ENCRYPTION_KEY = previousEncryptionKey;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Invalid and expired invitation tokens are rejected', async (context) => {
  const replSet = await setupReplSet(context, 'admin-invite-invalid-rs', 'admin_invite_invalid');
  if (!replSet) return;

  const { server, baseUrl } = await startTestServer();
  const previousWebhook = env.PASSWORD_RESET_WEBHOOK_URL;
  const previousEncryptionKey = env.ADMIN_INVITATION_ENCRYPTION_KEY;
  const originalFetch = globalThis.fetch;
  const webhookUrl = 'https://hooks.example.test/admin-invitations-expired';
  env.PASSWORD_RESET_WEBHOOK_URL = webhookUrl;
  env.ADMIN_INVITATION_ENCRYPTION_KEY = testEncryptionKey;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === webhookUrl) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return originalFetch(input, init);
  };

  try {
    const primary = await provisionInitialAdmin({
      email: 'primary-invite@example.com',
      password: validPassword,
    });

    // Invalid token
    const invalidRes = await fetch(`${baseUrl}/api/v1/admin/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({
        token: 'z'.repeat(43),
        email: 'someone@example.com',
        password: secondPassword,
      }),
    });
    assert.equal(invalidRes.status, 400);

    // Expired token
    const expiredRawToken = 'e'.repeat(43);
    await AdminInvitation.create({
      email: 'expired-invite@example.com',
      tokenHash: createHash('sha256').update(expiredRawToken).digest('hex'),
      invitedByUserId: primary.id,
      status: 'pending',
      expiresAt: new Date(Date.now() - 60_000),
    });

    const expiredRes = await fetch(`${baseUrl}/api/v1/admin/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({
        token: expiredRawToken,
        email: 'expired-invite@example.com',
        password: secondPassword,
      }),
    });
    assert.equal(expiredRes.status, 400);
    assert.equal(await AdminUser.countDocuments({ email: 'expired-invite@example.com' }), 0);

    // Expired pending invitation does not block creating a fresh invitation for the same email
    const freshInvite = await createAdminInvitation(primary.id, 'expired-invite@example.com');
    assert.equal(freshInvite.email, 'expired-invite@example.com');
    assert.equal(freshInvite.status, 'pending');
  } finally {
    globalThis.fetch = originalFetch;
    env.PASSWORD_RESET_WEBHOOK_URL = previousWebhook;
    env.ADMIN_INVITATION_ENCRYPTION_KEY = previousEncryptionKey;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Concurrent attempts to deactivate the last active administrators never leave zero active admins', async (context) => {
  const replSet = await setupReplSet(
    context,
    'admin-concurrent-deactivate-rs',
    'admin_concurrent_deactivate',
  );
  if (!replSet) return;

  try {
    const adminA = await provisionInitialAdmin({
      email: 'admin-a@example.com',
      password: validPassword,
    });
    const adminBDoc = await AdminUser.create({
      email: 'admin-b@example.com',
      passwordHash: '$scrypt$placeholder',
      role: 'admin',
      isActive: true,
    });
    const adminBId = adminBDoc._id.toString();

    const results = await Promise.allSettled([
      deactivateAdminAccount(adminA.id, adminBId),
      deactivateAdminAccount(adminBId, adminA.id),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    const activeAdmins = await AdminUser.find({ role: 'admin', isActive: true }).lean().exec();
    assert.equal(activeAdmins.length, 1);
  } finally {
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Account state and invitation transactions roll back completely when audit creation fails', async (context) => {
  const replSet = await setupReplSet(
    context,
    'admin-accounts-rollback-rs',
    'admin_accounts_rollback',
  );
  if (!replSet) return;

  const primary = await provisionInitialAdmin({
    email: 'rollback-primary@example.com',
    password: validPassword,
  });
  const secondaryDoc = await AdminUser.create({
    email: 'rollback-secondary@example.com',
    passwordHash: '$scrypt$placeholder',
    role: 'admin',
    isActive: true,
  });
  const secondaryId = secondaryDoc._id.toString();

  const previousWebhook = env.PASSWORD_RESET_WEBHOOK_URL;
  const previousEncryptionKey = env.ADMIN_INVITATION_ENCRYPTION_KEY;
  env.PASSWORD_RESET_WEBHOOK_URL = 'https://hooks.example.test/admin-invitations-rollback';
  env.ADMIN_INVITATION_ENCRYPTION_KEY = testEncryptionKey;

  const auditMock = context.mock.method(AdminAuditEvent, 'create', async () => {
    throw new Error('Simulated audit failure');
  });

  try {
    await assert.rejects(
      () => createAdminInvitation(primary.id, 'rollback-invitee@example.com'),
      /Simulated audit failure/,
    );
    assert.equal(await AdminInvitation.countDocuments().exec(), 0);

    await assert.rejects(
      () => deactivateAdminAccount(primary.id, secondaryId),
      /Simulated audit failure/,
    );
    const accountsAfterRollback = await listAdminAccounts();
    assert.equal(
      accountsAfterRollback.find((account) => account.id === secondaryId)?.isActive,
      true,
    );

    // Restoring audit creation allows activation/deactivation to proceed cleanly
    auditMock.mock.restore();
    const deactivated = await deactivateAdminAccount(primary.id, secondaryId);
    assert.equal(deactivated.isActive, false);
    const reactivated = await activateAdminAccount(primary.id, secondaryId);
    assert.equal(reactivated.isActive, true);
  } finally {
    auditMock.mock.restore();
    env.PASSWORD_RESET_WEBHOOK_URL = previousWebhook;
    env.ADMIN_INVITATION_ENCRYPTION_KEY = previousEncryptionKey;
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Missing delivery or encryption configuration rejects invitation creation with 503', async (context) => {
  const replSet = await setupReplSet(context, 'admin-invite-config-rs', 'admin_invite_config');
  if (!replSet) return;

  const { server, baseUrl } = await startTestServer();
  const previousWebhook = env.PASSWORD_RESET_WEBHOOK_URL;
  const previousEncryptionKey = env.ADMIN_INVITATION_ENCRYPTION_KEY;

  try {
    await provisionInitialAdmin({
      email: 'config-admin@example.com',
      password: validPassword,
    });

    const loginRes = await fetch(`${baseUrl}/api/v1/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({ email: 'config-admin@example.com', password: validPassword }),
    });
    const cookie = extractSessionCookie(loginRes);
    const {
      data: { csrfToken },
    } = (await loginRes.json()) as { data: { csrfToken: string } };

    // Missing webhook URL
    env.PASSWORD_RESET_WEBHOOK_URL = undefined;
    env.ADMIN_INVITATION_ENCRYPTION_KEY = testEncryptionKey;
    const noWebhookRes = await fetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: allowedOrigin,
        Cookie: cookie,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ email: 'new-admin@example.com' }),
    });
    assert.equal(noWebhookRes.status, 503);
    assert.equal(await AdminInvitation.countDocuments().exec(), 0);

    // Missing encryption key
    env.PASSWORD_RESET_WEBHOOK_URL = 'https://hooks.example.test/admin-invitations';
    env.ADMIN_INVITATION_ENCRYPTION_KEY = undefined;
    const noKeyRes = await fetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: allowedOrigin,
        Cookie: cookie,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ email: 'new-admin@example.com' }),
    });
    assert.equal(noKeyRes.status, 503);
    assert.equal(await AdminInvitation.countDocuments().exec(), 0);

    // Invalid encryption key
    env.ADMIN_INVITATION_ENCRYPTION_KEY = 'invalid-key';
    const badKeyRes = await fetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: allowedOrigin,
        Cookie: cookie,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ email: 'new-admin@example.com' }),
    });
    assert.equal(badKeyRes.status, 503);
    assert.equal(await AdminInvitation.countDocuments().exec(), 0);
  } finally {
    env.PASSWORD_RESET_WEBHOOK_URL = previousWebhook;
    env.ADMIN_INVITATION_ENCRYPTION_KEY = previousEncryptionKey;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Encrypted token persistence, bounded retries, timeout handling, interrupted recovery, and no log leakage', async (context) => {
  const replSet = await setupReplSet(context, 'admin-invite-outbox-rs', 'admin_invite_outbox');
  if (!replSet) return;

  const previousWebhook = env.PASSWORD_RESET_WEBHOOK_URL;
  const previousEncryptionKey = env.ADMIN_INVITATION_ENCRYPTION_KEY;
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const capturedErrorLogs: string[] = [];

  console.error = (...args: unknown[]) => {
    capturedErrorLogs.push(args.map((arg) => JSON.stringify(arg)).join(' '));
  };

  env.PASSWORD_RESET_WEBHOOK_URL = 'https://hooks.example.test/outbox';
  env.ADMIN_INVITATION_ENCRYPTION_KEY = testEncryptionKey;

  try {
    // Verify encryption/decryption round-trip and AAD binding
    const sampleId = new mongoose.Types.ObjectId().toString();
    const sampleToken = 'sample-raw-token-for-encryption-check-1234';
    const ciphertext = encryptInvitationToken(sampleToken, sampleId, 'aad@example.com');
    assert.equal(ciphertext.includes(sampleToken), false);
    assert.match(ciphertext, /^v1:[a-f\d]{24}:[a-f\d]{32}:[a-f\d]+$/);
    assert.equal(decryptInvitationToken(ciphertext, sampleId, 'aad@example.com'), sampleToken);
    assert.throws(() => decryptInvitationToken(ciphertext, sampleId, 'other@example.com'));

    const primary = await provisionInitialAdmin({
      email: 'outbox-primary@example.com',
      password: validPassword,
    });

    // 1. Non-2xx response schedules retry, retains encrypted token (no plaintext), and succeeds on retry
    let attemptNumber = 0;
    let deliveredToken = '';
    globalThis.fetch = async (_input, init) => {
      attemptNumber += 1;
      const body = JSON.parse(String(init?.body)) as { invitationToken: string };
      deliveredToken = body.invitationToken;
      if (attemptNumber === 1) {
        return new Response('Bad Gateway', { status: 502 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const created = await createAdminInvitation(primary.id, 'retry-success@example.com');
    assert.equal(created.deliveryStatus, 'retry_scheduled');

    const storedQueued = await AdminInvitation.findById(created.id)
      .select('+encryptedToken +tokenHash')
      .lean()
      .exec();
    assert.ok(storedQueued);
    assert.equal(storedQueued.deliveryStatus, 'retry_scheduled');
    assert.equal(storedQueued.deliveryAttempts, 1);
    assert.equal(storedQueued.deliveryLastError, 'http_502');
    assert.ok(storedQueued.encryptedToken);
    assert.equal(storedQueued.encryptedToken.includes(deliveredToken), false);
    assert.equal(JSON.stringify(storedQueued).includes(deliveredToken), false);
    assert.equal(
      decryptInvitationToken(storedQueued.encryptedToken, created.id, 'retry-success@example.com'),
      deliveredToken,
    );

    const retryResult = await processAdminInvitationDelivery(created.id, { retryDelayMs: 0 });
    // deliveryNextAttemptAt is in the future from initial attempt; set it due now to simulate elapsed backoff
    assert.equal(retryResult.attempted, false);
    await AdminInvitation.updateOne(
      { _id: created.id },
      { $set: { deliveryNextAttemptAt: new Date(Date.now() - 1000) } },
    ).exec();
    const dueRetry = await processPendingAdminInvitationDeliveries({ retryDelayMs: 0 });
    assert.equal(dueRetry, 1);

    const storedDelivered = await AdminInvitation.findById(created.id)
      .select('+encryptedToken')
      .lean()
      .exec();
    assert.ok(storedDelivered);
    assert.equal(storedDelivered.deliveryStatus, 'delivered');
    assert.equal(storedDelivered.deliveryAttempts, 2);
    assert.ok(storedDelivered.deliveredAt);
    assert.equal(storedDelivered.encryptedToken, null);

    // 2. Timeout / ambiguous delivery outcome keeps status pending so recipient can still accept
    let timeoutToken = '';
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { invitationToken: string };
      timeoutToken = body.invitationToken;
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    };

    const timedOutInvite = await createAdminInvitation(primary.id, 'timeout-ambig@example.com');
    assert.equal(timedOutInvite.deliveryStatus, 'retry_scheduled');
    const storedTimedOut = await AdminInvitation.findById(timedOutInvite.id).lean().exec();
    assert.ok(storedTimedOut);
    assert.equal(storedTimedOut.status, 'pending');
    assert.equal(storedTimedOut.deliveryLastError, 'TimeoutError');

    // Recipient accepts despite timeout (ambiguous delivery reached recipient)
    const acceptedAfterTimeout = await (
      await import('../src/services/admin-accounts.service.js')
    ).acceptAdminInvitation(timeoutToken, 'timeout-ambig@example.com', secondPassword);
    assert.equal(acceptedAfterTimeout.email, 'timeout-ambig@example.com');

    // 3. Bounded retry exhaustion marks failed and scrubs encryptedToken
    let boundedToken = '';
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { invitationToken: string };
      boundedToken = body.invitationToken;
      return new Response('Service Unavailable', { status: 503 });
    };

    const boundedInvite = await createAdminInvitation(primary.id, 'bounded-fail@example.com');
    assert.equal(boundedInvite.deliveryStatus, 'retry_scheduled');

    for (let i = 2; i <= MAX_INVITATION_DELIVERY_ATTEMPTS; i += 1) {
      await AdminInvitation.updateOne(
        { _id: boundedInvite.id },
        { $set: { deliveryNextAttemptAt: new Date(Date.now() - 1000) } },
      ).exec();
      await processAdminInvitationDelivery(boundedInvite.id, { retryDelayMs: 0 });
    }

    const storedFailed = await AdminInvitation.findById(boundedInvite.id)
      .select('+encryptedToken')
      .lean()
      .exec();
    assert.ok(storedFailed);
    assert.equal(storedFailed.deliveryStatus, 'failed');
    assert.equal(storedFailed.deliveryAttempts, MAX_INVITATION_DELIVERY_ATTEMPTS);
    assert.equal(storedFailed.encryptedToken, null);

    // Further attempts do not exceed MAX_INVITATION_DELIVERY_ATTEMPTS
    const extraAttempt = await processAdminInvitationDelivery(boundedInvite.id, { retryDelayMs: 0 });
    assert.equal(extraAttempt.attempted, false);

    // 4. Recovery after interrupted delivery processing (stale 'delivering' claim)
    let recoveredDeliveryToken = '';
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { invitationToken: string };
      recoveredDeliveryToken = body.invitationToken;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const staleId = new mongoose.Types.ObjectId();
    const staleRawToken = 'stale-interrupted-delivery-token-1234567890';
    await AdminInvitation.create({
      _id: staleId,
      email: 'interrupted-delivery@example.com',
      tokenHash: (await import('../src/services/admin-auth.service.js')).hashOpaqueToken(
        staleRawToken,
      ),
      encryptedToken: encryptInvitationToken(
        staleRawToken,
        staleId.toString(),
        'interrupted-delivery@example.com',
      ),
      invitedByUserId: primary.id,
      status: 'pending',
      deliveryStatus: 'delivering',
      deliveryAttempts: 1,
      deliveryClaimedAt: new Date(Date.now() - DELIVERY_CLAIM_TIMEOUT_MS - 5000),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    const recoveredCount = await processPendingAdminInvitationDeliveries();
    assert.equal(recoveredCount, 1);
    assert.equal(recoveredDeliveryToken, staleRawToken);

    const recoveredDoc = await AdminInvitation.findById(staleId).lean().exec();
    assert.ok(recoveredDoc);
    assert.equal(recoveredDoc.deliveryStatus, 'delivered');
    assert.equal(recoveredDoc.deliveryAttempts, 2);

    // 5. Verify no raw token leaked into any captured error logs
    const combinedLogs = capturedErrorLogs.join('\n');
    for (const secret of [deliveredToken, timeoutToken, boundedToken, staleRawToken]) {
      assert.equal(combinedLogs.includes(secret), false);
    }
  } finally {
    console.error = originalConsoleError;
    globalThis.fetch = originalFetch;
    env.PASSWORD_RESET_WEBHOOK_URL = previousWebhook;
    env.ADMIN_INVITATION_ENCRYPTION_KEY = previousEncryptionKey;
    await mongoose.disconnect();
    await replSet.stop();
  }
});

test('Invitation revocation enforces auth, CSRF, same-origin, blocks acceptance, allows replacement, and handles concurrency & rollback', async (context) => {
  const replSet = await setupReplSet(context, 'admin-invite-revoke-rs', 'admin_invite_revoke');
  if (!replSet) return;

  const { server, baseUrl } = await startTestServer();
  const previousWebhook = env.PASSWORD_RESET_WEBHOOK_URL;
  const previousEncryptionKey = env.ADMIN_INVITATION_ENCRYPTION_KEY;
  const originalFetch = globalThis.fetch;
  const issuedTokens: string[] = [];

  const webhookUrl = 'https://hooks.example.test/revoke-test';
  env.PASSWORD_RESET_WEBHOOK_URL = webhookUrl;
  env.ADMIN_INVITATION_ENCRYPTION_KEY = testEncryptionKey;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === webhookUrl) {
      const body = JSON.parse(String(init?.body)) as { invitationToken: string };
      issuedTokens.push(body.invitationToken);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return originalFetch(input, init);
  };

  try {
    const primary = await provisionInitialAdmin({
      email: 'revoke-primary@example.com',
      password: validPassword,
    });

    const loginRes = await fetch(`${baseUrl}/api/v1/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({ email: 'revoke-primary@example.com', password: validPassword }),
    });
    const cookie = extractSessionCookie(loginRes);
    const {
      data: { csrfToken },
    } = (await loginRes.json()) as { data: { csrfToken: string } };

    // Create invitation
    const inviteRes = await fetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: allowedOrigin,
        Cookie: cookie,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ email: 'revoke-target@example.com' }),
    });
    assert.equal(inviteRes.status, 201);
    const {
      data: { invitation },
    } = (await inviteRes.json()) as { data: { invitation: { id: string } } };
    const firstToken = issuedTokens[0];

    // Unauthenticated revocation rejected
    const unauthRevoke = await fetch(
      `${baseUrl}/api/v1/admin/accounts/invitations/${invitation.id}/revoke`,
      {
        method: 'POST',
        headers: { Origin: allowedOrigin },
      },
    );
    assert.equal(unauthRevoke.status, 401);

    // Cross-origin revocation rejected
    const crossOriginRevoke = await fetch(
      `${baseUrl}/api/v1/admin/accounts/invitations/${invitation.id}/revoke`,
      {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example.com',
          Cookie: cookie,
          'X-CSRF-Token': csrfToken,
        },
      },
    );
    assert.equal(crossOriginRevoke.status, 403);

    // Missing CSRF revocation rejected
    const missingCsrfRevoke = await fetch(
      `${baseUrl}/api/v1/admin/accounts/invitations/${invitation.id}/revoke`,
      {
        method: 'POST',
        headers: { Origin: allowedOrigin, Cookie: cookie },
      },
    );
    assert.equal(missingCsrfRevoke.status, 403);

    // Authenticated revocation succeeds without exposing token
    const revokeRes = await fetch(
      `${baseUrl}/api/v1/admin/accounts/invitations/${invitation.id}/revoke`,
      {
        method: 'POST',
        headers: { Origin: allowedOrigin, Cookie: cookie, 'X-CSRF-Token': csrfToken },
      },
    );
    assert.equal(revokeRes.status, 200);
    const revokeBody = (await revokeRes.json()) as {
      success: true;
      data: { invitation: { id: string; status: string; revokedAt: string } };
    };
    assert.equal(revokeBody.data.invitation.status, 'revoked');
    assert.equal(JSON.stringify(revokeBody).includes(firstToken), false);

    const revokedDoc = await AdminInvitation.findById(invitation.id)
      .select('+encryptedToken')
      .lean()
      .exec();
    assert.ok(revokedDoc);
    assert.equal(revokedDoc.status, 'revoked');
    assert.ok(revokedDoc.revokedAt);
    assert.equal(String(revokedDoc.revokedByUserId), primary.id);
    assert.equal(revokedDoc.encryptedToken, null);

    // Audit event recorded
    const revokeAudit = await AdminAuditEvent.findOne({
      action: 'admin.invitation.revoked',
      resourceId: invitation.id,
    })
      .lean()
      .exec();
    assert.ok(revokeAudit);
    assert.equal(String(revokeAudit.actorUserId), primary.id);
    assert.equal(JSON.stringify(revokeAudit).includes(firstToken), false);

    // Revoking again returns 409
    const doubleRevoke = await fetch(
      `${baseUrl}/api/v1/admin/accounts/invitations/${invitation.id}/revoke`,
      {
        method: 'POST',
        headers: { Origin: allowedOrigin, Cookie: cookie, 'X-CSRF-Token': csrfToken },
      },
    );
    assert.equal(doubleRevoke.status, 409);

    // Acceptance of revoked invitation is rejected
    const acceptRevoked = await fetch(`${baseUrl}/api/v1/admin/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({
        token: firstToken,
        email: 'revoke-target@example.com',
        password: secondPassword,
      }),
    });
    assert.equal(acceptRevoked.status, 400);

    // Replacement invitation for the same email succeeds
    const replacementRes = await fetch(`${baseUrl}/api/v1/admin/accounts/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: allowedOrigin,
        Cookie: cookie,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ email: 'revoke-target@example.com' }),
    });
    assert.equal(replacementRes.status, 201);
    const {
      data: { invitation: replacementInvite },
    } = (await replacementRes.json()) as { data: { invitation: { id: string } } };
    const replacementToken = issuedTokens[1];

    // Concurrent acceptance and revocation: only one succeeds
    const { acceptAdminInvitation } = await import('../src/services/admin-accounts.service.js');
    const raceResults = await Promise.allSettled([
      acceptAdminInvitation(replacementToken, 'revoke-target@example.com', secondPassword),
      revokeAdminInvitation(primary.id, replacementInvite.id),
    ]);
    assert.equal(raceResults.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(raceResults.filter((r) => r.status === 'rejected').length, 1);

    // Transaction rollback when audit creation fails during revocation
    const rollbackInvite = await createAdminInvitation(primary.id, 'revoke-rollback@example.com');
    const auditMock = context.mock.method(AdminAuditEvent, 'create', async () => {
      throw new Error('Simulated revoke audit failure');
    });
    try {
      await assert.rejects(
        () => revokeAdminInvitation(primary.id, rollbackInvite.id),
        /Simulated revoke audit failure/,
      );
      const stillPending = await AdminInvitation.findById(rollbackInvite.id).lean().exec();
      assert.ok(stillPending);
      assert.equal(stillPending.status, 'pending');
      assert.equal(stillPending.revokedAt, null);
    } finally {
      auditMock.mock.restore();
    }
  } finally {
    globalThis.fetch = originalFetch;
    env.PASSWORD_RESET_WEBHOOK_URL = previousWebhook;
    env.ADMIN_INVITATION_ENCRYPTION_KEY = previousEncryptionKey;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await mongoose.disconnect();
    await replSet.stop();
  }
});
