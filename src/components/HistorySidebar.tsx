import React from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { TripDraftSummary } from '../types/routify';

interface HistorySidebarProps {
  isDesktopOpen: boolean;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
  draftSummaries: TripDraftSummary[];
  activeDraftId: string;
  onCreateNew: () => void;
  onSelectDraft: (id: string) => void;
  onDeleteDraft: (id: string) => void;
}

function formatRelativeTime(ts: number): string {
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const HistorySidebar: React.FC<HistorySidebarProps> = ({
  isDesktopOpen,
  isMobileOpen,
  onCloseMobile,
  draftSummaries,
  activeDraftId,
  onCreateNew,
  onSelectDraft,
  onDeleteDraft,
}) => {
  const renderListBody = (isMobile: boolean) => (
    <>
      {/* New Conversation Button */}
      <div className="border-b border-[#E7E2D8] p-3">
        <button
          type="button"
          onClick={() => {
            onCreateNew();
            if (isMobile) onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#14532D]/30 bg-white px-3 py-2 text-xs font-medium text-[#14532D] hover:bg-[#ECFDF5] transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span>新建对话</span>
        </button>
      </div>

      {/* Section Caption */}
      <div className="px-4 pt-3 pb-1.5 text-[11px] font-medium text-[#78716C]">
        历史行程对话
      </div>

      {/* Two-Line Minimalist Draft Rows (zero pills) */}
      <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-1">
        {draftSummaries.map((draft) => {
          const isActive = draft.id === activeDraftId;
          const canDelete = !(draftSummaries.length === 1 && draft.is_empty);

          return (
            <div
              key={draft.id}
              className={`group flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-2 transition-colors ${
                isActive
                  ? 'bg-[#ECFDF5] text-[#14532D]'
                  : 'text-[#1C1917] hover:bg-[#EFEAE0]/80'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  onSelectDraft(draft.id);
                  if (isMobile) onCloseMobile();
                }}
                className="min-w-0 flex-1 text-left cursor-pointer"
              >
                <div
                  className={`truncate text-xs font-semibold ${
                    isActive ? 'text-[#14532D]' : 'text-[#1C1917]'
                  }`}
                >
                  {draft.title}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[#78716C] tabular-nums">
                  <span className={draft.status_label === '已生成' ? 'text-[#14532D]' : ''}>
                    {draft.status_label}
                  </span>
                  <span className="mx-1 text-[#A8A29E]" aria-hidden="true">·</span>
                  <span>{formatRelativeTime(draft.updated_at)}</span>
                </div>
              </button>

              {canDelete && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteDraft(draft.id);
                  }}
                  title="删除会话"
                  aria-label="删除会话"
                  className="rounded-md p-1 text-[#A8A29E] opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100 hover:bg-[#FEF2F2] hover:text-[#B91C1C] transition-all shrink-0 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar (250px, sticky under 56px top bar) */}
      {isDesktopOpen && (
        <aside
          aria-label="对话历史栏"
          className="hidden md:flex md:w-[250px] md:shrink-0 md:flex-col md:sticky md:top-14 md:h-[calc(100vh-3.5rem)] border-r border-[#E7E2D8] bg-[#F6F2EA]/75"
        >
          {renderListBody(false)}
        </aside>
      )}

      {/* Mobile Slide-Over Sidebar */}
      {isMobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-[#1C1917]/30 backdrop-blur-[1px]"
          />
          <aside
            aria-label="对话历史栏"
            className="relative z-10 flex h-full w-[260px] flex-col border-r border-[#E7E2D8] bg-[#FBF9F5] shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-[#E7E2D8] bg-white px-4 py-3">
              <span className="font-editorial text-base font-medium text-[#1C1917]">
                Routify
              </span>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="收起历史栏"
                className="rounded-lg border border-[#E7E2D8] p-1 text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderListBody(true)}
          </aside>
        </div>
      )}
    </>
  );
};
