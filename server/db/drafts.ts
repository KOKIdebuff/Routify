import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../errors';
import type {
  ChatMessage,
  ItineraryState,
  PendingDryRunPreview,
  UndoEntry,
} from '../../src/types/routify';

export interface DraftRecord {
  id: string;
  userId: string;
  createdAt: number;
  updatedAt: number;
  state: ItineraryState;
  messages: ChatMessage[];
  undoStack: UndoEntry[];
  pendingDryRun: PendingDryRunPreview | null;
  pendingBaseVersion: number | null;
  cardCounter: number;
}

interface DraftRow {
  id: string;
  user_id: string;
  created_at: number;
  updated_at: number;
  state_json: string;
  messages_json: string;
  undo_stack_json: string;
  pending_dry_run_json: string | null;
  pending_base_version: number | null;
  card_counter: number;
}

function parseJson<T>(value: string, field: string, draftId: string): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new AppError(
      500,
      'INTERNAL_ERROR',
      `Corrupt ${field} JSON stored for draft ${draftId}; refusing to continue.`
    );
  }
}

export function deriveCardCounter(messages: ChatMessage[]): number {
  let max = 0;
  for (const message of messages) {
    const version = message.card?.card_version;
    if (typeof version === 'number' && Number.isFinite(version)) {
      max = Math.max(max, version);
    }
  }
  return Math.max(1, max + 1);
}

function rowToRecord(row: DraftRow): DraftRecord {
  const state = parseJson<ItineraryState>(row.state_json, 'state', row.id);
  const messages = parseJson<ChatMessage[]>(row.messages_json, 'messages', row.id);
  const undoStack = parseJson<UndoEntry[]>(row.undo_stack_json, 'undo_stack', row.id);
  const pendingDryRun = row.pending_dry_run_json
    ? parseJson<PendingDryRunPreview>(row.pending_dry_run_json, 'pending_dry_run', row.id)
    : null;

  if (
    !state ||
    typeof state !== 'object' ||
    Array.isArray(state) ||
    !state.constraints_ledger ||
    !Array.isArray(state.days)
  ) {
    throw new AppError(
      500,
      'INTERNAL_ERROR',
      `Corrupt itinerary state stored for draft ${row.id}; refusing to continue.`
    );
  }
  if (!Array.isArray(messages)) {
    throw new AppError(
      500,
      'INTERNAL_ERROR',
      `Corrupt messages stored for draft ${row.id}; refusing to continue.`
    );
  }
  if (pendingDryRun && (typeof pendingDryRun !== 'object' || Array.isArray(pendingDryRun))) {
    throw new AppError(
      500,
      'INTERNAL_ERROR',
      `Corrupt pending preview stored for draft ${row.id}; refusing to continue.`
    );
  }

  return {
    id: row.id,
    userId: row.user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    state,
    messages,
    undoStack: Array.isArray(undoStack) ? undoStack : [],
    pendingDryRun,
    pendingBaseVersion:
      row.pending_base_version === null || row.pending_base_version === undefined
        ? null
        : Number(row.pending_base_version),
    cardCounter: Math.max(Number(row.card_counter) || 1, deriveCardCounter(messages)),
  };
}

export class DraftRepository {
  constructor(private readonly db: DatabaseSync) {}

  create(record: DraftRecord): void {
    this.db
      .prepare(
        `INSERT INTO drafts (
          id, user_id, created_at, updated_at, state_json, messages_json,
          undo_stack_json, pending_dry_run_json, pending_base_version, card_counter
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.userId,
        record.createdAt,
        record.updatedAt,
        JSON.stringify(record.state),
        JSON.stringify(record.messages),
        JSON.stringify(record.undoStack),
        record.pendingDryRun ? JSON.stringify(record.pendingDryRun) : null,
        record.pendingBaseVersion,
        record.cardCounter
      );
  }

  get(userId: string, draftId: string): DraftRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM drafts WHERE id = ? AND user_id = ?')
      .get(draftId, userId) as DraftRow | undefined;
    return row ? rowToRecord(row) : undefined;
  }

  list(userId: string): DraftRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM drafts WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as unknown as DraftRow[];
    return rows.map(rowToRecord);
  }

  update(record: DraftRecord): void {
    this.db
      .prepare(
        `UPDATE drafts SET
          updated_at = ?,
          state_json = ?,
          messages_json = ?,
          undo_stack_json = ?,
          pending_dry_run_json = ?,
          pending_base_version = ?,
          card_counter = ?
        WHERE id = ? AND user_id = ?`
      )
      .run(
        record.updatedAt,
        JSON.stringify(record.state),
        JSON.stringify(record.messages),
        JSON.stringify(record.undoStack),
        record.pendingDryRun ? JSON.stringify(record.pendingDryRun) : null,
        record.pendingBaseVersion,
        record.cardCounter,
        record.id,
        record.userId
      );
  }

  delete(userId: string, draftId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM drafts WHERE id = ? AND user_id = ?')
      .run(draftId, userId);
    return Number(result.changes) > 0;
  }

  count(userId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM drafts WHERE user_id = ?')
      .get(userId) as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }
}
