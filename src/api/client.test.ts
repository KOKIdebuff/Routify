import { describe, expect, it, vi } from 'vitest';
import type { SnapshotResponse } from '../../server/types/api';
import {
  createApiClient,
  newActionId,
  RoutifyApiError,
} from './client';

const snapshot = {
  user_id: 'traveler-01',
  active_draft_id: 'sess-1',
  draft: {
    id: 'sess-1',
    updated_at: 1,
    state: {
      session_id: 'sess-1',
      version: 1,
      fencing_token: 1,
      status: 'COLLECTING',
      memory_snapshot_id: 'snap-0',
      scope_hash: '',
      constraints_ledger: { dietary_restrictions: [], custom_hard_rules: [] },
      days: [],
      resolved_conflicts: [],
    },
    messages: [],
    undo_stack: [],
  },
  drafts: [],
  memories: [],
  pending_dry_run: null,
  meta: { request_id: 'req-1', replayed: false },
} as unknown as SnapshotResponse;

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      'X-Request-Id': 'req-header',
      ...(init.headers ?? {}),
    },
  });
}

function makeFetchMock(handler: () => Response | Promise<Response>) {
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => handler());
}

describe('newActionId', () => {
  it('produces backend-compatible ids', () => {
    const id = newActionId();
    expect(id).toMatch(/^act-[A-Za-z0-9_-]+$/);
    expect(id.length).toBeLessThanOrEqual(100);
    expect(newActionId('retry')).toMatch(/^retry-/);
  });
});

describe('createApiClient', () => {
  it('normalizes a relative base URL and issues GET /bootstrap', async () => {
    const fetchMock = makeFetchMock(() => jsonResponse(snapshot));
    const api = createApiClient({
      baseUrl: '/api/',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const result = await api.bootstrap();

    expect(result.active_draft_id).toBe('sess-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/bootstrap');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
    expect(init.body).toBeUndefined();
  });

  it('supports absolute base URLs and encodes path segments', async () => {
    const fetchMock = makeFetchMock(() =>
      jsonResponse({ candidates: [], state_version: 3, meta: { request_id: 'req-2' } })
    );
    const api = createApiClient({
      baseUrl: 'http://127.0.0.1:8787/api/',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const result = await api.getCandidates('sess 1', 2, 'node/a');

    expect(result.state_version).toBe(3);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://127.0.0.1:8787/api/drafts/sess%201/nodes/candidates?day_index=2&node_id=node%2Fa'
    );
  });

  it('serializes JSON bodies with Content-Type and optional X-Request-Id', async () => {
    const fetchMock = makeFetchMock(() => jsonResponse(snapshot));
    const api = createApiClient({
      baseUrl: '/api',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await api.sendMessage('sess-1', {
      action_id: 'act-1',
      expected_version: 2,
      text: '从上海去成都',
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/drafts/sess-1/messages');
    const requestInit = init as RequestInit;
    expect(requestInit.method).toBe('POST');
    expect((requestInit.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json'
    );
    expect(JSON.parse(String(requestInit.body))).toEqual({
      action_id: 'act-1',
      expected_version: 2,
      text: '从上海去成都',
    });

    await api.request('GET', '/health', undefined, { requestId: 'trace-1' });
    const [, healthInit] = fetchMock.mock.calls[1];
    expect((healthInit as RequestInit).method).toBe('GET');
    expect(
      ((healthInit as RequestInit).headers as Record<string, string>)['X-Request-Id']
    ).toBe('trace-1');
  });

  it('sends DELETE with a JSON body (draft deletion requires action_id)', async () => {
    const fetchMock = makeFetchMock(() => jsonResponse(snapshot));
    const api = createApiClient({
      baseUrl: '/api',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await api.deleteDraft('sess-1', { action_id: 'act-del' });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/drafts/sess-1');
    expect((init as RequestInit).method).toBe('DELETE');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      action_id: 'act-del',
    });
  });

  it('maps API error bodies to RoutifyApiError (code / snapshot / request_id)', async () => {
    const fetchMock = makeFetchMock(() =>
      jsonResponse(
        {
          error: { code: 'VERSION_CONFLICT', message: '版本冲突：期望版本 2，当前版本 3' },
          request_id: 'req-error',
          snapshot,
        },
        { status: 409 }
      )
    );
    const api = createApiClient({
      baseUrl: '/api',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const error = await api
      .sendMessage('sess-1', { action_id: 'act-1', expected_version: 2, text: '继续' })
      .then(() => null)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RoutifyApiError);
    const apiError = error as RoutifyApiError;
    expect(apiError.status).toBe(409);
    expect(apiError.code).toBe('VERSION_CONFLICT');
    expect(apiError.requestId).toBe('req-error');
    expect(apiError.snapshot?.active_draft_id).toBe('sess-1');
  });

  it('falls back to HTTP_<status> for non-JSON error bodies', async () => {
    const fetchMock = makeFetchMock(
      () =>
        new Response('<html>server error</html>', {
          status: 500,
          headers: { 'Content-Type': 'text/html' },
        })
    );
    const api = createApiClient({
      baseUrl: '/api',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(api.bootstrap()).rejects.toMatchObject({
      status: 500,
      code: 'HTTP_500',
    });
  });

  it('maps network failures to NETWORK_ERROR', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const api = createApiClient({
      baseUrl: '/api',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(api.bootstrap()).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });
  });
});
