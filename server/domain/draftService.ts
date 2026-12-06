import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config';
import {
  getActiveDraftId,
  setActiveDraftId,
  withTransaction,
} from '../db';
import type { DraftRecord, DraftRepository } from '../db/drafts';
import type { MemoryRepository } from '../db/memories';
import type { ActionLogRepository } from '../db/actions';
import { AppError } from '../errors';
import type { MemoryAtom, TripDraft } from '../../src/types/routify';
import {
  createSessionContext,
  SessionEngine,
  type SessionContext,
} from './sessionEngine';
import {
  isDraftEmpty,
  makeInitialState,
  newId,
} from './helpers';
import { buildDraftSummaries } from './summaries';
import { resetMemories } from './memoryService';
import type { SnapshotResponse } from '../types/api';

export interface DraftServiceDeps {
  db: DatabaseSync;
  config: AppConfig;
  drafts: DraftRepository;
  memories: MemoryRepository;
  actions: ActionLogRepository;
}

export interface MutationParams {
  draftId: string;
  actionId: string;
  endpoint: string;
  requestId: string;
  expectedVersion?: number;
  requireActive?: boolean;
  fn: (engine: SessionEngine, context: SessionContext) => void;
}

export class DraftService {
  constructor(private readonly deps: DraftServiceDeps) {}

  bootstrap(requestId: string): SnapshotResponse {
    return withTransaction(this.deps.db, () => {
      this.ensureActiveDraft();
      return this.buildSnapshot(undefined, requestId);
    });
  }

  getSnapshot(draftId: string | undefined, requestId: string): SnapshotResponse {
    return withTransaction(this.deps.db, () => {
      this.ensureActiveDraft();
      return this.buildSnapshot(draftId, requestId);
    });
  }

  getCandidates(
    draftId: string,
    dayIndex: number,
    nodeId: string
  ): { candidates: ReturnType<SessionEngine['getCandidates']>; state_version: number } {
    const userId = this.deps.config.userId;
    const record = this.deps.drafts.get(userId, draftId);
    if (!record) {
      throw new AppError(404, 'DRAFT_NOT_FOUND', '草稿不存在或已被删除');
    }
    const memories = this.deps.memories.list(userId);
    const pending =
      record.pendingDryRun && record.pendingBaseVersion !== null
        ? { preview: record.pendingDryRun, baseVersion: record.pendingBaseVersion }
        : null;
    const context = createSessionContext(
      this.toDraft(record),
      memories,
      pending,
      record.cardCounter
    );
    const engine = new SessionEngine(context);
    return {
      candidates: engine.getCandidates(dayIndex, nodeId),
      state_version: record.state.version,
    };
  }

  mutate(params: MutationParams): SnapshotResponse {
    return withTransaction(this.deps.db, () => {
      const userId = this.deps.config.userId;
      const existing = this.deps.actions.find(userId, params.actionId);
      if (existing) {
        this.assertReplayCompatible(
          existing.endpoint,
          existing.draftId,
          params.endpoint,
          params.draftId
        );
        return this.replaySnapshot(existing.draftId, params.requestId);
      }

      const record = this.deps.drafts.get(userId, params.draftId);
      if (!record) {
        throw new AppError(404, 'DRAFT_NOT_FOUND', '草稿不存在或已被删除');
      }
      this.normalizePending(record);

      if (params.requireActive !== false) {
        const activeDraftId = getActiveDraftId(this.deps.db, userId);
        if (activeDraftId !== params.draftId) {
          throw this.attachSnapshot(
            new AppError(409, 'DRAFT_NOT_ACTIVE', '该草稿不是当前激活草稿'),
            params.draftId,
            params.requestId
          );
        }
      }

      if (
        params.expectedVersion !== undefined &&
        record.state.version !== params.expectedVersion
      ) {
        throw this.attachSnapshot(
          new AppError(
            409,
            'VERSION_CONFLICT',
            `版本冲突：期望版本 ${params.expectedVersion}，当前版本 ${record.state.version}`,
            { expected_version: params.expectedVersion, current_version: record.state.version }
          ),
          params.draftId,
          params.requestId
        );
      }

      const memories = this.deps.memories.list(userId);
      const pending =
        record.pendingDryRun && record.pendingBaseVersion !== null
          ? { preview: record.pendingDryRun, baseVersion: record.pendingBaseVersion }
          : null;
      const context = createSessionContext(
        this.toDraft(record),
        memories,
        pending,
        record.cardCounter
      );
      const engine = new SessionEngine(context);

      try {
        params.fn(engine, context);
      } catch (error) {
        if (error instanceof AppError) {
          throw this.attachSnapshot(error, params.draftId, params.requestId);
        }
        throw error;
      }

      this.persistContext(record, context);
      this.deps.actions.insert(
        userId,
        params.actionId,
        params.draftId,
        params.endpoint
      );
      this.pruneActions();

      return this.buildSnapshot(
        params.draftId,
        params.requestId,
        context.stages.length > 0 ? context.stages : undefined
      );
    });
  }

