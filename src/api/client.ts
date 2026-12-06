/**
 * Routify HTTP API client.
 *
 * Thin typed wrapper around the existing backend contract (`docs/api.md`).
 * The client is intentionally stateless: every successful response is a full
 * snapshot, so callers just replace their local snapshot with the response.
 *
 * Base URL resolution:
 * - `VITE_API_BASE_URL` when provided (e.g. separated dev deployment);
 * - otherwise `/api`, which works both for the Vite dev proxy and for the
 *   built app served by the backend itself (same-origin).
 */
import type {
  ConstraintsLedger,
  SwapCandidateOption,
} from '../types/routify';
import type { ApiErrorBody, SnapshotResponse } from '../../server/types/api';

export const DEFAULT_BASE_URL = '/api';

export interface ApiClientOptions {
  /** Base URL, with or without trailing slash. Defaults to `VITE_API_BASE_URL` or `/api`. */
  baseUrl?: string;
  /** Optional fetch implementation (used by unit tests). */
  fetchImpl?: typeof fetch;
}

export interface NodesCandidatesResponse {
  candidates: SwapCandidateOption[];
  state_version: number;
  meta: { request_id: string };
}

export interface ActionBody {
  action_id: string;
}

export interface CreateDraftBody extends ActionBody {
  expected_version?: number;
}

export interface SendMessageBody extends ActionBody {
  expected_version: number;
  text: string;
}

export interface TripParamBody extends ActionBody {
  expected_version: number;
  card_id: string;
  card_version?: number;
  ledger: ConstraintsLedger;
}

export interface ConflictConfirmBody extends ActionBody {
  expected_version: number;
  card_id: string;
  card_version?: number;
  option_id: string;
}

export interface OptionCompareBody extends ActionBody {
  expected_version: number;
  card_id: string;
  card_version?: number;
  option_id: string;
}

export interface BlockedResolveBody extends ActionBody {
  expected_version: number;
  card_id: string;
  card_version?: number;
  resolution_id: string;
}

export interface NodeEditBody extends ActionBody {
  expected_version: number;
  card_id?: string;
  day_index: number;
  node_id: string;
}

export interface NodeSwapBody extends NodeEditBody {
  candidate_id?: string;
}

export interface NodeReorderBody extends NodeEditBody {
  direction: 'up' | 'down';
}

export interface DryRunBody extends ActionBody {
  expected_version: number;
  preview_id: string;
}

export interface ActivateDraftBody extends ActionBody {
  expected_version?: number;
}

export class RoutifyApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;
  readonly snapshot?: SnapshotResponse;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
    snapshot?: SnapshotResponse;
  }) {
    super(params.message);
    this.name = 'RoutifyApiError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId;
    this.snapshot = params.snapshot;
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : DEFAULT_BASE_URL;
}

function defaultBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  return configured && configured.trim().length > 0 ? configured.trim() : DEFAULT_BASE_URL;
}

