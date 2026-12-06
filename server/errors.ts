export type ErrorCode =
  | 'BAD_JSON'
  | 'PAYLOAD_TOO_LARGE'
  | 'ROUTE_NOT_FOUND'
  | 'DRAFT_NOT_FOUND'
  | 'DRAFT_NOT_ACTIVE'
  | 'VERSION_CONFLICT'
  | 'ACTION_ID_CONFLICT'
  | 'BLOCKED_UNRESOLVED'
  | 'CARD_NOT_FOUND'
  | 'CARD_NOT_ACTIVE'
  | 'CARD_STALE'
  | 'PREVIEW_NOT_FOUND'
  | 'PREVIEW_STALE'
  | 'NO_UNDO'
  | 'VALIDATION_ERROR'
  | 'NODE_NOT_FOUND'
  | 'NODE_PINNED'
  | 'CANDIDATE_NOT_FOUND'
  | 'RESOLUTION_NOT_FOUND'
  | 'NO_ACTIVE_ITINERARY'
  | 'NO_OPTION'
  | 'NO_DRAFT_TO_ACTIVATE'
  | 'DB_BUSY'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;
  readonly snapshot?: unknown;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    details?: unknown,
    snapshot?: unknown
  ) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.snapshot = snapshot;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function isSqliteBusy(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; message?: unknown };
  const code = typeof record.code === 'string' ? record.code.toUpperCase() : '';
  const message = typeof record.message === 'string' ? record.message : '';
  return code.includes('SQLITE_BUSY') || message.includes('SQLITE_BUSY') || message.includes('database is locked');
}
