/**
 * Agent verification runner.
 *
 * This is intentionally a black-box HTTP verifier: it starts an isolated
 * Express app (in-memory SQLite by default), talks to it only through `/api`,
 * and writes a machine-readable report. It does not import the Vitest helpers
 * or any internal engine functions, so it is an independent check of the
 * public contract.
 *
 * Usage:
 *   npm run verify:agent
 *   npm run verify:agent -- --only CORE-02,SAFE-02
 *   npm run verify:agent -- --base-url http://127.0.0.1:8787/api
 *   npm run verify:agent -- --out tmp/my-report.json
 */
import '../env';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createApp } from '../app';
import { loadConfig, type AppConfig } from '../config';
import { openDatabase } from '../db';
import type {
  ChatMessage,
  EmbeddedCard,
  ItineraryState,
  OptionItem,
} from '../../src/types/routify';
import type { ApiErrorBody, SnapshotResponse } from '../types/api';

type CaseStatus = 'passed' | 'failed' | 'skipped';

interface CaseFailure {
  message: string;
  expected?: unknown;
  actual?: unknown;
}

interface CaseResult {
  id: string;
  title: string;
  status: CaseStatus;
  durationMs: number;
  requestIds: string[];
  assertions: string[];
  failure: CaseFailure | null;
}

interface VerificationReport {
  suite: 'routify-agent-verification';
  generatedAt: string;
  ok: boolean;
  passed: number;
  failed: number;
  skipped: number;
  environment: {
    node: string;
    timezone: string;
    mode: 'isolated' | 'base-url';
    baseUrl: string;
  };
  cases: CaseResult[];
}

interface ApiResponse<T = unknown> {
  status: number;
  body: T;
  requestId: string;
}

interface CaseContext {
  baseUrl: string;
  isolated: boolean;
  requestIds: string[];
}

interface ReadyItinerary {
  snapshot: SnapshotResponse;
  draftId: string;
  version: number;
  cardId: string;
  card: EmbeddedCard;
}

interface CliOptions {
  baseUrl?: string;
  only: string[] | null;
  outPath: string;
}

interface TestServer {
  baseUrl: string;
  close: (options?: { removeRoot?: boolean }) => Promise<void>;
  root: string;
}

const CASE_IDS = [
  'ENV-01',
  'CORE-01',
  'CORE-02',
  'CORE-03',
  'CORE-04',
  'SAFE-01',
  'SAFE-02',
  'SAFE-03',
  'SAFE-04',
  'SAFE-05',
  'PERSIST-01',
] as const;