  createDraft(
    actionId: string,
    requestId: string,
    expectedVersion?: number
  ): SnapshotResponse {
    return withTransaction(this.deps.db, () => {
      const userId = this.deps.config.userId;
      const active = this.ensureActiveDraft();

      const existing = this.deps.actions.find(userId, actionId);
      if (existing) {
        this.assertReplayCompatible(
          existing.endpoint,
          existing.draftId,
          'POST /api/drafts',
          existing.draftId
        );
        return this.replaySnapshot(existing.draftId, requestId);
      }
      if (
        expectedVersion !== undefined &&
        active.state.version !== expectedVersion
      ) {
        throw this.attachSnapshot(
          new AppError(
            409,
            'VERSION_CONFLICT',
            `版本冲突：期望版本 ${expectedVersion}，当前版本 ${active.state.version}`
          ),
          active.id,
          requestId
        );
      }

      if (isDraftEmpty(active.state, active.messages)) {
        this.deps.drafts.delete(userId, active.id);
      } else {
        const fenced: DraftRecord = {
          ...active,
          state: {
            ...active.state,
            fencing_token: active.state.fencing_token + 1,
          },
          pendingDryRun: null,
          pendingBaseVersion: null,
        };
        this.deps.drafts.update(fenced);
      }

      const fresh = this.createInitialRecord();
      this.deps.drafts.create(fresh);
      setActiveDraftId(this.deps.db, userId, fresh.id);
      this.deps.actions.insert(userId, actionId, fresh.id, 'POST /api/drafts');
      this.pruneActions();

      return this.buildSnapshot(fresh.id, requestId);
    });
  }

  activateDraft(
    draftId: string,
    actionId: string,
    requestId: string,
    expectedVersion?: number
  ): SnapshotResponse {
    return withTransaction(this.deps.db, () => {
      const userId = this.deps.config.userId;
      this.ensureActiveDraft();

      const existing = this.deps.actions.find(userId, actionId);
      if (existing) {
        this.assertReplayCompatible(
          existing.endpoint,
          existing.draftId,
          'POST /api/drafts/:id/activate',
          draftId
        );
        return this.replaySnapshot(existing.draftId, requestId);
      }

      const target = this.deps.drafts.get(userId, draftId);
      if (!target) {
        throw new AppError(404, 'DRAFT_NOT_FOUND', '草稿不存在或已被删除');
      }

      const activeId = getActiveDraftId(this.deps.db, userId);
      const active = activeId ? this.deps.drafts.get(userId, activeId) : undefined;
      if (
        expectedVersion !== undefined &&
        target.state.version !== expectedVersion
      ) {
        throw this.attachSnapshot(
          new AppError(
            409,
            'VERSION_CONFLICT',
            `版本冲突：期望版本 ${expectedVersion}，当前版本 ${target.state.version}`
          ),
          target.id,
          requestId
        );
      }

      if (active && active.id !== target.id) {
        this.deps.drafts.update({
          ...active,
          state: {
            ...active.state,
            fencing_token: active.state.fencing_token + 1,
          },
          pendingDryRun: null,
          pendingBaseVersion: null,
        });
      }

      if (active?.id !== target.id) {
        this.deps.drafts.update({
          ...target,
          state: {
            ...target.state,
            fencing_token: target.state.fencing_token + 1,
          },
          pendingDryRun: null,
          pendingBaseVersion: null,
        });
      }

      setActiveDraftId(this.deps.db, userId, target.id);
      this.deps.actions.insert(
        userId,
        actionId,
        target.id,
        'POST /api/drafts/:id/activate'
      );
      this.pruneActions();

      return this.buildSnapshot(target.id, requestId);
    });
  }

