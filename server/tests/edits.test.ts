import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  actionId,
  activeItineraryCard,
  createReadyItinerary,
  createTestServer,
  firstUnpinnedNode,
  request,
  type TestServer,
} from './helpers';

describe('itinerary edits and multi-step undo', () => {
  let server: TestServer;

  beforeEach(async () => {
    server = await createTestServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it('pins and unpins a node without touching the undo stack', async () => {
    const ready = await createReadyItinerary(server);
    const card = activeItineraryCard(ready)!;
    const target = firstUnpinnedNode(card)!;
    const draftId = ready.active_draft_id;

    const pinned = await request(server, 'POST', `/api/drafts/${draftId}/nodes/pin`, {
      action_id: actionId(),
      expected_version: ready.draft.state.version,
      card_id: card.card_id,
      day_index: target.dayIndex,
      node_id: target.nodeId,
    });
    expect(pinned.status).toBe(200);
    expect(pinned.body.draft.state.version).toBe(ready.draft.state.version + 1);
    expect(pinned.body.draft.undo_stack).toHaveLength(0);
    const pinnedNode = pinned.body.draft.state.days
      .find((day) => day.day_index === target.dayIndex)!
      .nodes.find((node) => node.node_id === target.nodeId)!;
    expect(pinnedNode.is_pinned).toBe(true);
    expect(activeItineraryCard(pinned.body)?.itinerary?.days).toEqual(
      pinned.body.draft.state.days
    );

    const unpinned = await request(server, 'POST', `/api/drafts/${draftId}/nodes/pin`, {
      action_id: actionId(),
      expected_version: pinned.body.draft.state.version,
      card_id: card.card_id,
      day_index: target.dayIndex,
      node_id: target.nodeId,
    });
    expect(unpinned.status).toBe(200);
    expect(unpinned.body.draft.state.version).toBe(pinned.body.draft.state.version + 1);
    expect(unpinned.body.draft.undo_stack).toHaveLength(0);
    const unpinnedNode = unpinned.body.draft.state.days
      .find((day) => day.day_index === target.dayIndex)!
      .nodes.find((node) => node.node_id === target.nodeId)!;
    expect(unpinnedNode.is_pinned).toBe(false);
  });

  it('removes a node, reorders a day, and walks back both edits', async () => {
    const ready = await createReadyItinerary(server);
    const card = activeItineraryCard(ready)!;
    const target = firstUnpinnedNode(card, 'sight')!;
    const targetNode = card.itinerary!.days
      .find((day) => day.day_index === target.dayIndex)!
      .nodes.find((node) => node.node_id === target.nodeId)!;
    const draftId = ready.active_draft_id;
    const baselineDays = ready.draft.state.days;

    const removed = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/nodes/remove`,
      {
        action_id: actionId(),
        expected_version: ready.draft.state.version,
        card_id: card.card_id,
        day_index: target.dayIndex,
        node_id: target.nodeId,
      }
    );
    expect(removed.status).toBe(200);
    expect(removed.body.draft.undo_stack ?? []).toHaveLength(1);
    const undoEntry = (removed.body.draft.undo_stack ?? [])[0];
    expect(undoEntry.summary_text).toContain(targetNode.title);
    expect(undoEntry.remaining_budget).toBe(
      removed.body.draft.state.constraints_ledger.total_budget! -
        activeItineraryCard(removed.body)!.itinerary!.total_cost
    );
    expect(
      removed.body.draft.state.days
        .find((day) => day.day_index === target.dayIndex)!
        .nodes.some((node) => node.node_id === target.nodeId)
    ).toBe(false);
    expect(activeItineraryCard(removed.body)?.itinerary?.days).toEqual(
      removed.body.draft.state.days
    );

    const reorderTarget = removed.body.draft.state.days
      .map((day) => ({
        dayIndex: day.day_index,
        movable: day.nodes.find(
          (node, index) =>
            !node.is_pinned &&
            node.category !== 'flight' &&
            index < day.nodes.length - 1
        ),
      }))
      .find((entry) => Boolean(entry.movable));
    expect(reorderTarget).toBeDefined();

    const reordered = await request(
      server,
      'POST',
      `/api/drafts/${draftId}/nodes/reorder`,
      {
        action_id: actionId(),
        expected_version: removed.body.draft.state.version,
        card_id: card.card_id,
        day_index: reorderTarget!.dayIndex,
        node_id: reorderTarget!.movable!.node_id,
        direction: 'down',
      }
    );
    expect(reordered.status).toBe(200);
    expect(reordered.body.draft.undo_stack ?? []).toHaveLength(2);
    expect(activeItineraryCard(reordered.body)?.itinerary?.days).toEqual(
      reordered.body.draft.state.days
    );

    const undoneOnce = await request(server, 'POST', `/api/drafts/${draftId}/undo`, {
      action_id: actionId(),
      expected_version: reordered.body.draft.state.version,
    });
    expect(undoneOnce.status).toBe(200);
    expect(undoneOnce.body.draft.undo_stack ?? []).toHaveLength(1);
    expect(undoneOnce.body.draft.state.days).toEqual(removed.body.draft.state.days);
    expect(undoneOnce.body.draft.state.version).toBe(
      reordered.body.draft.state.version + 1
    );

    const undoneTwice = await request(server, 'POST', `/api/drafts/${draftId}/undo`, {
      action_id: actionId(),
      expected_version: undoneOnce.body.draft.state.version,
    });
    expect(undoneTwice.status).toBe(200);
    expect(undoneTwice.body.draft.undo_stack ?? []).toHaveLength(0);
    expect(undoneTwice.body.draft.state.days).toEqual(baselineDays);
    expect(activeItineraryCard(undoneTwice.body)?.itinerary?.days).toEqual(
      undoneTwice.body.draft.state.days
    );
  });
});
