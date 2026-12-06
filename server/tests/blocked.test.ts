import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  actionId,
  activeItineraryCard,
  bootstrap,
  createTestServer,
  latestActiveCard,
  request,
  type TestServer,
} from './helpers';

describe('blocked itinerary resolution', () => {
  let server: TestServer;

  beforeEach(async () => {
    server = await createTestServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it('creates a blocked card for an unaffordable package and resolves it by raising budget', async () => {
    const start = await bootstrap(server);
    const draftId = start.active_draft_id;

    const prompted = await request(server, 'POST', `/api/drafts/${draftId}/messages`, {
      action_id: actionId(),
      expected_version: start.draft.state.version,
      text: '从上海去北京，玩2天，2人，预算8000，住五星',
    });
    expect(prompted.status).toBe(200);
    const conflictCard = latestActiveCard(prompted.body, 'conflict_confirm');
    expect(conflictCard).toBeDefined();

    const resolvedConflict = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/cards/conflict-confirm`,
      {
        action_id: actionId(),
        expected_version: prompted.body.draft.state.version,
        card_id: conflictCard!.card_id,
        option_id: 'opt-keep-comfort',
      }
    );
    expect(resolvedConflict.status).toBe(200);
    const optionCard = latestActiveCard(resolvedConflict.body, 'option_compare');
    expect(optionCard).toBeDefined();

    const selected = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/cards/option-compare`,
      {
        action_id: actionId(),
        expected_version: resolvedConflict.body.draft.state.version,
        card_id: optionCard!.card_id,
        card_version: optionCard!.card_version,
        option_id: 'bj-pkg-luxury',
      }
    );
    expect(selected.status).toBe(200);
    expect(selected.body.draft.state.status).toBe('BLOCKED');

    const blockedCard = latestActiveCard(selected.body, 'blocked_resolve');
    expect(blockedCard).toBeDefined();
    expect(blockedCard?.blocked_resolve?.resolutions).toHaveLength(2);
    const resolution = blockedCard!.blocked_resolve!.resolutions.find(
      (item) => item.patch_type === 'increase_budget'
    );
    expect(resolution).toBeDefined();

    const resolved = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/cards/blocked-resolve`,
      {
        action_id: actionId(),
        expected_version: selected.body.draft.state.version,
        card_id: blockedCard!.card_id,
        card_version: blockedCard!.card_version,
        resolution_id: resolution!.id,
      }
    );
    expect(resolved.status).toBe(200);
    expect(resolved.body.draft.state.status).toBe('READY');
    const itinerary = activeItineraryCard(resolved.body);
    expect(itinerary).toBeDefined();
    expect(itinerary?.itinerary?.verifier_report.passed).toBe(true);
    expect(itinerary?.itinerary?.verifier_report.total_rules).toBe(20);
    expect((resolved.body.draft.undo_stack ?? []).length).toBeGreaterThanOrEqual(1);
    expect(resolved.body.draft.state.version).toBe(
      selected.body.draft.state.version + 1
    );
  });

  it('rejects a resolution that cannot fix the underlying rule instead of looping', async () => {
    const start = await bootstrap(server);
    const draftId = start.active_draft_id;
    const prompted = await request(server, 'POST', `/api/drafts/${draftId}/messages`, {
      action_id: actionId(),
      expected_version: 1,
      text: '从上海去北京，玩4天，2人，预算8000',
    });
    expect(prompted.status).toBe(200);
    const optionCard = latestActiveCard(prompted.body, 'option_compare');
    expect(optionCard).toBeDefined();

    const selected = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/cards/option-compare`,
      {
        action_id: actionId(),
        expected_version: prompted.body.draft.state.version,
        card_id: optionCard!.card_id,
        card_version: optionCard!.card_version,
        option_id: 'bj-pkg-eco',
      }
    );
    expect(selected.status).toBe(200);
    expect(selected.body.draft.state.status).toBe('BLOCKED');
    const blockedCard = latestActiveCard(selected.body, 'blocked_resolve');
    expect(blockedCard).toBeDefined();
    const unpinResolution = blockedCard!.blocked_resolve!.resolutions.find(
      (item) => item.patch_type === 'unpin_conflict'
    );
    expect(unpinResolution).toBeDefined();

    const unresolved = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/cards/blocked-resolve`,
      {
        action_id: actionId(),
        expected_version: selected.body.draft.state.version,
        card_id: blockedCard!.card_id,
        card_version: blockedCard!.card_version,
        resolution_id: unpinResolution!.id,
      }
    );
    expect(unresolved.status).toBe(409);
    expect(unresolved.body.error?.code).toBe('BLOCKED_UNRESOLVED');
    expect(unresolved.body.snapshot?.draft.state.version).toBe(
      selected.body.draft.state.version
    );
    expect(unresolved.body.snapshot?.draft.state.status).toBe('BLOCKED');
    expect(
      latestActiveCard(unresolved.body.snapshot!, 'blocked_resolve')?.card_id
    ).toBe(blockedCard!.card_id);
  });
});