  deleteDraft(
    draftId: string,
    actionId: string,
    requestId: string
  ): SnapshotResponse {
    return withTransaction(this.deps.db, () => {
      const userId = this.deps.config.userId;
      this.ensureActiveDraft();

      const existing = this.deps.actions.find(userId, actionId);
      if (existing) {
        this.assertReplayCompatible(
          existing.endpoint,
          existing.draftId,
          'DELETE /api/drafts/:id',
          draftId
        );
        return this.replaySnapshot(existing.draftId, requestId);
      }

      const target = this.deps.drafts.get(userId, draftId);
      if (!target) {
        throw new AppError(404, 'DRAFT_NOT_FOUND', '草稿不存在或已被删除');
      }

      const activeId = getActiveDraftId(this.deps.db, userId);
      this.deps.drafts.delete(userId, draftId);

      if (activeId === draftId) {
        const remaining = this.deps.drafts.list(userId);
        if (remaining.length > 0) {
          const next = remaining[0];
          this.deps.drafts.update({
            ...next,
            state: {
              ...next.state,
              fencing_token: next.state.fencing_token + 1,
            },
            pendingDryRun: null,
            pendingBaseVersion: null,
          });
          setActiveDraftId(this.deps.db, userId, next.id);
        } else {
          const fresh = this.createInitialRecord();
          this.deps.drafts.create(fresh);
          setActiveDraftId(this.deps.db, userId, fresh.id);
        }
      }

      this.deps.actions.insert(
        userId,
        actionId,
        draftId,
        'DELETE /api/drafts/:id'
      );
      this.pruneActions();

      return this.buildSnapshot(undefined, requestId);
    });
  }

  resetMemories(actionId: string, requestId: string): SnapshotResponse {
    return withTransaction(this.deps.db, () => {
      const userId = this.deps.config.userId;
      const active = this.ensureActiveDraft();

      const existing = this.deps.actions.find(userId, actionId);
      if (existing) {
        this.assertReplayCompatible(
          existing.endpoint,
          existing.draftId,
          'POST /api/memories/reset',
          null
        );
        return this.replaySnapshot(existing.draftId, requestId);
      }

      resetMemories(this.deps.memories, userId);
      this.deps.actions.insert(userId, actionId, null, 'POST /api/memories/reset');
      this.pruneActions();

      return this.buildSnapshot(active.id, requestId);
    });
  }

  private ensureActiveDraft(): DraftRecord {
    const userId = this.deps.config.userId;
    this.deps.memories.seedDefaults(userId);

    const activeId = getActiveDraftId(this.deps.db, userId);
    if (activeId) {
      const active = this.deps.drafts.get(userId, activeId);
      if (active) {
        this.normalizePending(active);
        return active;
      }
    }

    const latest = this.deps.drafts.list(userId)[0];
    if (latest) {
      this.normalizePending(latest);
      setActiveDraftId(this.deps.db, userId, latest.id);
      return latest;
    }

    const fresh = this.createInitialRecord();
    this.deps.drafts.create(fresh);
    setActiveDraftId(this.deps.db, userId, fresh.id);
    return fresh;
  }

  private normalizePending(record: DraftRecord): void {
    let changed = false;
    let pendingDryRun = record.pendingDryRun;
    let pendingBaseVersion = record.pendingBaseVersion;

    if (pendingDryRun && pendingBaseVersion === record.state.version) {
      return;
    }
    if (pendingDryRun) {
      pendingDryRun = null;
      pendingBaseVersion = null;
      changed = true;
    }
    if (pendingBaseVersion !== null) {
      pendingBaseVersion = null;
      changed = true;
    }

    if (changed) {
      record.pendingDryRun = pendingDryRun;
      record.pendingBaseVersion = pendingBaseVersion;
      this.deps.drafts.update(record);
    }
  }

