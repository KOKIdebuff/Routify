import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { createApp } from '../app';
import { loadConfig, type AppConfig } from '../config';
import { openDatabase } from '../db';
import { DraftRepository } from '../db/drafts';
import { MemoryRepository } from '../db/memories';
import { ActionLogRepository } from '../db/actions';
import type { EmbeddedCard, EmbeddedCard as Card, CardType } from '../../src/types/routify';
import type { SnapshotResponse } from '../types/api';
import type { ApiErrorBody } from '../types/api';

export interface TestServer {
  baseUrl: string;
  db: DatabaseSync;
  config: AppConfig;
  drafts: DraftRepository;
  memories: MemoryRepository;
  actions: ActionLogRepository;
  close: () => Promise<void>;
}

export type ApiResponseBody = SnapshotResponse & Partial<ApiErrorBody>;

export interface ApiResult<T = ApiResponseBody> {
  status: number;
  body: T;
}

export async function createTestServer(
  overrides: Partial<AppConfig> = {}
): Promise<TestServer> {
  const config = loadConfig({
    databasePath: ':memory:',
    nodeEnv: 'test',
    isProduction: false,
    dataDir: path.join(os.tmpdir(), 'routify-test-data'),
    distDir: path.join(os.tmpdir(), 'routify-test-dist'),
    userId: 'traveler-01',
    ...overrides,
  });
  const db = openDatabase(config.databasePath);
  const drafts = new DraftRepository(db);
  const memories = new MemoryRepository(db);
  const actions = new ActionLogRepository(db);
  const app = createApp({ db, config });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    db,
    config,
    drafts,
    memories,
    actions,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      db.close();
    },
  };
}

export async function request<T = ApiResponseBody>(
  server: TestServer,
  method: string,
  urlPath: string,
  body?: unknown
): Promise<ApiResult<T>> {
  const response = await fetch(`${server.baseUrl}${urlPath}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as T) : (null as unknown);
  return { status: response.status, body: parsed as T };
}

export async function bootstrap(server: TestServer): Promise<SnapshotResponse> {
  const result = await request(server, 'GET', '/api/bootstrap');
  if (result.status !== 200) {
    throw new Error(`bootstrap failed: ${result.status} ${JSON.stringify(result.body)}`);
  }
  return result.body;
}

export function actionId(prefix = 'act'): string {
  return `${prefix}-${randomUUID()}`;
}

export function activeDraft(snapshot: SnapshotResponse) {
  return snapshot.draft;
}

export function cardsOf(snapshot: SnapshotResponse): EmbeddedCard[] {
  return snapshot.draft.messages
    .map((message) => message.card)
    .filter((card): card is EmbeddedCard => Boolean(card));
}

export function latestCard(
  snapshot: SnapshotResponse,
  type: CardType
): Card | undefined {
  for (let index = snapshot.draft.messages.length - 1; index >= 0; index -= 1) {
    const card = snapshot.draft.messages[index].card;
    if (card?.card_type === type) return card;
  }
  return undefined;
}

export function latestActiveCard(
  snapshot: SnapshotResponse,
  type: CardType
): Card | undefined {
  const card = latestCard(snapshot, type);
  return card?.status === 'active' ? card : undefined;
}

export function verifierPassed(snapshot: SnapshotResponse): boolean {
  const card = latestCard(snapshot, 'itinerary');
  return Boolean(card?.itinerary?.verifier_report?.passed);
}

export function activeItineraryCard(snapshot: SnapshotResponse): Card | undefined {
  for (let index = snapshot.draft.messages.length - 1; index >= 0; index -= 1) {
    const card = snapshot.draft.messages[index].card;
    if (card?.card_type === 'itinerary' && card.status === 'active') return card;
  }
  return undefined;
}

export function firstUnpinnedNode(
  card: EmbeddedCard,
  category?: 'sight' | 'dining'
): { dayIndex: number; nodeId: string } | undefined {
  for (const day of card.itinerary?.days || []) {
    for (const node of day.nodes) {
      if (node.is_pinned || node.category === 'flight') continue;
      if (category && node.category !== category) continue;
      return { dayIndex: day.day_index, nodeId: node.node_id };
    }
  }
  return undefined;
}

export async function createNewDraft(server: TestServer): Promise<SnapshotResponse> {
  const result = await request(server, 'POST', '/api/drafts', {
    action_id: actionId('draft'),
  });
  if (result.status !== 200) {
    throw new Error(`create draft failed: ${result.status} ${JSON.stringify(result.body)}`);
  }
  return result.body;
}

export async function createReadyItinerary(
  server: TestServer
): Promise<SnapshotResponse> {
  const start = await bootstrap(server);
  const prompt = await request(
    server,
    'POST',
    `/api/drafts/${start.active_draft_id}/messages`,
    {
      action_id: actionId(),
      expected_version: start.draft.state.version,
      text: '从上海去成都，玩4天，2人，预算8000',
    }
  );
  if (prompt.status !== 200) {
    throw new Error(`prompt failed: ${prompt.status} ${JSON.stringify(prompt.body)}`);
  }
  const optionCard = latestActiveCard(prompt.body, 'option_compare');
  if (!optionCard) throw new Error('option compare card was not created');
  const optionId =
    optionCard.option_compare?.options.find((option) => option.id === 'cd-pkg-comfort')
      ?.id || optionCard.option_compare?.options[0]?.id;
  if (!optionId) throw new Error('option compare card has no options');
  const locked = await request(
    server,
    'POST',
    `/api/drafts/${start.active_draft_id}/cards/option-compare`,
    {
      action_id: actionId(),
      expected_version: prompt.body.draft.state.version,
      card_id: optionCard.card_id,
      card_version: optionCard.card_version,
      option_id: optionId,
    }
  );
  if (locked.status !== 200) {
    throw new Error(`option select failed: ${locked.status} ${JSON.stringify(locked.body)}`);
  }
  return locked.body;
}

