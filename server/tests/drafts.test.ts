import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  actionId,
  bootstrap,
  createNewDraft,
  createTestServer,
  request,
  type TestServer,
} from './helpers';

describe('draft lifecycle and memories', () => {
  let server: TestServer;

  beforeEach(async () => {
    server = await createTestServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it('creates, switches, deletes, and reuses empty drafts', async () => {
    const start = await bootstrap(server);
    const firstId = start.active_draft_id;
    const nonEmpty = await request(server, 'POST', `/api/drafts/${firstId}/messages`, {
      action_id: actionId(),
      expected_version: 1,
      text: '我想去北京',
    });
    expect(nonEmpty.status).toBe(200);

    const second = await createNewDraft(server);
    expect(second.active_draft_id).not.toBe(firstId);
    expect(second.drafts.length).toBeGreaterThanOrEqual(2);
    expect(second.drafts.find((draft) => draft.id === firstId)?.is_empty).toBe(false);

    const switched = await request(
      server,
      'POST',
      `/api/drafts/${firstId}/activate`,
      {
        action_id: actionId(),
        expected_version: nonEmpty.body.draft.state.version,
      }
    );
    expect(switched.status).toBe(200);
    expect(switched.body.active_draft_id).toBe(firstId);
    expect(switched.body.draft.messages.length).toBeGreaterThan(0);

    const deleted = await request(server, 'DELETE', `/api/drafts/${firstId}`, {
      action_id: actionId(),
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body.active_draft_id).not.toBe(firstId);
    expect(deleted.body.drafts.some((draft) => draft.id === firstId)).toBe(false);

    const lastDraftId = deleted.body.active_draft_id;
    const deletedLast = await request(server, 'DELETE', `/api/drafts/${lastDraftId}`, {
      action_id: actionId(),
    });
    expect(deletedLast.status).toBe(200);
    expect(deletedLast.body.active_draft_id).not.toBe(lastDraftId);
    expect(deletedLast.body.draft.messages).toEqual([]);
    expect(deletedLast.body.draft.state.version).toBe(1);
  });

  it('replaces an empty active draft instead of accumulating empty drafts', async () => {
    const first = await bootstrap(server);
    const second = await createNewDraft(server);
    expect(second.active_draft_id).not.toBe(first.active_draft_id);
    expect(second.drafts).toHaveLength(1);
    expect(second.drafts[0].id).toBe(second.active_draft_id);
  });

  it('replays a draft creation action id safely', async () => {
    await bootstrap(server);
    const shared = actionId('draft');
    const first = await request(server, 'POST', '/api/drafts', {
      action_id: shared,
    });
    expect(first.status).toBe(200);
    const second = await request(server, 'POST', '/api/drafts', {
      action_id: shared,
    });
    expect(second.status).toBe(200);
    expect(second.body.meta.replayed).toBe(true);
    expect(second.body.active_draft_id).toBe(first.body.active_draft_id);
    expect(second.body.drafts).toHaveLength(1);
  });

  it('resets memories to the three defaults', async () => {
    await bootstrap(server);
    const before = server.memories.list('traveler-01');
    expect(before).toHaveLength(3);
    server.memories.replaceAll(
      'traveler-01',
      before.map((memory, index) =>
        index === 0 ? { ...memory, content: '被用户修改过的记忆' } : memory
      )
    );

    const reset = await request(server, 'POST', '/api/memories/reset', {
      action_id: actionId(),
    });
    expect(reset.status).toBe(200);
    expect(reset.body.memories).toHaveLength(3);
    expect(reset.body.memories.map((memory) => memory.content)).not.toContain(
      '被用户修改过的记忆'
    );
    expect(reset.body.memories.map((memory) => memory.slot_key).sort()).toEqual([
      'dietary',
      'hotel_tier',
      'pace',
    ]);
  });

  it('rejects mutations on a draft that is not active', async () => {
    const first = await bootstrap(server);
    const populated = await request(
      server,
      'POST',
      `/api/drafts/${first.active_draft_id}/messages`,
      {
        action_id: actionId(),
        expected_version: first.draft.state.version,
        text: '我想去北京',
      }
    );
    expect(populated.status).toBe(200);
    const second = await createNewDraft(server);
    expect(second.active_draft_id).not.toBe(first.active_draft_id);

    const result = await request(server, 'POST', `/api/drafts/${first.active_draft_id}/messages`, {
      action_id: actionId(),
      expected_version: populated.body.draft.state.version,
      text: '继续规划',
    });
    expect(result.status).toBe(409);
    expect(result.body.error?.code).toBe('DRAFT_NOT_ACTIVE');
    expect(result.body.snapshot).toBeDefined();
  });
});
