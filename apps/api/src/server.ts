import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertProductionReplicaSet,
  connectDatabase,
  disconnectDatabase,
} from './config/database.js';
import { env } from './config/env.js';
import { connectRateLimitRedis, disconnectRateLimitRedis } from './config/rate-limit-store.js';
import {
  createInvitationDeliveryCoordinator,
  type InvitationDeliveryCoordinator,
} from './services/admin-accounts.service.js';
import { getStoreSettings } from './services/store-settings.service.js';

export function createShutdownDependenciesHandler(
  deliveryCoordinator: Pick<InvitationDeliveryCoordinator, 'stopAndDrain'>,
  disconnectFn: () => Promise<void> = disconnectDependencies,
) {
  let shutdownPromise: Promise<void> | null = null;

  return () => {
    if (shutdownPromise) return shutdownPromise;

    shutdownPromise = (async () => {
      await deliveryCoordinator.stopAndDrain();
      await disconnectFn();
    })();

    return shutdownPromise;
  };
}

async function startServer() {
  await connectRateLimitRedis();
  const { app } = await import('./app.js');
  const databaseConnected = await connectDatabase();
  if (env.NODE_ENV === 'production' && !databaseConnected) {
    throw new Error('Production startup requires a successful MongoDB connection.');
  }
  if (databaseConnected) await assertProductionReplicaSet();
  if (databaseConnected) await getStoreSettings();

  const deliveryCoordinator = createInvitationDeliveryCoordinator();
  if (databaseConnected && env.PASSWORD_RESET_WEBHOOK_URL && env.ADMIN_INVITATION_ENCRYPTION_KEY) {
    deliveryCoordinator.start(30_000);
  }

  const server = app.listen(env.PORT, () => {
    console.log(`The Fashion Store API is listening at http://localhost:${env.PORT}`);
    console.log(`API health: http://localhost:${env.PORT}/api/v1/health`);
    console.log(`Storefront: ${env.CLIENT_URL}`);
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  const drainAndDisconnect = createShutdownDependenciesHandler(deliveryCoordinator);

  server.on('error', (error: NodeJS.ErrnoException) => {
    console.error('The API server could not listen.', {
      code: error.code ?? 'UNKNOWN',
      port: env.PORT,
    });
    process.exitCode = 1;
    void drainAndDisconnect().catch((shutdownError: unknown) => {
      console.error('Shutdown after server error failed.', {
        reason: shutdownError instanceof Error ? shutdownError.name : 'unknown',
      });
    });
  });

  let isShuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`Received ${signal}; draining API requests.`);
    const forceCloseTimer = setTimeout(() => {
      console.error('API graceful shutdown timed out; closing active connections.');
      server.closeAllConnections();
    }, 30_000);
    forceCloseTimer.unref();

    server.close(() => {
      clearTimeout(forceCloseTimer);
      void drainAndDisconnect().then(
        () => {
          process.exitCode = 0;
        },
        (error: unknown) => {
          console.error('MongoDB disconnect during shutdown failed.', {
            reason: error instanceof Error ? error.name : 'unknown',
          });
          process.exitCode = 1;
        },
      );
    });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

async function disconnectDependencies(): Promise<void> {
  const results = await Promise.allSettled([disconnectDatabase(), disconnectRateLimitRedis()]);
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('API dependency disconnect failed.', {
        reason: result.reason instanceof Error ? result.reason.name : 'unknown',
      });
    }
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  startServer().catch(async (error: unknown) => {
    console.error('Failed to start API server.', {
      reason:
        env.NODE_ENV === 'production'
          ? error instanceof Error
            ? error.name
            : 'unknown'
          : error instanceof Error
            ? error.message
            : 'unknown',
    });
    await disconnectDependencies();
    process.exitCode = 1;
  });
}
