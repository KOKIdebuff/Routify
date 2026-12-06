import type { DatabaseSync } from 'node:sqlite';

export const SCHEMA_VERSION = 1;

const DDL = `
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=5000;

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drafts (
  id                     TEXT PRIMARY KEY,
  user_id                TEXT NOT NULL,
  created_at             INTEGER NOT NULL,
  updated_at             INTEGER NOT NULL,
  state_json             TEXT NOT NULL,
  messages_json          TEXT NOT NULL,
  undo_stack_json        TEXT NOT NULL DEFAULT '[]',
  pending_dry_run_json   TEXT,
  pending_base_version   INTEGER,
  card_counter           INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_drafts_user_updated
  ON drafts(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS memories (
  user_id       TEXT NOT NULL,
  id            TEXT NOT NULL,
  memory_type   TEXT NOT NULL,
  scope         TEXT NOT NULL,
  slot_key      TEXT NOT NULL,
  label         TEXT NOT NULL,
  content       TEXT NOT NULL,
  value         TEXT NOT NULL,
  confidence    REAL NOT NULL,
  status        TEXT NOT NULL,
  valid_until   TEXT,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_memories_user_status
  ON memories(user_id, status);

CREATE TABLE IF NOT EXISTS action_log (
  user_id    TEXT NOT NULL,
  action_id  TEXT NOT NULL,
  draft_id   TEXT,
  endpoint   TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, action_id)
);

CREATE INDEX IF NOT EXISTS idx_action_log_created
  ON action_log(created_at);
`;

export function migrate(db: DatabaseSync): void {
  db.exec(DDL);

  const row = db
    .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
    .get() as { value?: string } | undefined;

  if (!row) {
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(
      String(SCHEMA_VERSION)
    );
    return;
  }

  const version = Number(row.value);
  if (!Number.isFinite(version)) {
    throw new Error(`Corrupt schema_version in database: ${String(row.value)}`);
  }
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `Database schema version ${version} is newer than this server supports (${SCHEMA_VERSION}).`
    );
  }
}
