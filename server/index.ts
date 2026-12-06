import './env';
import { loadConfig } from './config';
import { openDatabase } from './db';
import { createApp } from './app';
import { logError, logInfo } from './logger';

function main(): void {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  const app = createApp({ db, config });

  const server = app.listen(config.port, config.host, () => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : config.port;
    logInfo('routify_api_started', {
      host: config.host,
      port,
      database: config.databasePath,
      user: config.userId,
      timezone: process.env.TZ || 'UTC',
      ai: false,
    });
  });

  server.on('error', (error) => {
    logError('server_error', {
      message: error instanceof Error ? error.message : String(error),
    });
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exitCode = 1;
  });

  let shuttingDown = false;
  const shutdown = (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logInfo('shutting_down', { signal, exit_code: exitCode });
    const force = setTimeout(() => {
      logError('forced_shutdown');
      process.exit(1);
    }, 5000);
    force.unref();
    server.close(() => {
      try {
        db.close();
      } catch {
        // ignore
      }
      clearTimeout(force);
      logInfo('shutdown_complete');
      process.exit(exitCode);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('uncaughtException', (error) => {
    logError('uncaught_exception', {
      message: error.message,
      stack: error.stack,
    });
    shutdown('uncaughtException', 1);
  });
  process.on('unhandledRejection', (reason) => {
    logError('unhandled_rejection', {
      reason: reason instanceof Error ? reason.message : String(reason),
    });
  });
}

try {
  main();
} catch (error) {
  logError('startup_failed', {
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  process.exitCode = 1;
}
