import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  actionId,
  activeItineraryCard,
  bootstrap,
  createReadyItinerary,
  createTestServer,
  firstUnpinnedNode,
  latestActiveCard,
  request,
  type TestServer,
} from './helpers';

describe('versioning, idempotency, and validation', () => {
  let server: TestServer;

  beforeEach(async () => {
    server = await createTestServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it('rejects stale versions and returns the latest snapshot', async () => {
    const start = await bootstrap(server);
    const first = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/messages`, {
      action_id: actionId(),
      expected_version: 1,
      text: '从上海去北京，玩4天，2人，预算8000',
    });
    expect(first.status).toBe(200);

    const stale = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/messages`, {
      action_id: actionId(),
      expected_version: 1,
      text: '预算加到9000',
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error?.code).toBe('VERSION_CONFLICT');
    expect(stale.body.snapshot).toBeDefined();
    expect(stale.body.snapshot?.draft.state.version).toBe(
      first.body.draft.state.version
    );
  });

  it('replays an action id without duplicating side effects', async () => {
    const ready = await createReadyItinerary(server);
    const card = activeItineraryCard(ready)!;
    const target = firstUnpinnedNode(card)!;
    const draftId = ready.active_draft_id;
    const duplicate = actionId('idem');
    const body = {
      action_id: duplicate,
      expected_version: ready.draft.state.version,
      card_id: card.card_id,
      day_index: target.dayIndex,
      node_id: target.nodeId,
    };

    const first = await request(server, 'POST', `/api/drafts/${draftId}/nodes/pin`, body);
    expect(first.status).toBe(200);
    const second = await request(server, 'POST', `/api/drafts/${draftId}/nodes/pin`, body);
    expect(second.status).toBe(200);
    expect(second.body.meta.replayed).toBe(true);
    expect(second.body.draft.state.version).toBe(first.body.draft.state.version);
    expect(second.body.draft.messages).toHaveLength(first.body.draft.messages.length);
  });

  it('binds an action id to its endpoint and draft', async () => {
    const start = await bootstrap(server);
    const shared = actionId('shared');
    const message = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/messages`, {
      action_id: shared,
      expected_version: 1,
      text: '从上海去成都，玩4天，2人，预算8000',
    });
    expect(message.status).toBe(200);

    const reused = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/nodes/pin`, {
      action_id: shared,
      expected_version: message.body.draft.state.version,
      day_index: 1,
      node_id: 'does-not-matter',
    });
    expect(reused.status).toBe(409);
    expect(reused.body.error?.code).toBe('ACTION_ID_CONFLICT');
  });

  it('returns structured validation errors', async () => {
    const start = await bootstrap(server);
    const empty = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/messages`, {
      action_id: actionId(),
      expected_version: 1,
      text: '   ',
    });
    expect(empty.status).toBe(422);
    expect(empty.body.error?.code).toBe('VALIDATION_ERROR');

    const tooLong = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/messages`, {
      action_id: actionId(),
      expected_version: 1,
      text: 'a'.repeat(1001),
    });
    expect(tooLong.status).toBe(422);

    const missingVersion = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/messages`, {
      action_id: actionId(),
      text: '你好',
    });
    expect(missingVersion.status).toBe(422);

    const lowBudget = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/messages`, {
      action_id: actionId(),
      expected_version: 1,
      text: '预算300',
    });
    expect(lowBudget.status).toBe(422);
    expect(lowBudget.body.error?.code).toBe('VALIDATION_ERROR');
  });

  it('rejects invalid JSON with a 400', async () => {
    const response = await fetch(`${server.baseUrl}/api/drafts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-json',
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe('BAD_JSON');
  });

  it('rejects an oversized body with 413', async () => {
    const response = await fetch(`${server.baseUrl}/api/drafts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action_id: actionId(), text: 'x'.repeat(1_100_000) }),
    });
    expect(response.status).toBe(413);
    const body = (await response.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('protects pinned nodes and rejects unknown candidates', async () => {
    const ready = await createReadyItinerary(server);
    const draftId = ready.active_draft_id;
    const card = activeItineraryCard(ready)!;
    const target = firstUnpinnedNode(card)!;

    const pinned = await request(server, 'POST', `/api/drafts/${draftId}/nodes/pin`, {
      action_id: actionId(),
      expected_version: ready.draft.state.version,
      card_id: card.card_id,
      day_index: target.dayIndex,
      node_id: target.nodeId,
    });
    expect(pinned.status).toBe(200);

    const removePinned = await request(server, 'POST', `/api/drafts/${draftId}/nodes/remove`, {
      action_id: actionId(),
      expected_version: pinned.body.draft.state.version,
      card_id: card.card_id,
      day_index: target.dayIndex,
      node_id: target.nodeId,
    });
    expect(removePinned.status).toBe(422);
    expect(removePinned.body.error?.code).toBe('NODE_PINNED');

    const updatedCard = activeItineraryCard(pinned.body)!;
    const other = firstUnpinnedNode(updatedCard, 'sight');
    if (other) {
      const invalidCandidate = await request(server, 'POST', `/api/drafts/${draftId}/nodes/swap`, {
        action_id: actionId(),
        expected_version: pinned.body.draft.state.version,
        card_id: card.card_id,
        day_index: other.dayIndex,
        node_id: other.nodeId,
        candidate_id: 'does-not-exist',
      });
      expect(invalidCandidate.status).toBe(422);
      expect(invalidCandidate.body.error?.code).toBe('CANDIDATE_NOT_FOUND');
    }
  });

  it('requires an undo entry and prevents stale card actions', async () => {
    const start = await bootstrap(server);
    const noUndo = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/undo`, {
      action_id: actionId(),
      expected_version: 1,
    });
    expect(noUndo.status).toBe(409);
    expect(noUndo.body.error?.code).toBe('NO_UNDO');

    const prompt = await request(server, 'POST', `/api/drafts/${start.active_draft_id}/messages`, {
      action_id: actionId(),
      expected_version: 1,
      text: '从上海去北京，玩4天，2人，预算8000',
    });
    expect(prompt.status).toBe(200);
    const optionCard = latestActiveCard(prompt.body, 'option_compare')!;
    const staleCard = await request(
      server,
      'POST',
      `/api/drafts/${start.active_draft_id}/cards/option-compare`,
      {
        action_id: actionId(),
        expected_version: prompt.body.draft.state.version,
        card_id: optionCard.card_id,
        card_version: optionCard.card_version + 1,
        option_id: 'bj-pkg-eco',
      }
    );
    expect(staleCard.status).toBe(409);
    expect(staleCard.body.error?.code).toBe('CARD_STALE');
  });

  it('returns 404 for unknown drafts', async () => {
    await bootstrap(server);
    const result = await request(server, 'POST', '/api/drafts/does-not-exist/messages', {
      action_id: actionId(),
      expected_version: 1,
      text: '你好',
    });
    expect(result.status).toBe(404);
    expect(result.body.error?.code).toBe('DRAFT_NOT_FOUND');
  });
});
