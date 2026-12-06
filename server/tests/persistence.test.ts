import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  actionId,
  activeItineraryCard,
  bootstrap,
  createReadyItinerary,
  createTestServer,
  firstUnpinnedNode,
  request,
  type TestServer,
} from './helpers';

describe('SQLite persistence', () => {
  let tempDir: string | undefined;
  let firstServer: TestServer | undefined;

  afterEach(async () => {
    if (firstServer) {
      await firstServer.close();
      firstServer = undefined;
    }
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it('restores drafts, messages, cards, and undo stack after restart', async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'routify-persist-'));
    const databasePath = path.join(tempDir, 'routify.sqlite');
    firstServer = await createTestServer({
      databasePath,
      dataDir: tempDir,
      nodeEnv: 'test',
    });

    const ready = await createReadyItinerary(firstServer);
    const draftId = ready.active_draft_id;
    const card = activeItineraryCard(ready)!;
    const target = firstUnpinnedNode(card)!;

    const removed = await request(firstServer, 'POST', `/api/drafts/${draftId}/nodes/remove`, {
      action_id: actionId(),
      expected_version: ready.draft.state.version,
      card_id: card.card_id,
      day_index: target.dayIndex,
      node_id: target.nodeId,
    });
    expect(removed.status).toBe(200);
    const expectedState = removed.body.draft.state;
    const expectedMessages = removed.body.draft.messages;
    const expectedUndo = removed.body.draft.undo_stack;
    const expectedMemories = removed.body.memories;

    await firstServer.close();
    firstServer = undefined;

    const second = await createTestServer({
      databasePath,
      dataDir: tempDir,
      nodeEnv: 'test',
    });
    firstServer = second;
    const reopened = await bootstrap(second);

    expect(reopened.active_draft_id).toBe(draftId);
    expect(reopened.draft.state).toEqual(expectedState);
    expect(reopened.draft.messages).toEqual(expectedMessages);
    expect(reopened.draft.undo_stack).toEqual(expectedUndo);
    expect(reopened.memories).toEqual(expectedMemories);
    expect(activeItineraryCard(reopened)?.itinerary?.days).toEqual(
      expectedState.days
    );
  });
});
