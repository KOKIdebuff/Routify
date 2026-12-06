import { Router, type Request, type Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { checkDatabase } from '../db';
import { AppError } from '../errors';
import type { AppConfig } from '../config';
import type { DraftService } from '../domain/draftService';
import {
  actionOnlyBodySchema,
  blockedBodySchema,
  candidatesQuerySchema,
  conflictBodySchema,
  lifecycleBodySchema,
  messageBodySchema,
  nodePinBodySchema,
  nodeRemoveBodySchema,
  nodeReorderBodySchema,
  nodeSwapBodySchema,
  optionBodySchema,
  parseBody,
  previewBodySchema,
  tripParamBodySchema,
  undoBodySchema,
} from './schemas';

export interface ApiRouterDeps {
  db: DatabaseSync;
  config: AppConfig;
  service: DraftService;
}

function requestId(res: Response): string {
  return String(res.locals.requestId || '');
}

export function createApiRouter(deps: ApiRouterDeps): Router {
  const router = Router();
  const { service, db, config } = deps;

  router.get('/health', (_req: Request, res: Response) => {
    let databaseOk = false;
    try {
      databaseOk = checkDatabase(db);
    } catch {
      databaseOk = false;
    }
    res.json({
      status: databaseOk ? 'ok' : 'degraded',
      service: 'routify-api',
      version: config.serviceVersion,
      node: process.version,
      timezone: process.env.TZ || 'UTC',
      ai: false,
      database: databaseOk ? 'ok' : 'error',
      request_id: requestId(res),
    });
  });

  router.get('/bootstrap', (_req: Request, res: Response) => {
    res.json(service.bootstrap(requestId(res)));
  });

  router.get('/drafts', (_req: Request, res: Response) => {
    const snapshot = service.getSnapshot(undefined, requestId(res));
    res.json({
      user_id: snapshot.user_id,
      active_draft_id: snapshot.active_draft_id,
      drafts: snapshot.drafts,
      meta: snapshot.meta,
    });
  });

  router.post('/drafts', (req: Request, res: Response) => {
    const body = parseBody(lifecycleBodySchema, req.body);
    res.json(
      service.createDraft(body.action_id, requestId(res), body.expected_version)
    );
  });

  router.get('/drafts/:id', (req: Request, res: Response) => {
    res.json(service.getSnapshot(req.params.id, requestId(res)));
  });

  router.post('/drafts/:id/activate', (req: Request, res: Response) => {
    const body = parseBody(lifecycleBodySchema, req.body);
    res.json(
      service.activateDraft(
        req.params.id,
        body.action_id,
        requestId(res),
        body.expected_version
      )
    );
  });

  router.delete('/drafts/:id', (req: Request, res: Response) => {
    const body = parseBody(actionOnlyBodySchema, req.body);
    res.json(service.deleteDraft(req.params.id, body.action_id, requestId(res)));
  });

  router.post('/drafts/:id/messages', (req: Request, res: Response) => {
    const body = parseBody(messageBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/messages',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) => engine.handleUserMessage(body.text),
      })
    );
  });

  router.post('/drafts/:id/cards/trip-param', (req: Request, res: Response) => {
    const body = parseBody(tripParamBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/cards/trip-param',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) =>
          engine.submitTripParam(body.card_id, body.card_version, body.ledger),
      })
    );
  });

  router.post('/drafts/:id/cards/:cardId/reopen', (req: Request, res: Response) => {
    const body = parseBody(actionOnlyBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/cards/:cardId/reopen',
        requestId: requestId(res),
        fn: (engine) => engine.reopenCard(req.params.cardId),
      })
    );
  });

  router.post('/drafts/:id/cards/conflict-confirm', (req: Request, res: Response) => {
    const body = parseBody(conflictBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/cards/conflict-confirm',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) => {
          engine.assertCardVersion(body.card_id, body.card_version);
          engine.resolveConflict(body.card_id, body.option_id);
        },
      })
    );
  });

  router.post('/drafts/:id/cards/option-compare', (req: Request, res: Response) => {
    const body = parseBody(optionBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/cards/option-compare',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) => {
          engine.assertCardVersion(body.card_id, body.card_version);
          engine.selectOption(body.card_id, body.option_id);
        },
      })
    );
  });

  router.post('/drafts/:id/cards/blocked-resolve', (req: Request, res: Response) => {
    const body = parseBody(blockedBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/cards/blocked-resolve',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) => {
          engine.assertCardVersion(body.card_id, body.card_version);
          engine.resolveBlocked(body.card_id, body.resolution_id);
        },
      })
    );
  });

  router.post('/drafts/:id/nodes/pin', (req: Request, res: Response) => {
    const body = parseBody(nodePinBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/nodes/pin',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) =>
          engine.togglePin(body.card_id, body.day_index, body.node_id),
      })
    );
  });

  router.post('/drafts/:id/nodes/swap', (req: Request, res: Response) => {
    const body = parseBody(nodeSwapBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/nodes/swap',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) =>
          engine.swapNode(
            body.card_id,
            body.day_index,
            body.node_id,
            body.candidate_id
          ),
      })
    );
  });

  router.post('/drafts/:id/nodes/remove', (req: Request, res: Response) => {
    const body = parseBody(nodeRemoveBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/nodes/remove',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) =>
          engine.removeNode(body.card_id, body.day_index, body.node_id),
      })
    );
  });

  router.post('/drafts/:id/nodes/reorder', (req: Request, res: Response) => {
    const body = parseBody(nodeReorderBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/nodes/reorder',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) =>
          engine.reorderNode(
            body.card_id,
            body.day_index,
            body.node_id,
            body.direction
          ),
      })
    );
  });

  router.get('/drafts/:id/nodes/candidates', (req: Request, res: Response) => {
    const query = parseBody(candidatesQuerySchema, req.query);
    const result = service.getCandidates(
      req.params.id,
      query.day_index,
      query.node_id
    );
    res.json({
      ...result,
      meta: { request_id: requestId(res) },
    });
  });

  router.post('/drafts/:id/dry-run/confirm', (req: Request, res: Response) => {
    const body = parseBody(previewBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/dry-run/confirm',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) => engine.confirmPreview(body.preview_id),
      })
    );
  });

  router.post('/drafts/:id/dry-run/cancel', (req: Request, res: Response) => {
    const body = parseBody(previewBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/dry-run/cancel',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) => engine.cancelPreview(body.preview_id),
      })
    );
  });

  router.post('/drafts/:id/undo', (req: Request, res: Response) => {
    const body = parseBody(undoBodySchema, req.body);
    res.json(
      service.mutate({
        draftId: req.params.id,
        actionId: body.action_id,
        endpoint: 'POST /api/drafts/:id/undo',
        requestId: requestId(res),
        expectedVersion: body.expected_version,
        fn: (engine) => engine.undo(),
      })
    );
  });

  router.get('/memories', (_req: Request, res: Response) => {
    const snapshot = service.getSnapshot(undefined, requestId(res));
    res.json({
      user_id: snapshot.user_id,
      memories: snapshot.memories,
      meta: snapshot.meta,
    });
  });

  router.post('/memories/reset', (req: Request, res: Response) => {
    const body = parseBody(actionOnlyBodySchema, req.body);
    res.json(service.resetMemories(body.action_id, requestId(res)));
  });

  router.use((_req: Request, _res: Response) => {
    throw new AppError(404, 'ROUTE_NOT_FOUND', 'API 路由不存在');
  });

  return router;
}
