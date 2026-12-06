import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  actionId,
  activeItineraryCard,
  createReadyItinerary,
  createTestServer,
  latestActiveCard,
  request,
  type TestServer,
} from './helpers';
import type { SwapCandidateOption } from '../../src/types/routify';

async function findBudgetRaisingCandidate(
  server: TestServer,
  draftId: string,
  card: NonNullable<ReturnType<typeof activeItineraryCard>>
): Promise<{
  dayIndex: number;
  nodeId: string;
  candidate: SwapCandidateOption;
} | null> {
  for (const day of card.itinerary?.days || []) {
    for (const node of day.nodes) {
      if (node.is_pinned || node.category === 'flight') continue;
      const response = await request<{ candidates: SwapCandidateOption[] }>(
        server,
        'GET',
        `/api/drafts/${draftId}/nodes/candidates?day_index=${day.day_index}&node_id=${node.node_id}`
      );
      if (response.status !== 200) continue;
      const candidate = response.body.candidates.find(
        (item) => item.cost_delta > 0 || item.has_budget_overrun
      );
      if (candidate) {
        return { dayIndex: day.day_index, nodeId: node.node_id, candidate };
      }
    }
  }
  return null;
}

function shrinkBudgetToCurrentCost(server: TestServer, draftId: string, cardId: string) {
  const record = server.drafts.get('traveler-01', draftId);
  if (!record) throw new Error('draft missing');
  const itineraryCard = record.messages
    .map((message) => message.card)
    .find((candidate) => candidate?.card_id === cardId);
  const totalCost = itineraryCard?.itinerary?.total_cost;
  if (typeof totalCost !== 'number') throw new Error('itinerary card missing');

  record.state = {
    ...record.state,
    constraints_ledger: {
      ...record.state.constraints_ledger,
      total_budget: totalCost,
    },
  };
  record.messages = record.messages.map((message) => {
    if (message.card?.card_id !== cardId || !message.card.itinerary) return message;
    return {
      ...message,
      card: {
        ...message.card,
        itinerary: { ...message.card.itinerary, total_budget: totalCost },
      },
    };
  });
  server.drafts.update(record);
}

describe('dry-run confirmation gate', () => {
  let server: TestServer;

  beforeEach(async () => {
    server = await createTestServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it('stages a collateral edit, cancels with zero side effects, then confirms', async () => {
    const ready = await createReadyItinerary(server);
    const draftId = ready.active_draft_id;
    const card = activeItineraryCard(ready)!;
    shrinkBudgetToCurrentCost(server, draftId, card.card_id);

    const target = await findBudgetRaisingCandidate(server, draftId, card);
    expect(target).not.toBeNull();

    const beforeState = await request(server, 'GET', `/api/drafts/${draftId}`);
    expect(beforeState.status).toBe(200);
    const beforeDays = beforeState.body.draft.state.days;
    const beforeVersion = beforeState.body.draft.state.version;
    const beforeUndo = (beforeState.body.draft.undo_stack ?? []).length;

    const staged = await request(server, 'POST', `/api/drafts/${draftId}/nodes/swap`, {
      action_id: actionId(),
      expected_version: beforeVersion,
      card_id: card.card_id,
      day_index: target!.dayIndex,
      node_id: target!.nodeId,
      candidate_id: target!.candidate.candidate_id,
    });
    expect(staged.status).toBe(200);
    expect(staged.body.pending_dry_run).not.toBeNull();
    expect(staged.body.pending_dry_run?.preview_id).toBeTruthy();
    expect(staged.body.draft.state.days).toEqual(beforeDays);
    expect(staged.body.draft.state.version).toBe(beforeVersion);
    expect(staged.body.draft.undo_stack ?? []).toHaveLength(beforeUndo);

    const cancelled = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/dry-run/cancel`,
      {
        action_id: actionId(),
        expected_version: beforeVersion,
        preview_id: staged.body.pending_dry_run!.preview_id,
      }
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.pending_dry_run).toBeNull();
    expect(cancelled.body.draft.state.days).toEqual(beforeDays);
    expect(cancelled.body.draft.undo_stack ?? []).toHaveLength(beforeUndo);

    const stagedAgain = await request(server, 'POST', `/api/drafts/${draftId}/nodes/swap`, {
      action_id: actionId(),
      expected_version: beforeVersion,
      card_id: card.card_id,
      day_index: target!.dayIndex,
      node_id: target!.nodeId,
      candidate_id: target!.candidate.candidate_id,
    });
    expect(stagedAgain.status).toBe(200);
    expect(stagedAgain.body.pending_dry_run).not.toBeNull();

    const confirmed = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/dry-run/confirm`,
      {
        action_id: actionId(),
        expected_version: beforeVersion,
        preview_id: stagedAgain.body.pending_dry_run!.preview_id,
      }
    );
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.pending_dry_run).toBeNull();
    expect(confirmed.body.draft.state.version).toBe(beforeVersion + 1);
    expect(confirmed.body.draft.undo_stack ?? []).toHaveLength(beforeUndo + 1);
    expect(confirmed.body.draft.state.days).not.toEqual(beforeDays);
    if (confirmed.body.draft.state.status === 'READY') {
      expect(activeItineraryCard(confirmed.body)?.itinerary?.days).toEqual(
        confirmed.body.draft.state.days
      );
    } else {
      expect(latestActiveCard(confirmed.body, 'blocked_resolve')).toBeDefined();
    }
  });

  it('invalidates a staged preview when another mutation occurs', async () => {
    const ready = await createReadyItinerary(server);
    const draftId = ready.active_draft_id;
    const card = activeItineraryCard(ready)!;
    shrinkBudgetToCurrentCost(server, draftId, card.card_id);
    const target = await findBudgetRaisingCandidate(server, draftId, card);
    expect(target).not.toBeNull();

    const staged = await request(server, 'POST', `/api/drafts/${draftId}/nodes/swap`, {
      action_id: actionId(),
      expected_version: ready.draft.state.version,
      card_id: card.card_id,
      day_index: target!.dayIndex,
      node_id: target!.nodeId,
      candidate_id: target!.candidate.candidate_id,
    });
    expect(staged.status).toBe(200);
    expect(staged.body.pending_dry_run).not.toBeNull();

    const pinTarget = staged.body.draft.state.days
      .flatMap((day) => day.nodes.map((node) => ({ day, node })))
      .find(({ node }) => !node.is_pinned && node.category !== 'flight');
    expect(pinTarget).toBeDefined();

    const pinned = await request(server, 'POST', `/api/drafts/${draftId}/nodes/pin`, {
      action_id: actionId(),
      expected_version: staged.body.draft.state.version,
      card_id: card.card_id,
      day_index: pinTarget!.day.day_index,
      node_id: pinTarget!.node.node_id,
    });
    expect(pinned.status).toBe(200);
    expect(pinned.body.pending_dry_run).toBeNull();

    const staleConfirm = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/dry-run/confirm`,
      {
        action_id: actionId(),
        expected_version: pinned.body.draft.state.version,
        preview_id: staged.body.pending_dry_run!.preview_id,
      }
    );
    expect(staleConfirm.status).toBe(409);
    expect(staleConfirm.body.error?.code).toBe('PREVIEW_NOT_FOUND');
  });
});