/** Generate an `action_id` that satisfies the backend charset (`[A-Za-z0-9_-]{1,100}`). */
export function newActionId(prefix = 'act'): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    const uuid = cryptoApi.randomUUID().replace(/[^A-Za-z0-9_-]/g, '');
    return `${prefix}-${uuid}`;
  }
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${random}`;
}

export type ApiClient = ReturnType<typeof createApiClient>;

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? defaultBaseUrl());
  const fetchImpl: typeof fetch =
    options.fetchImpl ?? ((input, init) => fetch(input, init));

  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    requestOptions: { requestId?: string } = {}
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (requestOptions.requestId) {
      headers['X-Request-Id'] = requestOptions.requestId;
    }

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new RoutifyApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: '无法连接后端 API，请确认服务已启动。',
        details: error instanceof Error ? error.message : String(error),
      });
    }

    const headerRequestId = response.headers.get('x-request-id') ?? undefined;
    const rawText = await response.text();
    let payload: unknown;
    if (rawText.length > 0) {
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = undefined;
      }
    }

    if (!response.ok) {
      const errorBody = payload as ApiErrorBody | undefined;
      throw new RoutifyApiError({
        status: response.status,
        code: errorBody?.error?.code ?? `HTTP_${response.status}`,
        message: errorBody?.error?.message ?? `请求失败（HTTP ${response.status}）`,
        details: errorBody?.error?.details,
        requestId: errorBody?.request_id ?? headerRequestId,
        snapshot: errorBody?.snapshot,
      });
    }

    return payload as T;
  }

  const post = <T>(path: string, body: unknown) => request<T>('POST', path, body);
  const del = <T>(path: string, body: unknown) => request<T>('DELETE', path, body);

  return {
    baseUrl,
    request,

    bootstrap: () => request<SnapshotResponse>('GET', '/bootstrap'),

    getDrafts: () =>
      request<Pick<SnapshotResponse, 'user_id' | 'active_draft_id' | 'drafts' | 'meta'>>(
        'GET',
        '/drafts'
      ),

    createDraft: (body: CreateDraftBody) => post<SnapshotResponse>('/drafts', body),

    activateDraft: (draftId: string, body: ActivateDraftBody) =>
      post<SnapshotResponse>(`/drafts/${encodeURIComponent(draftId)}/activate`, body),

    deleteDraft: (draftId: string, body: ActionBody) =>
      del<SnapshotResponse>(`/drafts/${encodeURIComponent(draftId)}`, body),

    sendMessage: (draftId: string, body: SendMessageBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/messages`,
        body
      ),

    submitTripParam: (draftId: string, body: TripParamBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/cards/trip-param`,
        body
      ),

    reopenTripParam: (draftId: string, cardId: string, body: ActionBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/cards/${encodeURIComponent(cardId)}/reopen`,
        body
      ),

    resolveConflict: (draftId: string, body: ConflictConfirmBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/cards/conflict-confirm`,
        body
      ),

    selectOption: (draftId: string, body: OptionCompareBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/cards/option-compare`,
        body
      ),

    resolveBlocked: (draftId: string, body: BlockedResolveBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/cards/blocked-resolve`,
        body
      ),

    pinNode: (draftId: string, body: NodeEditBody) =>
      post<SnapshotResponse>(`/drafts/${encodeURIComponent(draftId)}/nodes/pin`, body),

    swapNode: (draftId: string, body: NodeSwapBody) =>
      post<SnapshotResponse>(`/drafts/${encodeURIComponent(draftId)}/nodes/swap`, body),

    removeNode: (draftId: string, body: NodeEditBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/nodes/remove`,
        body
      ),

    reorderNode: (draftId: string, body: NodeReorderBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/nodes/reorder`,
        body
      ),

    getCandidates: (draftId: string, dayIndex: number, nodeId: string) =>
      request<NodesCandidatesResponse>(
        'GET',
        `/drafts/${encodeURIComponent(draftId)}/nodes/candidates?day_index=${encodeURIComponent(
          String(dayIndex)
        )}&node_id=${encodeURIComponent(nodeId)}`
      ),

    confirmDryRun: (draftId: string, body: DryRunBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/dry-run/confirm`,
        body
      ),

    cancelDryRun: (draftId: string, body: DryRunBody) =>
      post<SnapshotResponse>(
        `/drafts/${encodeURIComponent(draftId)}/dry-run/cancel`,
        body
      ),

    undo: (draftId: string, body: ActionBody & { expected_version: number }) =>
      post<SnapshotResponse>(`/drafts/${encodeURIComponent(draftId)}/undo`, body),

    getMemories: () =>
      request<Pick<SnapshotResponse, 'user_id' | 'memories' | 'meta'>>(
        'GET',
        '/memories'
      ),

    resetMemories: (body: ActionBody) =>
      post<SnapshotResponse>('/memories/reset', body),
  };
}

export const routifyApi = createApiClient();
