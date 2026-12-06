import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_MEMORIES } from '../../src/data/travelCatalog';
import type { MemoryAtom } from '../../src/types/routify';

interface MemoryRow {
  user_id: string;
  id: string;
  memory_type: MemoryAtom['memory_type'];
  scope: string;
  slot_key: string;
  label: string;
  content: string;
  value: string;
  confidence: number;
  status: MemoryAtom['status'];
  valid_until: string | null;
  updated_at: string;
}

function rowToAtom(row: MemoryRow): MemoryAtom {
  return {
    id: row.id,
    user_id: row.user_id,
    memory_type: row.memory_type,
    scope: row.scope,
    slot_key: row.slot_key,
    label: row.label,
    content: row.content,
    value: row.value,
    confidence: Number(row.confidence),
    status: row.status,
    valid_until: row.valid_until ?? undefined,
    updated_at: row.updated_at,
  };
}

export class MemoryRepository {
  constructor(private readonly db: DatabaseSync) {}

  list(userId: string): MemoryAtom[] {
    const rows = this.db
      .prepare('SELECT * FROM memories WHERE user_id = ? ORDER BY rowid ASC')
      .all(userId) as unknown as MemoryRow[];
    return rows.map(rowToAtom);
  }

  count(userId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM memories WHERE user_id = ?')
      .get(userId) as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }

  seedDefaults(userId: string): void {
    if (this.count(userId) > 0) return;
    this.insertMany(userId, DEFAULT_MEMORIES);
  }

  insertDefaults(userId: string): void {
    this.insertMany(userId, DEFAULT_MEMORIES);
  }

  replaceAll(userId: string, memories: MemoryAtom[]): void {
    this.db.prepare('DELETE FROM memories WHERE user_id = ?').run(userId);
    this.insertMany(userId, memories);
  }

  private insertMany(userId: string, memories: MemoryAtom[]): void {
    const statement = this.db.prepare(
      `INSERT INTO memories (
        user_id, id, memory_type, scope, slot_key, label, content, value,
        confidence, status, valid_until, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, id) DO UPDATE SET
        memory_type = excluded.memory_type,
        scope = excluded.scope,
        slot_key = excluded.slot_key,
        label = excluded.label,
        content = excluded.content,
        value = excluded.value,
        confidence = excluded.confidence,
        status = excluded.status,
        valid_until = excluded.valid_until,
        updated_at = excluded.updated_at`
    );

    for (const memory of memories) {
      statement.run(
        userId,
        memory.id,
        memory.memory_type,
        memory.scope,
        memory.slot_key,
        memory.label,
        memory.content,
        memory.value,
        memory.confidence,
        memory.status,
        memory.valid_until ?? null,
        memory.updated_at
      );
    }
  }
}
