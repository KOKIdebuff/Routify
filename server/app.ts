import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from './config';
import { isSqliteBusy, isAppError, AppError } from './errors';
import { logError, logInfo } from './logger';
import { DraftRepository } from './db/drafts';
import { MemoryRepository } from './db/memories';
import { ActionLogRepository } from './db/actions';
import { DraftService } from './domain/draftService';
import { createApiRouter } from './api/routes';
import type { ApiErrorBody } from './types/api';

export interface AppDeps {
  db: DatabaseSync;
  config: AppConfig;
}

function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const id =
    incoming && /^[A-Za-z0-9_-]{1,100}$/.test(incoming) ? incoming : randomUUID();
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

function corsMiddleware(config: AppConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.header('origin');
    if (
      origin &&
      (config.corsOrigins.includes('*') || config.corsOrigins.includes(origin))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Request-Id');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

function loggingMiddleware(config: AppConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (config.nodeEnv === 'test') {
      next();
      return;
    }
    const startedAt = Date.now();
    res.on('finish', () => {
      const meta = {
        request_id: res.locals.requestId,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        duration_ms: Date.now() - startedAt,
      };
      if (res.statusCode >= 500) {
        logError('request_failed', meta);
      } else {
        logInfo('request', meta);
      }
    });
    next();
  };
}

function errorHandler(config: AppConfig) {
  return (error: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (res.headersSent) return;
    const requestId = String(res.locals.requestId || '');
    const isJsonParseError =
      error instanceof SyntaxError &&
      typeof error === 'object' &&
      error !== null &&
      'body' in error;

    if (isJsonParseError) {
      const body: ApiErrorBody = {
        error: { code: 'BAD_JSON', message: '请求体不是合法的 JSON' },
        request_id: requestId,
      };
      res.status(400).json(body);
      return;
    }

    const maybeBodyError = error as { type?: string; status?: number } | null;
    if (
      maybeBodyError &&
      (maybeBodyError.type === 'entity.too.large' || maybeBodyError.status === 413)
    ) {
      const body: ApiErrorBody = {
        error: { code: 'PAYLOAD_TOO_LARGE', message: '请求体超过 1MB 限制' },
        request_id: requestId,
      };
      res.status(413).json(body);
      return;
    }

    if (isAppError(error)) {
      if (error.status >= 500) {
        logError('application_error', {
          request_id: requestId,
          code: error.code,
          message: error.message,
        });
      }
      const body: ApiErrorBody = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
        request_id: requestId,
        ...(error.snapshot === undefined
          ? {}
          : { snapshot: error.snapshot as ApiErrorBody['snapshot'] }),
      };
      res.status(error.status).json(body);
      return;
    }

    if (isSqliteBusy(error)) {
      res
        .status(503)
        .setHeader('Retry-After', '1')
        .json({
          error: { code: 'DB_BUSY', message: '数据库繁忙，请稍后重试' },
          request_id: requestId,
        } satisfies ApiErrorBody);
      return;
    }

    logError('unhandled_error', {
      request_id: requestId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error && !config.isProduction ? error.stack : undefined,
    });

    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' },
      request_id: requestId,
    } satisfies ApiErrorBody);
  };
}

export function createApp(deps: AppDeps): Express {
  const { db, config } = deps;
  const drafts = new DraftRepository(db);
  const memories = new MemoryRepository(db);
  const actions = new ActionLogRepository(db);
  const service = new DraftService({ db, config, drafts, memories, actions });

  const app = express();
  app.disable('x-powered-by');
  app.use(requestIdMiddleware);
  app.use(corsMiddleware(config));
  app.use(loggingMiddleware(config));
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', createApiRouter({ db, config, service }));

  const indexFile = path.join(config.distDir, 'index.html');
  if (fs.existsSync(indexFile)) {
    app.use(express.static(config.distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(indexFile);
    });
  } else {
    app.get('/', (_req: Request, res: Response) => {
      res.json({
        service: 'routify-api',
        version: config.serviceVersion,
        message: 'API is running. Build the frontend to serve the web app from this server.',
        health: '/api/health',
        bootstrap: '/api/bootstrap',
      });
    });
  }

  app.use(errorHandler(config));
  return app;
}

export function createRepositories(db: DatabaseSync) {
  return {
    drafts: new DraftRepository(db),
    memories: new MemoryRepository(db),
    actions: new ActionLogRepository(db),
  };
}

export function createDraftService(
  db: DatabaseSync,
  config: AppConfig
): DraftService {
  const repositories = createRepositories(db);
  return new DraftService({ db, config, ...repositories });
}

export { AppError };
