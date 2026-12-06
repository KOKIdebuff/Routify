import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
} from 'lucide-react';
import { BlockedResolutionCard } from './components/cards/BlockedResolutionCard';
import { ConflictConfirmCard } from './components/cards/ConflictConfirmCard';
import { ItineraryCard } from './components/cards/ItineraryCard';
import { OptionCompareCard } from './components/cards/OptionCompareCard';
import { TripParamCard } from './components/cards/TripParamCard';
import { HistorySidebar } from './components/HistorySidebar';
import { TripDrawer } from './components/TripDrawer';
import { WelcomeView } from './components/WelcomeView';
import { ApiStatusBanner } from './components/ApiStatusBanner';
import { useRoutifyApi } from './hooks/useRoutifyApi';

export default function App() {
  const {
    state,
    messages,
    memories,
    isStreaming,
    draftSummaries,
    activeDraftId,
    latestUndoEntry,
    pendingDryRun,
    sendMessage,
    submitTripParams,
    reopenParamCard,
    resolveConflict,
    selectPackageOption,
    toggleNodePin,
    getSwapCandidates,
    applySwapCandidate,
    confirmDryRunPreview,
    cancelDryRunPreview,
    removeNode,
    reorderNode,
    resolveBlocked,
    undoLastEdit,
    switchDraft,
    createNewDraft,
    deleteDraft,
    resetMemories,
    isLoading,
    hasSnapshot,
    error,
    dismissError,
    retryBootstrap,
  } = useRoutifyApi();

  const [input, setInput] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isStreaming]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FBF9F5] text-[#1C1917]">
        <div className="flex flex-col items-center gap-3 text-sm text-[#57534E]">
          <Loader2 className="h-5 w-5 animate-spin text-[#14532D]" />
          <span>正在连接 Routify 后端…</span>
        </div>
      </div>
    );
  }

  if (!hasSnapshot && error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FBF9F5] px-4 text-[#1C1917]">
        <div className="w-full max-w-md rounded-xl border border-[#E7E2D8] bg-white p-6">
          <h1 className="font-editorial text-lg font-medium">后端连接失败</h1>
          <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
            {error.message}
          </p>
          {(error.code || error.requestId) && (
            <p className="mt-2 font-mono text-[11px] text-[#A8A29E]">
              {error.code}
              {error.requestId ? ` · ${error.requestId}` : ''}
            </p>
          )}
          <button
            type="button"
            onClick={retryBootstrap}
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-[#14532D] px-4 py-2 text-xs font-medium text-white hover:bg-[#166534] transition-colors cursor-pointer"
          >
            重试连接
          </button>
        </div>
      </div>
    );
  }

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    sendMessage(input);
    setInput('');
  };

  const hasWaitingCard = messages.some(
    (m) =>
      m.card &&
      m.card.status === 'active' &&
      m.card.card_type !== 'itinerary'
  );

  const ledger = state.constraints_ledger;
  const activeItineraryCardId = [...messages]
    .reverse()
    .find((m) => m.card?.card_type === 'itinerary' && m.card.status === 'active')
    ?.card?.card_id;

  const headerTripSummary = ledger.destination
    ? `${ledger.origin ? `${ledger.origin} → ` : ''}${ledger.destination}${
        state.days.length > 0 ? ` · ${state.days.length} 日` : ''
      }${ledger.total_budget ? ` · 预算 ¥${ledger.total_budget.toLocaleString()}` : ''}`
    : '新旅程规划';

  return (
    <div className="flex min-h-screen flex-col bg-[#FBF9F5] text-[#1C1917]">
      {/* Top Bar: strict 3-zone single-row contract */}
      <header className="sticky top-0 z-30 border-b border-[#E7E2D8] bg-[#FBF9F5]/95 backdrop-blur-sm">
        <div className="flex h-14 items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6">
          {/* Zone 1: History sidebar collapse toggle + Routify serif wordmark */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setDesktopSidebarOpen((v) => !v)}
              aria-label={desktopSidebarOpen ? '收起历史栏' : '展开历史栏'}
              title={desktopSidebarOpen ? '收起历史栏' : '展开历史栏'}
              className="hidden md:inline-flex items-center justify-center rounded-lg p-1.5 text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917] transition-colors cursor-pointer"
            >
              {desktopSidebarOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="展开历史栏"
              title="展开历史栏"
              className="inline-flex md:hidden items-center justify-center rounded-lg p-1.5 text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917] transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={createNewDraft}
              className="font-editorial text-xl font-semibold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Routify
            </button>
          </div>

          {/* Zone 2: Quiet plain-text current trip title (no dropdown) */}
          <div className="hidden min-w-0 truncate text-xs text-[#57534E] sm:block">
            {headerTripSummary}
          </div>

          {/* Zone 3: 1 primary action (Open Itinerary Drawer) */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E7E2D8] bg-white px-4 py-1.5 text-xs font-medium text-[#1C1917] hover:border-[#14532D] hover:bg-[#ECFDF5]/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5 text-[#14532D]" />
              <span>
                我的行程单
                {state.days.length > 0 ? ` (${state.days.length}天)` : ''}
              </span>
            </button>
          </div>
        </div>
      </header>

      <ApiStatusBanner error={error} onDismiss={dismissError} />

      {/* Workspace Body: Collapsible Left History Sidebar + Centered Conversation Flow */}
      <div className="flex flex-1 min-w-0">
        <HistorySidebar
          isDesktopOpen={desktopSidebarOpen}
          isMobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
          draftSummaries={draftSummaries}
          activeDraftId={activeDraftId}
          onCreateNew={createNewDraft}
          onSelectDraft={switchDraft}
          onDeleteDraft={deleteDraft}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-10 pt-6 sm:px-6">
            {messages.length === 0 ? (
              <WelcomeView onSelectPrompt={(prompt) => sendMessage(prompt)} />
            ) : (
              <div className="space-y-6">
                {messages.map((msg) => {
                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-[85%] rounded-2xl rounded-br-sm border border-[#E7E2D8] bg-[#F4F0E8] px-4 py-2.5 text-sm leading-relaxed text-[#1C1917]">
                          {msg.text}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={msg.id} className="space-y-2">
                      {/* Streaming multi-stage progress bubble */}
                      {msg.is_streaming && msg.streaming_stages && (
                        <div className="rounded-xl border border-[#E7E2D8] bg-white px-5 py-4">
                          <div className="space-y-2.5">
                            {msg.streaming_stages.map((stage) => (
                              <div
                                key={stage.id}
                                className="flex items-center gap-2.5 text-sm"
                              >
                                {stage.status === 'done' ? (
                                  <Check className="h-4 w-4 shrink-0 text-[#14532D]" />
                                ) : stage.status === 'active' ? (
                                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#14532D]" />
                                ) : (
                                  <span className="h-4 w-4 shrink-0 text-center text-xs text-[#A8A29E]">
                                    ·
                                  </span>
                                )}
                                <span
                                  className={
                                    stage.status === 'pending'
                                      ? 'text-[#A8A29E]'
                                      : stage.status === 'active'
                                        ? 'font-medium text-[#1C1917]'
                                        : 'text-[#57534E]'
                                  }
                                >
                                  {stage.label}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Assistant prose */}
                      {msg.text && (
                        <div className="text-[15px] leading-relaxed text-[#1C1917]">
                          {msg.text}
                        </div>
                      )}

                      {/* Embedded Generative UI Cards */}
                      {msg.card?.card_type === 'trip_param' && (
                        <TripParamCard
                          card={msg.card}
                          sessionId={state.session_id}
                          onSubmit={submitTripParams}
                          onReopen={reopenParamCard}
                        />
                      )}

                      {msg.card?.card_type === 'conflict_confirm' && (
                        <ConflictConfirmCard
                          card={msg.card}
                          sessionId={state.session_id}
                          onResolve={resolveConflict}
                        />
                      )}

                      {msg.card?.card_type === 'option_compare' && (
                        <OptionCompareCard
                          card={msg.card}
                          sessionId={state.session_id}
                          onSelect={selectPackageOption}
                        />
                      )}

                      {msg.card?.card_type === 'itinerary' && (
                        <ItineraryCard
                          card={msg.card}
                          pendingDryRun={
                            msg.card.card_id === activeItineraryCardId ? pendingDryRun : null
                          }
                          onConfirmDryRun={confirmDryRunPreview}
                          onCancelDryRun={cancelDryRunPreview}
                          latestUndoEntry={
                            msg.card.card_id === activeItineraryCardId ? latestUndoEntry : null
                          }
                          onUndoLastEdit={undoLastEdit}
                          onTogglePin={toggleNodePin}
                          getSwapCandidates={getSwapCandidates}
                          onApplySwapCandidate={applySwapCandidate}
                          onRemoveNode={removeNode}
                          onReorderNode={reorderNode}
                        />
                      )}

                      {msg.card?.card_type === 'blocked_resolve' && (
                        <BlockedResolutionCard
                          card={msg.card}
                          sessionId={state.session_id}
                          onResolve={resolveBlocked}
                        />
                      )}
                    </div>
                  );
                })}
                <div ref={bottomRef} />
              </div>
            )}
          </main>

          {/* Bottom Sticky Input Bar (scoped within conversation column) */}
          <div className="sticky bottom-0 z-20 border-t border-[#E7E2D8] bg-[#FBF9F5]/95 backdrop-blur-sm">
            <div className="mx-auto max-w-3xl px-4 py-3 sm:px-6">
              <form onSubmit={handleSend} className="flex items-center gap-2.5">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    isStreaming || hasWaitingCard
                      ? '有新想法？直接输入即可中断并调整当前规划...'
                      : state.status === 'READY'
                        ? '试试说：“把第1天餐厅换一下”、“预算加到10000”或“改去成都”'
                        : '告诉我目的地、天数、预算或同行人要求...'
                  }
                  className="h-10 flex-1 rounded-lg border border-[#E7E2D8] bg-white px-4 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:border-[#14532D] focus:outline-none disabled:bg-[#F4F0E8] disabled:text-[#A8A29E]"
                  disabled={isStreaming}
                />

                <button
                  type="submit"
                  disabled={!input.trim() || isStreaming}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#14532D] px-4 text-xs font-medium text-white hover:bg-[#166534] disabled:bg-[#D6CEBE] disabled:text-white/80 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>发送</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>

      {/* Right Slide-Over Drawer */}
      <TripDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        state={state}
        memories={memories}
        onToggleNodePin={(dayIdx, nodeId) => {
          if (activeItineraryCardId) {
            toggleNodePin(activeItineraryCardId, dayIdx, nodeId);
          }
        }}
        onResetMemories={resetMemories}
      />
    </div>
  );
}