const USAGE = `Routify agent verification

Usage:
  npm run verify:agent
  npm run verify:agent -- --only CORE-02,SAFE-02
  npm run verify:agent -- --base-url http://127.0.0.1:8787/api
  npm run verify:agent -- --out verification-report.json

Options:
  --base-url <url>  Verify an already-running server instead of starting one.
  --only <ids>      Comma-separated case IDs (${CASE_IDS.join(', ')}).
  --out <path>      Report path (default: verification-report.json).
  --help            Show this help.`;

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    only: null,
    outPath: 'verification-report.json',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      process.exit(0);
    }
    if (arg === '--base-url') {
      const value = argv[index + 1];
      if (!value) throw new Error('--base-url requires a value');
      options.baseUrl = normalizeBaseUrl(value);
      index += 1;
      continue;
    }
    if (arg === '--only') {
      const value = argv[index + 1];
      if (!value) throw new Error('--only requires a comma-separated list');
      options.only = value
        .split(',')
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean);
      index += 1;
      continue;
    }
    if (arg === '--out') {
      const value = argv[index + 1];
      if (!value) throw new Error('--out requires a value');
      options.outPath = value;
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}\n\n${USAGE}`);
  }

  if (options.only) {
    const unknown = options.only.filter(
      (id) => !CASE_IDS.includes(id as (typeof CASE_IDS)[number])
    );
    if (unknown.length > 0) {
      throw new Error(
        `Unknown case id(s): ${unknown.join(', ')}. Valid IDs: ${CASE_IDS.join(', ')}`
      );
    }
  }

  return options;
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('--base-url cannot be empty');
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
}

function nowActionId(prefix: string): string {
  return `verify-${prefix}-${randomUUID()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRequestId(body: unknown, headerValue: string | null): string {
  if (headerValue) return headerValue;
  if (isRecord(body)) {
    if (typeof body.request_id === 'string') return body.request_id;
    if (isRecord(body.meta) && typeof body.meta.request_id === 'string') {
      return body.meta.request_id;
    }
  }
  return '';
}

async function api<T = unknown>(
  ctx: CaseContext,
  method: string,
  apiPath: string,
  body?: unknown
): Promise<ApiResponse<T>> {
  const response = await fetch(`${ctx.baseUrl}${apiPath}`, {
    method,
    headers:
      body === undefined
        ? { accept: 'application/json' }
        : { accept: 'application/json', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
  }
  const requestId = readRequestId(parsed, response.headers.get('x-request-id'));
  ctx.requestIds.push(requestId);
  return { status: response.status, body: parsed as T, requestId };
}

async function apiRaw<T = unknown>(
  ctx: CaseContext,
  method: string,
  apiPath: string,
  rawBody: string
): Promise<ApiResponse<T>> {
  const response = await fetch(`${ctx.baseUrl}${apiPath}`, {
    method,
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: rawBody,
    signal: AbortSignal.timeout(5000),
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
  }
  const requestId = readRequestId(parsed, response.headers.get('x-request-id'));
  ctx.requestIds.push(requestId);
  return { status: response.status, body: parsed as T, requestId };
}

function expectOk(label: string, response: ApiResponse): SnapshotResponse {
  assert.equal(
    response.status,
    200,
    `${label}: expected HTTP 200, got ${response.status}: ${JSON.stringify(response.body)}`
  );
  return response.body as SnapshotResponse;
}

function expectError(
  label: string,
  response: ApiResponse,
  status: number,
  code: string
): ApiErrorBody {
  assert.equal(
    response.status,
    status,
    `${label}: expected HTTP ${status}, got ${response.status}: ${JSON.stringify(response.body)}`
  );
  const body = response.body as ApiErrorBody;
  assert.ok(body.error, `${label}: missing error object`);
  assert.equal(body.error.code, code, `${label}: expected ${code}, got ${body.error.code}`);
  return body;
}

function stateOf(snapshot: SnapshotResponse): ItineraryState {
  return snapshot.draft.state;
}

function versionOf(snapshot: SnapshotResponse): number {
  return stateOf(snapshot).version;
}

function activeCard(snapshot: SnapshotResponse, type: EmbeddedCard['card_type']) {
  for (let index = snapshot.draft.messages.length - 1; index >= 0; index -= 1) {
    const card = snapshot.draft.messages[index].card;
    if (card?.card_type === type && card.status === 'active') return card;
  }
  return undefined;
}

function latestCard(snapshot: SnapshotResponse, type: EmbeddedCard['card_type']) {
  for (let index = snapshot.draft.messages.length - 1; index >= 0; index -= 1) {
    const card = snapshot.draft.messages[index].card;
    if (card?.card_type === type) return card;
  }
  return undefined;
}

function findNode(
  state: ItineraryState,
  dayIndex: number,
  nodeId: string
) {
  return state.days
    .find((day) => day.day_index === dayIndex)
    ?.nodes.find((node) => node.node_id === nodeId);
}

function firstUnpinnedNode(
  state: ItineraryState,
  excludeNodeId?: string
): { dayIndex: number; nodeId: string; title: string } | undefined {
  for (const day of state.days) {
    for (const node of day.nodes) {
      if (node.is_pinned || node.category === 'flight') continue;
      if (excludeNodeId && node.node_id === excludeNodeId) continue;
      return { dayIndex: day.day_index, nodeId: node.node_id, title: node.title };
    }
  }
  return undefined;
}

function messagesOf(snapshot: SnapshotResponse): ChatMessage[] {
  return snapshot.draft.messages;
}

async function createDraft(ctx: CaseContext): Promise<SnapshotResponse> {
  const response = await api(ctx, 'POST', '/drafts', {
    action_id: nowActionId('draft'),
  });
  return expectOk('create draft', response);
}

async function sendMessage(
  ctx: CaseContext,
  draftId: string,
  expectedVersion: number,
  text: string
): Promise<SnapshotResponse> {
  const response = await api(ctx, 'POST', `/drafts/${draftId}/messages`, {
    action_id: nowActionId('msg'),
    expected_version: expectedVersion,
    text,
  });
  return expectOk('send message', response);
}

async function createReadyItinerary(ctx: CaseContext): Promise<ReadyItinerary> {
  const created = await createDraft(ctx);
  const draftId = created.active_draft_id;
  const prompted = await sendMessage(
    ctx,
    draftId,
    versionOf(created),
    '从上海去成都，玩4天，2人，预算8000'
  );
  const optionCard = activeCard(prompted, 'option_compare');
  assert.ok(optionCard?.option_compare, 'expected active option_compare card');
  const options = optionCard.option_compare.options;
  const selected: OptionItem | undefined =
    options.find((option) => option.id === 'cd-pkg-comfort') ||
    options.find((option) => option.hotel_tier === 'comfort') ||
    options[0];
  assert.ok(selected, 'option_compare card has no options');

  const selectedResponse = await api(
    ctx,
    'POST',
    `/drafts/${draftId}/cards/option-compare`,
    {
      action_id: nowActionId('opt'),
      expected_version: versionOf(prompted),
      card_id: optionCard.card_id,
      card_version: optionCard.card_version,
      option_id: selected.id,
    }
  );
  const ready = expectOk('select option', selectedResponse);
  const itinerary = activeCard(ready, 'itinerary');
  assert.ok(itinerary?.itinerary, 'expected active itinerary card');
  assert.equal(stateOf(ready).status, 'READY', 'selected option must produce READY');
  return {
    snapshot: ready,
    draftId,
    version: versionOf(ready),
    cardId: itinerary.card_id,
    card: itinerary,
  };
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

async function caseHealth(ctx: CaseContext): Promise<string[]> {
  const response = await api<{
    status?: string;
    ai?: boolean;
    timezone?: string;
    database?: string;
  }>(ctx, 'GET', '/health');
  assert.equal(response.status, 200, `health: HTTP ${response.status}`);
  assert.equal(response.body.status, 'ok');
  assert.equal(response.body.ai, false);
  assert.equal(response.body.timezone, 'UTC');
  assert.equal(response.body.database, 'ok');
  return ['HTTP 200', 'status=ok', 'ai=false', 'timezone=UTC', 'database=ok'];
}

async function caseBootstrap(ctx: CaseContext): Promise<string[]> {
  const response = await api(ctx, 'GET', '/bootstrap');
  const snapshot = expectOk('bootstrap', response);
  assert.ok(snapshot.active_draft_id, 'missing active_draft_id');
  assert.equal(snapshot.draft.id, snapshot.active_draft_id);
  assert.ok(Array.isArray(snapshot.draft.messages));
  assert.ok(Array.isArray(snapshot.memories));
  if (ctx.isolated) {
    assert.equal(stateOf(snapshot).status, 'COLLECTING');
    assert.equal(stateOf(snapshot).version, 1);
    assert.equal(snapshot.memories.length, 3);
    assert.equal(snapshot.drafts.filter((draft) => draft.is_empty).length, 1);
  }
  return [
    'HTTP 200',
    'active draft present',
    ctx.isolated ? 'version=1, COLLECTING, memories=3' : 'shape valid on external server',
  ];
}

async function caseHappyPath(ctx: CaseContext): Promise<string[]> {
  const ready = await createReadyItinerary(ctx);
  const snapshot = ready.snapshot;
  const itinerary = ready.card.itinerary;
  assert.ok(itinerary, 'itinerary payload missing');
  assert.equal(stateOf(snapshot).status, 'READY');
  assert.equal(itinerary.days.length, 4);
  assert.deepEqual(
    itinerary.days.map((day) => day.date),
    ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']
  );
  assert.equal(itinerary.verifier_report.passed, true);
  assert.equal(itinerary.verifier_report.total_rules, 20);
  assert.ok(itinerary.total_cost > 0, 'total_cost must be positive');
  assert.ok(
    itinerary.total_cost <= (stateOf(snapshot).constraints_ledger.total_budget || 8000),
    'total_cost must not exceed budget'
  );
  assert.deepEqual(itinerary.days, stateOf(snapshot).days);
  return [
    'HTTP 200 for message and option select',
    'status=READY',
    'days=4, dates=2026-10-01..04',
    'verifier=20/20 passed',
    `total_cost=${itinerary.total_cost} <= budget`,
  ];
}

async function caseEditsAndUndo(ctx: CaseContext): Promise<string[]> {
  const ready = await createReadyItinerary(ctx);
  const first = firstUnpinnedNode(stateOf(ready.snapshot));
  assert.ok(first, 'no unpinned non-flight node available');

  const pinResponse = await api(ctx, 'POST', `/drafts/${ready.draftId}/nodes/pin`, {
    action_id: nowActionId('pin'),
    expected_version: ready.version,
    card_id: ready.cardId,
    day_index: first.dayIndex,
    node_id: first.nodeId,
  });
  const pinned = expectOk('pin', pinResponse);
  assert.equal(versionOf(pinned), ready.version + 1);
  assert.equal(pinned.draft.undo_stack?.length ?? 0, 0);
  assert.equal(findNode(stateOf(pinned), first.dayIndex, first.nodeId)?.is_pinned, true);

  const noUndo = await api(ctx, 'POST', `/drafts/${ready.draftId}/undo`, {
    action_id: nowActionId('undo'),
    expected_version: versionOf(pinned),
  });
  expectError('undo after pin', noUndo, 409, 'NO_UNDO');

  const second = firstUnpinnedNode(stateOf(pinned));
  assert.ok(second, 'no second unpinned node available');
  const removedResponse = await api(
    ctx,
    'POST',
    `/drafts/${ready.draftId}/nodes/remove`,
    {
      action_id: nowActionId('remove'),
      expected_version: versionOf(pinned),
      card_id: ready.cardId,
      day_index: second.dayIndex,
      node_id: second.nodeId,
    }
  );
  const removed = expectOk('remove node', removedResponse);
  assert.equal(versionOf(removed), versionOf(pinned) + 1);
  assert.equal(removed.draft.undo_stack?.length ?? 0, 1);
  assert.ok(
    (removed.draft.undo_stack ?? [])[0]?.summary_text.includes(second.title),
    'undo summary must mention removed node'
  );
  assert.equal(
    findNode(stateOf(removed), second.dayIndex, second.nodeId),
    undefined,
    'removed node must be gone'
  );

  const undoneResponse = await api(ctx, 'POST', `/drafts/${ready.draftId}/undo`, {
    action_id: nowActionId('undo'),
    expected_version: versionOf(removed),
  });
  const undone = expectOk('undo remove', undoneResponse);
  assert.equal(versionOf(undone), versionOf(removed) + 1);
  assert.equal(undone.draft.undo_stack?.length ?? 0, 0);
  assert.ok(findNode(stateOf(undone), second.dayIndex, second.nodeId), 'node must be restored');
  assert.deepEqual(
    activeCard(undone, 'itinerary')?.itinerary?.days,
    stateOf(undone).days
  );
  return [
    'pin increments version and leaves undo stack empty',
    'undo immediately after pin returns 409 NO_UNDO',
    'remove pushes one undo entry',
    'undo restores node and clears undo stack',
  ];
}

async function caseTripParam(ctx: CaseContext): Promise<string[]> {
  const created = await createDraft(ctx);
  const draftId = created.active_draft_id;
  const prompted = await sendMessage(ctx, draftId, versionOf(created), '我想去北京');
  const tripParam = activeCard(prompted, 'trip_param');
  assert.ok(tripParam?.trip_param, 'expected active trip_param card');
  assert.ok(
    tripParam.trip_param.missing_fields.includes('origin'),
    'missing_fields must include origin'
  );
  assert.ok(
    tripParam.trip_param.missing_fields.includes('date_range'),
    'missing_fields must include date_range'
  );

  const submittedResponse = await api(
    ctx,
    'POST',
    `/drafts/${draftId}/cards/trip-param`,
    {
      action_id: nowActionId('param'),
      expected_version: versionOf(prompted),
      card_id: tripParam.card_id,
      card_version: tripParam.card_version,
      ledger: {
        origin: '上海',
        destination: '北京',
        date_range: ['2026-10-01', '2026-10-04'],
        travelers: 2,
        total_budget: 8000,
        dietary_restrictions: [],
        custom_hard_rules: [],
        hotel_tier: 'economy',
      },
    }
  );
  const submitted = expectOk('submit trip params', submittedResponse);
  assert.equal(stateOf(submitted).status, 'SELECTING');
  assert.ok(activeCard(submitted, 'option_compare'), 'expected option_compare after params');
  assert.equal(latestCard(submitted, 'trip_param')?.status, 'submitted');
  return [
    'trip_param card exposes missing fields',
    'submit moves to SELECTING',
    'option_compare card created',
  ];
}

async function caseConflictAndBlocked(ctx: CaseContext): Promise<string[]> {
  const created = await createDraft(ctx);
  const draftId = created.active_draft_id;
  const prompted = await sendMessage(
    ctx,
    draftId,
    versionOf(created),
    '从上海去北京，玩2天，2人，预算8000，住五星'
  );
  const conflict = activeCard(prompted, 'conflict_confirm');
  assert.ok(conflict?.conflict_confirm, 'expected active conflict_confirm card');
  assert.equal(conflict.conflict_confirm.slot_key, 'hotel_tier');
  assert.equal(conflict.conflict_confirm.options.length, 2);

  const resolvedConflictResponse = await api(
    ctx,
    'POST',
    `/drafts/${draftId}/cards/conflict-confirm`,
    {
      action_id: nowActionId('conflict'),
      expected_version: versionOf(prompted),
      card_id: conflict.card_id,
      card_version: conflict.card_version,
      option_id: 'opt-keep-comfort',
    }
  );
  const resolvedConflict = expectOk('resolve conflict', resolvedConflictResponse);
  const option = activeCard(resolvedConflict, 'option_compare');
  assert.ok(option, 'expected option_compare after conflict resolution');

  const selectedResponse = await api(
    ctx,
    'POST',
    `/drafts/${draftId}/cards/option-compare`,
    {
      action_id: nowActionId('opt'),
      expected_version: versionOf(resolvedConflict),
      card_id: option.card_id,
      card_version: option.card_version,
      option_id: 'bj-pkg-luxury',
    }
  );
  const selected = expectOk('select luxury option', selectedResponse);
  assert.equal(stateOf(selected).status, 'BLOCKED');
  const blocked = activeCard(selected, 'blocked_resolve');
  assert.ok(blocked?.blocked_resolve, 'expected active blocked_resolve card');
  assert.ok(
    ['R11', 'R12', 'R14'].includes(blocked.blocked_resolve.rule_id),
    `unexpected blocked rule: ${blocked.blocked_resolve.rule_id}`
  );
  const increase = blocked.blocked_resolve.resolutions.find(
    (resolution) => resolution.patch_type === 'increase_budget'
  );
  assert.ok(increase, 'blocked card must offer increase_budget');

  const resolvedBlockedResponse = await api(
    ctx,
    'POST',
    `/drafts/${draftId}/cards/blocked-resolve`,
    {
      action_id: nowActionId('blocked'),
      expected_version: versionOf(selected),
      card_id: blocked.card_id,
      card_version: blocked.card_version,
      resolution_id: increase.id,
    }
  );
  const resolved = expectOk('resolve blocked', resolvedBlockedResponse);
  assert.equal(stateOf(resolved).status, 'READY');
  const itinerary = activeCard(resolved, 'itinerary');
  assert.ok(itinerary?.itinerary, 'expected itinerary after block resolution');
  assert.equal(itinerary.itinerary.verifier_report.passed, true);
  assert.equal(itinerary.itinerary.verifier_report.total_rules, 20);
  assert.ok((resolved.draft.undo_stack ?? []).length >= 1);
  return [
    'hotel_tier conflict card created',
    'conflict resolved and option_compare created',
    'luxury option produces BLOCKED with budget rule',
    'increase_budget resolution produces READY 20/20',
  ];
}

async function caseBlockedUnresolved(ctx: CaseContext): Promise<string[]> {
  const created = await createDraft(ctx);
  const draftId = created.active_draft_id;
  const prompted = await sendMessage(
    ctx,
    draftId,
    versionOf(created),
    '从上海去北京，玩4天，2人，预算8000'
  );
  const option = activeCard(prompted, 'option_compare');
  assert.ok(option?.option_compare, 'expected option_compare card');

  const selectedResponse = await api(
    ctx,
    'POST',
    `/drafts/${draftId}/cards/option-compare`,
    {
      action_id: nowActionId('opt'),
      expected_version: versionOf(prompted),
      card_id: option.card_id,
      card_version: option.card_version,
      option_id: 'bj-pkg-eco',
    }
  );
  const selected = expectOk('select economy option', selectedResponse);
  assert.equal(stateOf(selected).status, 'BLOCKED');
  const blocked = activeCard(selected, 'blocked_resolve');
  assert.ok(blocked?.blocked_resolve, 'expected blocked_resolve card');
  assert.equal(blocked.blocked_resolve.rule_id, 'R02');
  const unpin = blocked.blocked_resolve.resolutions.find(
    (resolution) => resolution.patch_type === 'unpin_conflict'
  );
  assert.ok(unpin, 'blocked card must offer unpin_conflict');

  const unresolvedResponse = await api(
    ctx,
    'POST',
    `/drafts/${draftId}/cards/blocked-resolve`,
    {
      action_id: nowActionId('blocked'),
      expected_version: versionOf(selected),
      card_id: blocked.card_id,
      card_version: blocked.card_version,
      resolution_id: unpin.id,
    }
  );
  const unresolved = expectError(
    'unresolvable blocked',
    unresolvedResponse,
    409,
    'BLOCKED_UNRESOLVED'
  );
  assert.equal(unresolved.snapshot?.draft.state.version, versionOf(selected));
  assert.equal(unresolved.snapshot?.draft.state.status, 'BLOCKED');
  assert.equal(
    activeCard(unresolved.snapshot!, 'blocked_resolve')?.card_id,
    blocked.card_id
  );
  return [
    'Beijing 4 days + economy is BLOCKED by R02',
    'unpin resolution returns 409 BLOCKED_UNRESOLVED',
    'version unchanged and original blocked card stays active',
  ];
}

async function caseOcc(ctx: CaseContext): Promise<string[]> {
  const created = await createDraft(ctx);
  const draftId = created.active_draft_id;
  const prompted = await sendMessage(ctx, draftId, versionOf(created), '我想去北京');
  assert.ok(versionOf(prompted) > versionOf(created));

  const staleResponse = await api(ctx, 'POST', `/drafts/${draftId}/messages`, {
    action_id: nowActionId('stale'),
    expected_version: versionOf(created),
    text: '继续',
  });
  const stale = expectError('stale version', staleResponse, 409, 'VERSION_CONFLICT');
  assert.equal(stale.snapshot?.draft.state.version, versionOf(prompted));
  return [
    'stale expected_version returns 409 VERSION_CONFLICT',
    `snapshot version=${versionOf(prompted)}`,
  ];
}

async function caseIdempotency(ctx: CaseContext): Promise<string[]> {
  const created = await createDraft(ctx);
  const draftId = created.active_draft_id;
  const sharedActionId = nowActionId('idem');
  const body = {
    action_id: sharedActionId,
    expected_version: versionOf(created),
    text: '我想去北京',
  };
  const firstResponse = await api(ctx, 'POST', `/drafts/${draftId}/messages`, body);
  const first = expectOk('first message', firstResponse);
  const messageCount = messagesOf(first).length;

  const replayResponse = await api(ctx, 'POST', `/drafts/${draftId}/messages`, body);
  const replay = expectOk('replay message', replayResponse);
  assert.equal(replay.meta.replayed, true);
  assert.equal(versionOf(replay), versionOf(first));
  assert.equal(messagesOf(replay).length, messageCount);

  const crossEndpointResponse = await api(
    ctx,
    'POST',
    `/drafts/${draftId}/nodes/pin`,
    {
      action_id: sharedActionId,
      expected_version: versionOf(first),
      day_index: 1,
      node_id: 'does-not-matter',
    }
  );
  expectError(
    'action id cross endpoint',
    crossEndpointResponse,
    409,
    'ACTION_ID_CONFLICT'
  );
  return [
    'same endpoint replay returns 200 and meta.replayed=true',
    'replay does not increment version or duplicate messages',
    'cross endpoint reuse returns 409 ACTION_ID_CONFLICT',
  ];
}

async function caseValidation(ctx: CaseContext): Promise<string[]> {
  const invalidJson = await apiRaw(ctx, 'POST', '/drafts', '{not-json');
  expectError('invalid json', invalidJson, 400, 'BAD_JSON');

  const created = await createDraft(ctx);
  const blank = await api(ctx, 'POST', `/drafts/${created.active_draft_id}/messages`, {
    action_id: nowActionId('blank'),
    expected_version: versionOf(created),
    text: '   ',
  });
  expectError('blank message', blank, 422, 'VALIDATION_ERROR');

  const oversizedBody = JSON.stringify({
    action_id: nowActionId('oversized'),
    text: 'x'.repeat(1_100_000),
  });
  const oversized = await apiRaw(ctx, 'POST', '/drafts', oversizedBody);
  expectError('oversized body', oversized, 413, 'PAYLOAD_TOO_LARGE');
  return [
    'invalid JSON -> 400 BAD_JSON',
    'blank message -> 422 VALIDATION_ERROR',
    'oversized body -> 413 PAYLOAD_TOO_LARGE',
  ];
}

async function startServer(
  overrides: Partial<AppConfig> = {},
  removeRootOnClose = true
): Promise<TestServer> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'routify-agent-verify-'));
  let db: DatabaseSync | undefined;
  let server: Server | undefined;
  try {
    const emptyDist = path.join(root, 'dist');
    const config = loadConfig({
      databasePath: ':memory:',
      nodeEnv: 'test',
      isProduction: false,
      dataDir: path.join(root, 'data'),
      distDir: emptyDist,
      port: 0,
      host: '127.0.0.1',
      userId: 'traveler-01',
      ...overrides,
    });
    db = openDatabase(config.databasePath);
    const app = createApp({ db, config });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}/api`;

    return {
      baseUrl,
      root,
      close: async (options: { removeRoot?: boolean } = {}) => {
        server?.closeAllConnections?.();
        if (server) {
          await new Promise<void>((resolve) => server!.close(() => resolve()));
        }
        db?.close();
        if (options.removeRoot ?? removeRootOnClose) {
          fs.rmSync(root, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    try {
      server?.close();
    } catch {
      // ignore
    }
    try {
      db?.close();
    } catch {
      // ignore
    }
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

async function closeTestServer(
  server: TestServer,
  options: { removeRoot?: boolean } = {}
): Promise<void> {
  await server.close(options);
}

async function casePersistence(outerCtx: CaseContext): Promise<string[]> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'routify-agent-persist-'));
  const dbPath = path.join(root, 'persist.sqlite');
  let first: TestServer | undefined;
  let second: TestServer | undefined;
  let firstRoot: string | undefined;
  let secondRoot: string | undefined;
  try {
    first = await startServer({
      databasePath: dbPath,
      dataDir: root,
      distDir: path.join(root, 'dist'),
    });
    firstRoot = first.root;
    const firstCtx: CaseContext = {
      baseUrl: first.baseUrl,
      isolated: true,
      requestIds: [],
    };
    const ready = await createReadyItinerary(firstCtx);
    const target = firstUnpinnedNode(stateOf(ready.snapshot));
    assert.ok(target, 'no node available for persistence case');
    const removedResponse = await api(
      firstCtx,
      'POST',
      `/drafts/${ready.draftId}/nodes/remove`,
      {
        action_id: nowActionId('persist-remove'),
        expected_version: ready.version,
        card_id: ready.cardId,
        day_index: target.dayIndex,
        node_id: target.nodeId,
      }
    );
    const removed = expectOk('persist remove', removedResponse);
    const expected = {
      draftId: ready.draftId,
      version: versionOf(removed),
      messageCount: messagesOf(removed).length,
      undoDepth: (removed.draft.undo_stack ?? []).length,
    };
    assert.ok(expected.undoDepth >= 1);
    outerCtx.requestIds.push(...firstCtx.requestIds);

    await closeTestServer(first, { removeRoot: false });
    first = undefined;

    second = await startServer({
      databasePath: dbPath,
      dataDir: root,
      distDir: path.join(root, 'dist'),
    });
    secondRoot = second.root;
    const secondCtx: CaseContext = {
      baseUrl: second.baseUrl,
      isolated: true,
      requestIds: [],
    };
    const response = await api(secondCtx, 'GET', '/bootstrap');
    const reopened = expectOk('persistence bootstrap', response);
    outerCtx.requestIds.push(...secondCtx.requestIds);
    assert.equal(reopened.active_draft_id, expected.draftId);
    assert.equal(versionOf(reopened), expected.version);
    assert.equal(messagesOf(reopened).length, expected.messageCount);
    assert.equal((reopened.draft.undo_stack ?? []).length, expected.undoDepth);
    assert.ok(
      activeCard(reopened, 'itinerary')?.itinerary,
      'itinerary card must survive restart'
    );
    return [
      'wrote ready itinerary and one undo entry to a temp SQLite file',
      'after restart active draft, version, messages and undo stack are preserved',
    ];
  } finally {
    if (first) await closeTestServer(first, { removeRoot: false });
    if (second) await closeTestServer(second, { removeRoot: false });
    for (const tempRoot of [firstRoot, secondRoot, root]) {
      if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

interface CaseDefinition {
  id: (typeof CASE_IDS)[number];
  title: string;
  run: (ctx: CaseContext) => Promise<string[]>;
}

const CASE_DEFINITIONS: CaseDefinition[] = [
  { id: 'ENV-01', title: 'Health and runtime contract', run: caseHealth },
  { id: 'CORE-01', title: 'Bootstrap and default memories', run: caseBootstrap },
  { id: 'CORE-02', title: 'Chengdu happy path produces READY 20/20', run: caseHappyPath },
  { id: 'CORE-03', title: 'Pin, remove, immediate undo and multi-step undo', run: caseEditsAndUndo },
  { id: 'CORE-04', title: 'Trip-Param collection and submission', run: caseTripParam },
  { id: 'SAFE-01', title: 'Preference conflict, BLOCKED and budget resolution', run: caseConflictAndBlocked },
  { id: 'SAFE-02', title: 'Blocked resolution cannot loop forever', run: caseBlockedUnresolved },
  { id: 'SAFE-03', title: 'Optimistic concurrency rejects stale versions', run: caseOcc },
  { id: 'SAFE-04', title: 'Action id idempotency and endpoint binding', run: caseIdempotency },
  { id: 'SAFE-05', title: 'JSON, validation and body-size boundaries', run: caseValidation },
  { id: 'PERSIST-01', title: 'SQLite persistence across restart', run: casePersistence },
];

async function runCase(
  definition: CaseDefinition,
  ctx: CaseContext,
  skipped = false
): Promise<CaseResult> {
  if (skipped) {
    return {
      id: definition.id,
      title: definition.title,
      status: 'skipped',
      durationMs: 0,
      requestIds: [],
      assertions: ['skipped in --base-url mode (no local database)'],
      failure: null,
    };
  }

  const startedAt = Date.now();
  const caseContext: CaseContext = {
    baseUrl: ctx.baseUrl,
    isolated: ctx.isolated,
    requestIds: [],
  };
  try {
    const assertions = await definition.run(caseContext);
    return {
      id: definition.id,
      title: definition.title,
      status: 'passed',
      durationMs: Date.now() - startedAt,
      requestIds: caseContext.requestIds.filter(Boolean),
      assertions,
      failure: null,
    };
  } catch (error) {
    return {
      id: definition.id,
      title: definition.title,
      status: 'failed',
      durationMs: Date.now() - startedAt,
      requestIds: caseContext.requestIds.filter(Boolean),
      assertions: [],
      failure: {
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

function writeReport(report: VerificationReport, outPath: string): void {
  const directory = path.dirname(path.resolve(outPath));
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

function printSummary(report: VerificationReport, outPath: string): void {
  for (const result of report.cases) {
    const icon =
      result.status === 'passed' ? 'PASS' : result.status === 'failed' ? 'FAIL' : 'SKIP';
    const suffix =
      result.status === 'failed' && result.failure
        ? ` - ${result.failure.message}`
        : '';
    console.log(
      `[${icon}] ${result.id} ${result.title} (${result.durationMs}ms)${suffix}`
    );
  }
  console.log(
    `\n${report.ok ? 'PASS' : 'FAIL'}: ${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped`
  );
  console.log(`Report: ${path.resolve(outPath)}`);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const selected = CASE_DEFINITIONS.filter(
    (definition) => !options.only || options.only.includes(definition.id)
  );
  assert.ok(selected.length > 0, 'no cases selected');

  let localServer: TestServer | undefined;
  let baseUrl = options.baseUrl;
  const isolated = !options.baseUrl;
  if (!baseUrl) {
    localServer = await startServer();
    baseUrl = localServer.baseUrl;
  }

  const ctx: CaseContext = { baseUrl, isolated, requestIds: [] };
  const results: CaseResult[] = [];
  try {
    for (const definition of selected) {
      const skipPersistence = definition.id === 'PERSIST-01' && !isolated;
      results.push(await runCase(definition, ctx, skipPersistence));
    }
  } finally {
    if (localServer) await closeTestServer(localServer);
  }

  const failed = results.filter((result) => result.status === 'failed').length;
  const skipped = results.filter((result) => result.status === 'skipped').length;
  const report: VerificationReport = {
    suite: 'routify-agent-verification',
    generatedAt: new Date().toISOString(),
    ok: failed === 0,
    passed: results.length - failed - skipped,
    failed,
    skipped,
    environment: {
      node: process.version,
      timezone: process.env.TZ || 'UTC',
      mode: isolated ? 'isolated' : 'base-url',
      baseUrl: baseUrl!,
    },
    cases: results,
  };

  writeReport(report, options.outPath);
  printSummary(report, options.outPath);
  process.exitCode = report.ok ? 0 : 1;
}

main().catch((error) => {
  console.error('Agent verification failed to start:');
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 2;
});
