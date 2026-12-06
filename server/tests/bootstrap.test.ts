import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bootstrap, createTestServer, request, type TestServer } from './helpers';

describe('bootstrap and health', () => {
  let server: TestServer;

  beforeEach(async () => {
    server = await createTestServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it('reports health without an AI dependency', async () => {
    const result = await request<{
      status: string;
      ai: boolean;
      timezone: string;
      database: string;
    }>(server, 'GET', '/api/health');
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('ok');
    expect(result.body.ai).toBe(false);
    expect(result.body.timezone).toBe('UTC');
    expect(result.body.database).toBe('ok');
  });

  it('creates a draft and seeds default memories on first bootstrap', async () => {
    const snapshot = await bootstrap(server);
    expect(snapshot.active_draft_id).toBe(snapshot.draft.id);
    expect(snapshot.draft.state.status).toBe('COLLECTING');
    expect(snapshot.draft.state.version).toBe(1);
    expect(snapshot.draft.messages).toEqual([]);
    expect(snapshot.draft.undo_stack).toEqual([]);
    expect(snapshot.memories).toHaveLength(3);
    expect(snapshot.memories.map((memory) => memory.slot_key).sort()).toEqual([
      'dietary',
      'hotel_tier',
      'pace',
    ]);
    expect(snapshot.drafts).toHaveLength(1);
    expect(snapshot.drafts[0].is_empty).toBe(true);
  });

  it('is idempotent across repeated bootstraps', async () => {
    const first = await bootstrap(server);
    const second = await bootstrap(server);
    expect(second.active_draft_id).toBe(first.active_draft_id);
    expect(second.draft.id).toBe(first.draft.id);
    expect(second.memories).toHaveLength(3);
    expect(second.drafts).toHaveLength(1);
  });

  it('returns the full snapshot shape', async () => {
    const snapshot = await bootstrap(server);
    expect(snapshot).toMatchObject({
      user_id: 'traveler-01',
      active_draft_id: expect.any(String),
      draft: expect.objectContaining({
        id: expect.any(String),
        state: expect.any(Object),
        messages: expect.any(Array),
        undo_stack: expect.any(Array),
      }),
      drafts: expect.any(Array),
      memories: expect.any(Array),
      pending_dry_run: null,
      meta: expect.objectContaining({
        request_id: expect.any(String),
        replayed: false,
      }),
    });
  });
});