  private createInitialRecord(): DraftRecord {
    const userId = this.deps.config.userId;
    const id = newId('sess');
    const now = Date.now();
    return {
      id,
      userId,
      createdAt: now,
      updatedAt: now,
      state: makeInitialState(id),
      messages: [],
      undoStack: [],
      pendingDryRun: null,
      pendingBaseVersion: null,
      cardCounter: 1,
    };
  }

  private toDraft(record: DraftRecord): TripDraft {
    return {
      id: record.id,
      updated_at: record.updatedAt,
      state: record.state,
      messages: record.messages,
      undo_stack: record.undoStack,
    };
  }

  private persistContext(record: DraftRecord, context: SessionContext): void {
    const userId = this.deps.config.userId;
    record.state = context.draft.state;
    record.messages = context.draft.messages;
    record.undoStack = context.draft.undo_stack || [];
    const pendingValid = Boolean(
      context.pending && context.pending.baseVersion === context.draft.state.version
    );
    record.pendingDryRun = pendingValid ? context.pending!.preview : null;
    record.pendingBaseVersion = pendingValid ? context.pending!.baseVersion : null;
    record.cardCounter = context.cardCounter;
    record.updatedAt = context.draft.updated_at;

    this.deps.drafts.update(record);
    this.deps.memories.replaceAll(userId, context.memories);
  }

  private buildSnapshot(
    draftId: string | undefined,
    requestId: string,
    stages?: string[]
  ): SnapshotResponse {
    const userId = this.deps.config.userId;
    const activeId = getActiveDraftId(this.deps.db, userId);
    const active = activeId ? this.deps.drafts.get(userId, activeId) : undefined;
    if (!active) {
      throw new AppError(404, 'DRAFT_NOT_FOUND', '当前没有激活草稿');
    }

    const target = draftId ? this.deps.drafts.get(userId, draftId) : active;
    if (!target) {
      throw new AppError(404, 'DRAFT_NOT_FOUND', '草稿不存在或已被删除');
    }

    const memories: MemoryAtom[] = this.deps.memories.list(userId);
    const all = this.deps.drafts.list(userId);

    return {
      user_id: userId,
      active_draft_id: active.id,
      draft: this.toDraft(target),
      drafts: buildDraftSummaries(all, active.id),
      memories,
      pending_dry_run: target.pendingDryRun,
      meta: {
        request_id: requestId,
        replayed: false,
        ...(stages && stages.length > 0 ? { stages } : {}),
      },
    };
  }

  private markReplayed(snapshot: SnapshotResponse): SnapshotResponse {
    return {
      ...snapshot,
      meta: {
        ...snapshot.meta,
        replayed: true,
      },
    };
  }

  private assertReplayCompatible(
    loggedEndpoint: string,
    loggedDraftId: string | null,
    expectedEndpoint: string,
    expectedDraftId: string | null
  ): void {
    if (
      loggedEndpoint !== expectedEndpoint ||
      loggedDraftId !== expectedDraftId
    ) {
      throw new AppError(
        409,
        'ACTION_ID_CONFLICT',
        '该 action_id 已被其他接口或草稿使用，请为新操作生成新的 action_id',
        {
          logged_endpoint: loggedEndpoint,
          logged_draft_id: loggedDraftId,
          requested_endpoint: expectedEndpoint,
          requested_draft_id: expectedDraftId,
        }
      );
    }
  }

  private replaySnapshot(
    loggedDraftId: string | null | undefined,
    requestId: string
  ): SnapshotResponse {
    this.ensureActiveDraft();
    const target = loggedDraftId
      ? this.deps.drafts.get(this.deps.config.userId, loggedDraftId)
      : undefined;
    return this.markReplayed(
      this.buildSnapshot(target ? loggedDraftId! : undefined, requestId)
    );
  }

  private attachSnapshot(
    error: AppError,
    draftId: string | undefined,
    requestId: string
  ): AppError {
    if (error.snapshot) return error;
    try {
      const snapshot = this.buildSnapshot(draftId, requestId);
      return new AppError(
        error.status,
        error.code,
        error.message,
        error.details,
        snapshot
      );
    } catch {
      return error;
    }
  }

  private pruneActions(): void {
    this.deps.actions.prune(
      this.deps.config.userId,
      Date.now() - this.deps.config.actionTtlMs,
      this.deps.config.maxActionLogPerUser
    );
  }
}
