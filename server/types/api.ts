import type {
  MemoryAtom,
  PendingDryRunPreview,
  TripDraft,
  TripDraftSummary,
} from '../../src/types/routify';

export interface SnapshotMeta {
  request_id: string;
  replayed: boolean;
  stages?: string[];
}

export interface SnapshotResponse {
  user_id: string;
  active_draft_id: string;
  draft: TripDraft;
  drafts: TripDraftSummary[];
  memories: MemoryAtom[];
  pending_dry_run: PendingDryRunPreview | null;
  meta: SnapshotMeta;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  request_id: string;
  snapshot?: SnapshotResponse;
}
