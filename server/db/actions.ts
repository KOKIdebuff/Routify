import type { DatabaseSync } from 'node:sqlite';

export interface ActionLogEntry {
  actionId: string;
  draftId: string | null;
  endpoint: string;
  createdAt: number;
}

export class ActionLogRepository {
  constructor(private readonly db: DatabaseSync) {}

  find(userId: string, actionId: string): ActionLogEntry | undefined {
    const row = this.db
      .prepare(
        'SELECT action_id, draft_id, endpoint, created_at FROM action_log WHERE user_id = ? AND action_id = ?'
      )
      .get(userId, actionId) as
      | { action_id?: string; draft_id?: string | null; endpoint?: string; created_at?: number }
      | undefined;
    if (!row || !row.action_id || !row.endpoint) return undefined;
    return {
      actionId: row.action_id,
      draftId: row.draft_id ?? null,
      endpoint: row.endpoint,
      createdAt: Number(row.created_at ?? 0),
    };
  }

  insert(userId: string, actionId: string, draftId: string | null, endpoint: string): void {
    this.db
      .prepare(
        'INSERT INTO action_log (user_id, action_id, draft_id, endpoint, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(userId, actionId, draftId, endpoint, Date.now());
  }

  prune(userId: string, cutoff: number, maxPerUser: number): void {
    this.db
      .prepare('DELETE FROM action_log WHERE user_id = ? AND created_at < ?')
      .run(userId, cutoff);

    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM action_log WHERE user_id = ?')
      .get(userId) as { count?: number } | undefined;
    const count = Number(row?.count ?? 0);
    if (count <= maxPerUser) return;

    this.db
      .prepare(
        `DELETE FROM action_log
         WHERE user_id = ? AND action_id IN (
           SELECT action_id FROM action_log
           WHERE user_id = ?
           ORDER BY created_at ASC
           LIMIT ?
         )`
      )
      .run(userId, userId, count - maxPerUser);
  }
}
