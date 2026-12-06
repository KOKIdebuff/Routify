import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { UiApiError } from '../hooks/useRoutifyApi';

interface ApiStatusBannerProps {
  error: UiApiError | null;
  onDismiss: () => void;
  onRetry?: () => void;
}

/**
 * Dismissible inline notice for backend/API errors (409 conflicts, network
 * failures, validation errors...). Rendered below the header while the app is
 * still usable with the latest known snapshot.
 */
export const ApiStatusBanner: React.FC<ApiStatusBannerProps> = ({
  error,
  onDismiss,
  onRetry,
}) => {
  if (!error) return null;

  return (
    <div role="status" className="border-b border-[#F59E0B]/40 bg-[#FEF3C7]/70">
      <div className="mx-auto flex max-w-3xl items-start justify-between gap-3 px-4 py-2 sm:px-6">
        <div className="flex min-w-0 items-start gap-2 text-xs leading-relaxed text-[#78350F]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B45309]" />
          <span>
            {error.message}
            {error.code && (
              <span className="ml-2 whitespace-nowrap font-mono text-[10px] text-[#A16207]">
                [{error.code}
                {error.requestId ? ` · ${error.requestId}` : ''}]
              </span>
            )}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-md border border-[#F59E0B]/50 bg-white/70 px-2 py-0.5 text-[11px] font-medium text-[#78350F] hover:bg-white transition-colors cursor-pointer"
            >
              重试
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="关闭提示"
            className="rounded-md p-1 text-[#A16207] hover:bg-white/70 hover:text-[#78350F] transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
