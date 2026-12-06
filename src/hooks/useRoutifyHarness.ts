import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_MEMORIES,
  getCatalogForDestination,
  getOptionsForMode,
} from '../data/travelCatalog';
import {
  BlockedResolutionAction,
  CardActionPayload,
  ChatMessage,
  ConflictOption,
  ConstraintsLedger,
  EmbeddedCard,
  ItineraryState,
  MemoryAtom,
  OptionCompareMode,
  OptionItem,
  PendingDryRunPreview,
  StreamingStage,
  SwapCandidateOption,
  TripDraft,
  TripDraftSummary,
  UndoEntry,
} from '../types/routify';
import {
  applyCandidateSwapToDay,
  buildInitialDays,
  findSwapCandidate,
  getSwapCandidatesForNode,
  reorderDayNodes,
} from '../engine/itineraryBuilder';
import {
  computeDateRange,
  consolidateMemoryFromState,
  getMissingFields,
  parseUserTravelInput,
  recallAndDetectConflicts,
} from '../engine/nluAndMemory';
import {
  computeTripCostBreakdown,
  repairOrBlockItinerary,
  verifyItinerary,
} from '../engine/verifier';
import { evaluateNodeEditDryRun } from '../engine/dryRunEngine';

const STORAGE_STATE_KEY = 'routify_proto_state_v1';
const STORAGE_MESSAGES_KEY = 'routify_proto_messages_v1';
const STORAGE_MEMORIES_KEY = 'routify_proto_memories_v1';
const STORAGE_DRAFTS_KEY = 'routify_proto_drafts_v1';
const STORAGE_ACTIVE_DRAFT_KEY = 'routify_proto_active_draft_v1';
const MAX_UNDO_STEPS = 15;

function getDayTimePeriodLabel(hhmm: string): string {
  const hour = Number(hhmm.split(':')[0] || 12);
  if (hour < 11) return '上午';
  if (hour < 14) return '午间';
  if (hour < 17) return '下午';
  return '晚间';
}

function makeInitialState(): ItineraryState {
  return {
    session_id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    version: 1,
    fencing_token: 1,
    status: 'COLLECTING',
    memory_snapshot_id: 'snap-0',
    scope_hash: '',
    constraints_ledger: {
      dietary_restrictions: [],
      custom_hard_rules: [],
    },
    days: [],
    resolved_conflicts: [],
  };
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function sanitizeMessagesForSnapshot(msgs: ChatMessage[]): ChatMessage[] {
  return msgs.filter((m) => !m.is_streaming);
}

function isDraftEmpty(state: ItineraryState, msgs: ChatMessage[]): boolean {
  return (
    msgs.length === 0 &&
    !state.constraints_ledger.destination &&
    state.days.length === 0
  );
}

function deriveDraftSummary(
  id: string,
  updatedAt: number,
  state: ItineraryState,
  msgs: ChatMessage[]
): TripDraftSummary {
  const ledger = state.constraints_ledger;
  const empty = isDraftEmpty(state, msgs);
  let title = '新旅程规划';

  if (ledger.destination) {
    title = `${ledger.origin ? `${ledger.origin} → ` : ''}${ledger.destination}${
      state.days.length > 0 ? ` · ${state.days.length} 日` : ''
    }`;
  } else {
    const firstUserMsg = msgs.find((m) => m.role === 'user')?.text.trim();
    if (firstUserMsg) {
      title =
        firstUserMsg.length > 16 ? `${firstUserMsg.slice(0, 16)}…` : firstUserMsg;
    }
  }

  const subParts: string[] = [];
  if (ledger.date_range) {
    subParts.push(`${ledger.date_range[0].slice(5)} 至 ${ledger.date_range[1].slice(5)}`);
  }
  if (ledger.total_budget) {
    subParts.push(`预算 ¥${ledger.total_budget.toLocaleString()}`);
  }
  const subtitle = subParts.length > 0 ? subParts.join(' · ') : '待补充行程信息';

  const status_label =
    state.days.length > 0 && state.status === 'READY'
      ? '已生成'
      : state.status === 'BLOCKED'
        ? '待调整'
        : empty
          ? '新草稿'
          : '规划中';

  return {
    id,
    title,
    subtitle,
    status_label,
    updated_at: updatedAt,
    is_empty: empty,
  };
}

function loadInitialDraftStore(): { drafts: TripDraft[]; activeId: string } {
  try {
    const rawDrafts = localStorage.getItem(STORAGE_DRAFTS_KEY);
    const rawActive = localStorage.getItem(STORAGE_ACTIVE_DRAFT_KEY);
    if (rawDrafts) {
      const parsed = JSON.parse(rawDrafts) as TripDraft[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const cleaned = parsed.map((d) => ({
          ...d,
          messages: sanitizeMessagesForSnapshot(d.messages || []),
        }));
        const activeExists = cleaned.some((d) => d.id === rawActive);
        return {
          drafts: cleaned,
          activeId: activeExists && rawActive ? rawActive : cleaned[0].id,
        };
      }
    }

    // Seamless migration from single-draft storage keys
    const legacyStateRaw = localStorage.getItem(STORAGE_STATE_KEY);
    const legacyMsgsRaw = localStorage.getItem(STORAGE_MESSAGES_KEY);
    if (legacyStateRaw || legacyMsgsRaw) {
      const legacyState: ItineraryState = legacyStateRaw
        ? JSON.parse(legacyStateRaw)
        : makeInitialState();
      const legacyMsgs: ChatMessage[] = legacyMsgsRaw
        ? sanitizeMessagesForSnapshot(JSON.parse(legacyMsgsRaw))
        : [];
      const draftId = legacyState.session_id || uid('draft');
      return {
        drafts: [
          {
            id: draftId,
            updated_at: Date.now(),
            state: legacyState,
            messages: legacyMsgs,
          },
        ],
        activeId: draftId,
      };
    }
  } catch {
    // ignore storage errors
  }

  const fresh = makeInitialState();
  return {
    drafts: [
      {
        id: fresh.session_id,
        updated_at: Date.now(),
        state: fresh,
        messages: [],
      },
    ],
    activeId: fresh.session_id,
  };
}

function buildPrebookedSummary(ledger: ConstraintsLedger): string | undefined {
  const parts: string[] = [];
  if (ledger.prebooked?.flight?.enabled) {
    const f = ledger.prebooked.flight;
    const costPart = f.cost && f.cost > 0 ? `（已付 ¥${f.cost.toLocaleString()}）` : '';
    parts.push(`已自订往返交通 ${f.arrival_time} 抵 / ${f.departure_time} 返${costPart}`);
  }
  if (ledger.prebooked?.hotel?.enabled && ledger.prebooked.hotel.district.trim()) {
    const h = ledger.prebooked.hotel;
    const costPart = h.cost_total && h.cost_total > 0 ? `（已付 ¥${h.cost_total.toLocaleString()}）` : '';
    parts.push(`已自订住宿·${h.district.trim()}${costPart}`);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export function useRoutifyHarness() {
  const initialStoreRef = useRef<{ drafts: TripDraft[]; activeId: string } | null>(null);
  if (!initialStoreRef.current) {
    initialStoreRef.current = loadInitialDraftStore();
  }

  const [drafts, setDrafts] = useState<TripDraft[]>(initialStoreRef.current.drafts);
  const [activeDraftId, setActiveDraftId] = useState<string>(initialStoreRef.current.activeId);

  const initialActiveDraft =
    initialStoreRef.current.drafts.find((d) => d.id === initialStoreRef.current!.activeId) ||
    initialStoreRef.current.drafts[0];

  const [state, setState] = useState<ItineraryState>(initialActiveDraft.state);
  const [messages, setMessages] = useState<ChatMessage[]>(initialActiveDraft.messages);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>(initialActiveDraft.undo_stack || []);
  const [pendingDryRun, setPendingDryRun] = useState<PendingDryRunPreview | null>(null);

  const [memories, setMemories] = useState<MemoryAtom[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_MEMORIES_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return DEFAULT_MEMORIES;
  });

  const [isStreaming, setIsStreaming] = useState(false);

  const stateRef = useRef(state);
  const messagesRef = useRef(messages);
  const undoStackRef = useRef(undoStack);
  const memoriesRef = useRef(memories);
  const draftsRef = useRef(drafts);
  const activeDraftIdRef = useRef(activeDraftId);
  const skipTimestampBumpRef = useRef(true);

  const maxExistingCardVer = initialStoreRef.current.drafts.reduce((maxV, d) => {
    const draftMax = d.messages.reduce(
      (mMax, m) => Math.max(mMax, m.card?.card_version || 0),
      0
    );
    return Math.max(maxV, draftMax);
  }, 1);

  const cardCounterRef = useRef(maxExistingCardVer + 1);
  const seenActionsRef = useRef<Set<string>>(new Set());
  const activeTimersRef = useRef<number[]>([]);

  useEffect(() => {
    draftsRef.current = drafts;
    try {
      localStorage.setItem(STORAGE_DRAFTS_KEY, JSON.stringify(drafts));
    } catch {
      // ignore
    }
  }, [drafts]);

  useEffect(() => {
    activeDraftIdRef.current = activeDraftId;
    try {
      localStorage.setItem(STORAGE_ACTIVE_DRAFT_KEY, activeDraftId);
    } catch {
      // ignore
    }
  }, [activeDraftId]);

  useEffect(() => {
    stateRef.current = state;
    messagesRef.current = messages;
    undoStackRef.current = undoStack;
    const currentId = activeDraftIdRef.current;
    const shouldBump = !skipTimestampBumpRef.current;
    skipTimestampBumpRef.current = false;

    setDrafts((prev) => {
      const idx = prev.findIndex((d) => d.id === currentId);
      const snapshotMsgs = sanitizeMessagesForSnapshot(messages);
      if (idx === -1) {
        return [
          {
            id: currentId,
            updated_at: Date.now(),
            state,
            messages: snapshotMsgs,
            undo_stack: undoStack,
          },
          ...prev,
        ];
      }
      const existing = prev[idx];
      const next = [...prev];
      next[idx] = {
        ...existing,
        updated_at: shouldBump ? Date.now() : existing.updated_at,
        state,
        messages: snapshotMsgs,
        undo_stack: undoStack,
      };
      return next;
    });
  }, [state, messages, undoStack]);

  useEffect(() => {
    memoriesRef.current = memories;
    try {
      localStorage.setItem(STORAGE_MEMORIES_KEY, JSON.stringify(memories));
    } catch {
      // ignore
    }
  }, [memories]);

  const clearTimers = useCallback(() => {
    activeTimersRef.current.forEach((t) => window.clearTimeout(t));
    activeTimersRef.current = [];
  }, []);

  const nextCardVersion = () => {
    cardCounterRef.current += 1;
    return cardCounterRef.current;
  };

  const commitState = useCallback((updater: (prev: ItineraryState) => ItineraryState) => {
    setState((prev) => {
      const next = updater(prev);
      stateRef.current = next;
      return next;
    });
  }, []);

  const commitMessages = useCallback((updater: (prev: ChatMessage[]) => ChatMessage[]) => {
    setMessages((prev) => {
      const next = updater(prev);
      messagesRef.current = next;
      return next;
    });
  }, []);

  const commitUndoStack = useCallback((updater: (prev: UndoEntry[]) => UndoEntry[]) => {
    setUndoStack((prev) => {
      const next = updater(prev);
      undoStackRef.current = next;
      return next;
    });
  }, []);

  const pushUndoEntry = useCallback(
    (
      summaryText: string,
      nextState: ItineraryState,
      beforeState: ItineraryState,
      beforeMessages: ChatMessage[]
    ) => {
      const costs = computeTripCostBreakdown(nextState);
      const totalBudget = nextState.constraints_ledger.total_budget || 8000;
      const entry: UndoEntry = {
        id: uid('undo'),
        summary_text: summaryText,
        remaining_budget: totalBudget - costs.totalCost,
        total_budget: totalBudget,
        state_snapshot: JSON.parse(JSON.stringify(beforeState)) as ItineraryState,
        messages_snapshot: JSON.parse(
          JSON.stringify(sanitizeMessagesForSnapshot(beforeMessages))
        ) as ChatMessage[],
        created_at: Date.now(),
      };
      commitUndoStack((prev) => [...prev.slice(-(MAX_UNDO_STEPS - 1)), entry]);
    },
    [commitUndoStack]
  );

  // Run multi-stage simulated streaming progress with strict Fencing Token check
  const runStagedStream = useCallback(
    (
      assistantMsgId: string,
      stages: string[],
      fencingToken: number,
      onComplete: () => void
    ) => {
      setIsStreaming(true);
      const stageObjects: StreamingStage[] = stages.map((label, i) => ({
        id: `st-${i}`,
        label,
        status: i === 0 ? 'active' : 'pending',
      }));

      commitMessages((prev) => [
        ...prev,
        {
          id: assistantMsgId,
          role: 'assistant',
          text: '',
          is_streaming: true,
          streaming_stages: stageObjects,
          created_at: Date.now(),
        },
      ]);

      stages.forEach((_, idx) => {
        const delay = (idx + 1) * 420;
        const timer = window.setTimeout(() => {
          // Fencing check: discard if interrupted!
          if (stateRef.current.fencing_token !== fencingToken) return;

          if (idx < stages.length - 1) {
            commitMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId && m.streaming_stages
                  ? {
                      ...m,
                      streaming_stages: m.streaming_stages.map((s, sIdx) => ({
                        ...s,
                        status: sIdx <= idx ? 'done' : sIdx === idx + 1 ? 'active' : 'pending',
                      })),
                    }
                  : m
              )
            );
          } else {
            setIsStreaming(false);
            onComplete();
          }
        }, delay);
        activeTimersRef.current.push(timer);
      });
    },
    [commitMessages]
  );

  // Emit OptionCompareCard or direct ItineraryCard after constraints & conflict check
  const proceedAfterParams = useCallback(
    (
      ledger: ConstraintsLedger,
      fencingToken: number,
      currentVersion: number,
      skipCompare = false,
      undoContext?: {
        summaryText: string;
        beforeState: ItineraryState;
        beforeMessages: ChatMessage[];
      }
    ) => {
      const conflict = recallAndDetectConflicts(
        ledger,
        memoriesRef.current,
        stateRef.current.resolved_conflicts
      );

      if (conflict) {
        const cardVersion = nextCardVersion();
        const msgId = uid('msg');
        runStagedStream(
          msgId,
          ['核对旅行偏好与饮食忌口', '检视过往出行习惯'],
          fencingToken,
          () => {
            if (stateRef.current.fencing_token !== fencingToken) return;
            commitState((prev) => ({
              ...prev,
              version: prev.version + 1,
              status: 'COLLECTING',
            }));
            commitMessages((prev) =>
              prev.map((m) =>
                m.id === msgId
                  ? {
                      ...m,
                      is_streaming: false,
                      streaming_stages: undefined,
                      text: conflict.summary,
                      card: {
                        card_id: uid('card'),
                        card_type: 'conflict_confirm',
                        card_version: cardVersion,
                        base_version: currentVersion + 1,
                        status: 'active',
                        conflict_confirm: conflict,
                      },
                    }
                  : m
              )
            );
          }
        );
        return;
      }

      const catalog = getCatalogForDestination(ledger.destination);
      const hasPrebookedFlight = Boolean(ledger.prebooked?.flight?.enabled);
      const hasPrebookedHotel = Boolean(
        ledger.prebooked?.hotel?.enabled && ledger.prebooked.hotel.district.trim()
      );
      const bothPrebooked = hasPrebookedFlight && hasPrebookedHotel;
      const prebookedSummary = buildPrebookedSummary(ledger);

      if (!skipCompare && !stateRef.current.selected_option && !bothPrebooked) {
        const mode: OptionCompareMode = hasPrebookedFlight
          ? 'hotel_only'
          : hasPrebookedHotel
            ? 'flight_only'
            : 'bundle';
        const options = getOptionsForMode(catalog, mode, ledger.prebooked, ledger);
        const isLowBudget =
          typeof ledger.total_budget === 'number' &&
          ledger.total_budget > 0 &&
          ledger.total_budget <= 1500;
        const isDayTrip = options.every((o) => !o.hotel_summary) && mode === 'bundle';
        const lockedContextNote =
          mode === 'hotel_only'
            ? `已锁定自订往返交通（${ledger.prebooked!.flight!.arrival_time} 抵达 · ${ledger.prebooked!.flight!.departure_time} 返程），仅为您比选住宿方案`
            : mode === 'flight_only'
              ? `已锁定自订住宿区域（${ledger.prebooked!.hotel!.district.trim()}），仅为您比选往返交通班次`
              : undefined;
        const promptText =
          mode === 'hotel_only'
            ? `已锁定您预填的往返交通时段（${ledger.prebooked!.flight!.arrival_time} 抵达 / ${ledger.prebooked!.flight!.departure_time} 返程），为您匹配出三家${isLowBudget ? '高性价比经济' : '高适配'}${catalog.city}住宿方案，选定后我将继续编排每日动线：`
            : mode === 'flight_only'
              ? `已锁定您预填的住宿位置（${ledger.prebooked!.hotel!.district.trim()}），为您筛选出三组前往${catalog.city}的${isLowBudget ? '省钱实惠' : ''}往返交通班次，选定后我将继续编排每日动线：`
              : isDayTrip
                ? `已为您筛选出前往${catalog.city}的三组当日往返短途交通方案（无需过夜住宿），选定后我将继续编排全天行程：`
                : isLowBudget
                  ? `已结合您的 ¥${ledger.total_budget?.toLocaleString()} 预算上限，为您筛选出前往${catalog.city}的三组穷游/短途交通与住宿方案，选定后我将继续编排每日行程：`
                  : `已为您筛选出前往${catalog.city}的三组高匹配交通与住宿方案，选定并锁定后我将继续编排每日详细动线：`;
        const stageTwoLabel =
          mode === 'hotel_only'
            ? '结合落地时间筛选核心区域住宿方案...'
            : mode === 'flight_only'
              ? '结合已订住宿商圈筛选往返交通班次...'
              : isLowBudget
                ? '匹配青旅、快捷连锁与高性价比铁路班次...'
                : '并发检索航班与核心区域住宿组合...';

        const cardVersion = nextCardVersion();
        const msgId = uid('msg');
        runStagedStream(
          msgId,
          [
            `加载 ${catalog.city} 偏好与硬约束账本`,
            stageTwoLabel,
            '核算剩余预算与同行人数适配度',
          ],
          fencingToken,
          () => {
            if (stateRef.current.fencing_token !== fencingToken) return;
            commitState((prev) => ({
              ...prev,
              version: prev.version + 1,
              status: 'SELECTING',
            }));
            commitMessages((prev) =>
              prev.map((m) =>
                m.id === msgId
                  ? {
                      ...m,
                      is_streaming: false,
                      streaming_stages: undefined,
                      text: promptText,
                      card: {
                        card_id: uid('card'),
                        card_type: 'option_compare',
                        card_version: cardVersion,
                        base_version: stateRef.current.version,
                        status: 'active',
                        option_compare: {
                          mode,
                          destination: catalog.city,
                          locked_context_note: lockedContextNote,
                          options,
                        },
                      },
                    }
                  : m
              )
            );
          }
        );
        return;
      }

      // Generate & verify full itinerary
      const msgId = uid('msg');
      const cardVersion = nextCardVersion();
      runStagedStream(
        msgId,
        [
          bothPrebooked ? '锁定自订机酒锚点与硬约束账本' : '加载已锁定交通住宿与硬约束账本',
          `编排 ${catalog.city} 逐日景点与餐厅动线...`,
          '校验营业时间、闭馆日与接驳预算规则 (20项)...',
        ],
        fencingToken,
        () => {
          if (stateRef.current.fencing_token !== fencingToken) return;

          const fallbackMode: OptionCompareMode = hasPrebookedFlight
            ? 'hotel_only'
            : hasPrebookedHotel
              ? 'flight_only'
              : 'bundle';
          const fallbackOptions = getOptionsForMode(
            catalog,
            fallbackMode,
            ledger.prebooked,
            ledger
          );
          const tierIdx =
            ledger.hotel_tier === 'luxury' ? 2 : ledger.hotel_tier === 'comfort' ? 1 : 0;

          const activeOpt = bothPrebooked
            ? undefined
            : stateRef.current.selected_option || fallbackOptions[tierIdx];

          const draftDays = buildInitialDays(ledger, catalog, activeOpt);
          const draftState: ItineraryState = {
            ...stateRef.current,
            constraints_ledger: ledger,
            selected_option: activeOpt,
            days: draftDays,
          };

          const { repairedState, report, blockedData } = repairOrBlockItinerary(
            draftState,
            catalog
          );

          if (blockedData) {
            const blockedNextState: ItineraryState = {
              ...repairedState,
              version: repairedState.version + 1,
              status: 'BLOCKED',
            };
            if (undoContext) {
              pushUndoEntry(
                undoContext.summaryText,
                blockedNextState,
                undoContext.beforeState,
                undoContext.beforeMessages
              );
            }
            commitState(() => blockedNextState);
            commitMessages((prev) =>
              prev.map((m) =>
                m.id === msgId
                  ? {
                      ...m,
                      is_streaming: false,
                      streaming_stages: undefined,
                      text: `在为您校验 ${catalog.city} 行程时发现一处无法直接绕过的客观限制，您可以直接选择下方的替代方案一键解套：`,
                      card: {
                        card_id: uid('card'),
                        card_type: 'blocked_resolve',
                        card_version: cardVersion,
                        base_version: stateRef.current.version,
                        status: 'active',
                        blocked_resolve: blockedData,
                      },
                    }
                  : m
              )
            );
            return;
          }

          const costs = computeTripCostBreakdown(repairedState);
          const readyNextState: ItineraryState = {
            ...repairedState,
            version: repairedState.version + 1,
            status: 'READY',
          };

          if (undoContext) {
            pushUndoEntry(
              undoContext.summaryText,
              readyNextState,
              undoContext.beforeState,
              undoContext.beforeMessages
            );
          }

          commitState(() => readyNextState);

          // Silently consolidate long-term preference memory
          setMemories((prevMem) => consolidateMemoryFromState(repairedState, prevMem));

          commitMessages((prev) =>
            prev.map((m) =>
              m.id === msgId
                ? {
                    ...m,
                    is_streaming: false,
                    streaming_stages: undefined,
                    text: bothPrebooked
                      ? `已直接锁定您预填的交通与住宿锚点，为您生成 ${catalog.city} ${repairedState.days.length} 日行程，并完成全部 20 项时间窗、接驳预留与预算规则核验：`
                      : `已为您生成 ${catalog.city} ${repairedState.days.length} 日行程，并完成全部 20 项营业时间、交通衔接与预算规则核验。您可以点击任意节点进行锁定或微调：`,
                    card: {
                      card_id: uid('card'),
                      card_type: 'itinerary',
                      card_version: cardVersion,
                      base_version: stateRef.current.version,
                      status: 'active',
                      itinerary: {
                        destination: catalog.city,
                        cover_image: catalog.cover_image,
                        days: repairedState.days,
                        total_budget: ledger.total_budget || 8000,
                        package_cost: costs.committedPackageCost,
                        total_cost: costs.totalCost,
                        verifier_report: report,
                        selected_option: activeOpt,
                        prebooked_summary: prebookedSummary,
                      },
                    },
                  }
                : m
            )
          );
        }
      );
    },
    [commitMessages, commitState, pushUndoEntry, runStagedStream]
  );

  // Send user text (handles cold start, skip-card abort + fencing, and natural language edits)
  const sendMessage = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      // 1. Drift Guard + Fencing: abort any in-flight stream & invalidate active waiting cards!
      const wasInterrupting =
        isStreaming ||
        messagesRef.current.some(
          (m) =>
            m.card &&
            m.card.status === 'active' &&
            (m.card.card_type === 'trip_param' ||
              m.card.card_type === 'option_compare' ||
              m.card.card_type === 'conflict_confirm' ||
              m.card.card_type === 'blocked_resolve')
        );

      clearTimers();
      setIsStreaming(false);
      setPendingDryRun(null);

      const newFence = stateRef.current.fencing_token + 1;
      const newVersion = stateRef.current.version + 1;

      if (wasInterrupting) {
        commitMessages((prev) =>
          prev
            .filter((m) => !m.is_streaming) // drop incomplete stream bubble cleanly
            .map((m) =>
              m.card &&
              m.card.status === 'active' &&
              m.card.card_type !== 'itinerary'
                ? {
                    ...m,
                    card: {
                      ...m.card,
                      status: 'invalidated',
                      invalidated_reason: '已被新输入替代',
                    },
                  }
                : m
            )
        );
      }

      // Append user message
      commitMessages((prev) => [
        ...prev,
        {
          id: uid('usr'),
          role: 'user',
          text,
          created_at: Date.now(),
        },
      ]);

      const parsed = parseUserTravelInput(text, stateRef.current.constraints_ledger);

      // Handle quick natural-language edit on existing READY itinerary
      if (
        stateRef.current.status === 'READY' &&
        stateRef.current.days.length > 0 &&
        (parsed.intent === 'swap_node' ||
          parsed.intent === 'change_budget' ||
          parsed.intent === 'extend_days')
      ) {
        const beforeState = JSON.parse(JSON.stringify(stateRef.current)) as ItineraryState;
        const beforeMessages = JSON.parse(
          JSON.stringify(sanitizeMessagesForSnapshot(messagesRef.current))
        ) as ChatMessage[];

        const nextLedger: ConstraintsLedger = {
          ...stateRef.current.constraints_ledger,
          ...parsed.patch,
        };

        if (parsed.intent === 'extend_days' && nextLedger.date_range) {
          const curCount = stateRef.current.days.length;
          nextLedger.date_range = computeDateRange(Math.min(7, curCount + 1));
          commitState((prev) => ({
            ...prev,
            version: newVersion,
            fencing_token: newFence,
            constraints_ledger: nextLedger,
          }));
          // Mark old itinerary cards as superseded
          commitMessages((prev) =>
            prev.map((m) =>
              m.card?.card_type === 'itinerary' && m.card.status === 'active'
                ? { ...m, card: { ...m.card, status: 'superseded' } }
                : m
            )
          );
          proceedAfterParams(nextLedger, newFence, newVersion, true, {
            summaryText: `已为你将行程扩展至 ${Math.min(7, curCount + 1)} 天`,
            beforeState,
            beforeMessages,
          });
          return;
        }

        if (parsed.intent === 'change_budget') {
          commitState((prev) => ({
            ...prev,
            version: newVersion,
            fencing_token: newFence,
            constraints_ledger: nextLedger,
          }));
          commitMessages((prev) =>
            prev.map((m) =>
              m.card?.card_type === 'itinerary' && m.card.status === 'active'
                ? { ...m, card: { ...m.card, status: 'superseded' } }
                : m
            )
          );
          proceedAfterParams(nextLedger, newFence, newVersion, true, {
            summaryText: `已为你调整总预算至 ¥${(nextLedger.total_budget || 8000).toLocaleString()}`,
            beforeState,
            beforeMessages,
          });
          return;
        }

        if (parsed.intent === 'swap_node') {
          const targetDayIdx = parsed.requested_day || 1;
          const cat = parsed.swap_category || 'dining';
          const catalog = getCatalogForDestination(nextLedger.destination);
          const workingDays = JSON.parse(JSON.stringify(stateRef.current.days)) as typeof stateRef.current.days;
          const day = workingDays.find((d) => d.day_index === targetDayIdx) || workingDays[0];
          const nodeIdx = day.nodes.findIndex((n) => n.category === cat && !n.is_pinned);

          if (nodeIdx >= 0) {
            const oldNode = day.nodes[nodeIdx];
            const effectiveRestrictions = parsed.wants_hotpot_or_spicy
              ? nextLedger.dietary_restrictions
              : nextLedger.dietary_restrictions;
            const replacement =
              parsed.wants_hotpot_or_spicy && catalog.dining.find((d) => d.dietary_tags?.includes('spicy'))
                ? {
                    ...oldNode,
                    node_id: uid('node'),
                    title: catalog.dining.find((d) => d.dietary_tags?.includes('spicy'))!.title,
                    dietary_tags: ['spicy'],
                    cost:
                      catalog.dining.find((d) => d.dietary_tags?.includes('spicy'))!.base_cost_per_person *
                      (nextLedger.travelers || 2),
                    description: catalog.dining.find((d) => d.dietary_tags?.includes('spicy'))!.description,
                    is_pinned: true,
                    is_just_updated: true,
                  }
                : findSwapCandidate(
                    oldNode,
                    day,
                    workingDays,
                    catalog,
                    effectiveRestrictions,
                    nextLedger.travelers || 2
                  );

            if (replacement) {
              day.nodes = day.nodes.map((n, i) =>
                i === nodeIdx ? replacement : { ...n, is_just_updated: false }
              );
              const nextStateDraft: ItineraryState = {
                ...stateRef.current,
                version: newVersion,
                fencing_token: newFence,
                constraints_ledger: nextLedger,
                days: workingDays,
              };

              const activeItinCardId = [...messagesRef.current]
                .reverse()
                .find((m) => m.card?.card_type === 'itinerary' && m.card.status === 'active')
                ?.card?.card_id;

              const evalResult = evaluateNodeEditDryRun({
                beforeState,
                draftState: nextStateDraft,
                catalog,
                cardId: activeItinCardId || '',
                targetDayIndex: day.day_index,
                targetNodeIdx: nodeIdx,
                anchorNodeId: oldNode.node_id,
                protectedNodeId: replacement.node_id,
                requestedTitle: replacement.title,
              });

              if (evalResult.kind === 'dry_run' && activeItinCardId) {
                setPendingDryRun(evalResult.preview);
                commitMessages((prev) => [
                  ...prev,
                  {
                    id: uid('msg'),
                    role: 'assistant',
                    text: '已为您试算这项调整对预算与整趟行程的影响，请在行程卡内确认是否接受：',
                    created_at: Date.now(),
                  },
                ]);
                return;
              }

              const finalState: ItineraryState =
                evalResult.kind === 'direct'
                  ? { ...evalResult.nextState, status: 'READY' }
                  : { ...evalResult.preview.proposed_state, status: 'READY' };
              const finalReport =
                evalResult.kind === 'direct'
                  ? evalResult.report
                  : evalResult.preview.proposed_report;

              const costs = computeTripCostBreakdown(finalState);
              const slotLabel = getDayTimePeriodLabel(replacement.start_time);

              pushUndoEntry(
                `已为你调整 Day ${day.day_index} ${slotLabel}安排`,
                finalState,
                beforeState,
                beforeMessages
              );

              commitState(() => finalState);
              commitMessages((prev) => [
                ...prev.map((m) =>
                  m.card?.card_type === 'itinerary' && m.card.status === 'active'
                    ? { ...m, card: { ...m.card, status: 'superseded' as const } }
                    : m
                ),
                {
                  id: uid('msg'),
                  role: 'assistant',
                  text: `已将 Day ${day.day_index} 的「${oldNode.title}」替换为「${replacement.title}」，并重新通过全部 20 项行程校验：`,
                  created_at: Date.now(),
                  card: {
                    card_id: uid('card'),
                    card_type: 'itinerary',
                    card_version: nextCardVersion(),
                    base_version: newVersion,
                    status: 'active',
                    itinerary: {
                      destination: catalog.city,
                      cover_image: catalog.cover_image,
                      days: finalState.days,
                      total_budget: nextLedger.total_budget || 8000,
                      package_cost: costs.committedPackageCost,
                      total_cost: costs.totalCost,
                      verifier_report: finalReport,
                      selected_option: finalState.selected_option,
                      prebooked_summary: buildPrebookedSummary(nextLedger),
                    },
                  },
                },
              ]);
              return;
            }
          }
        }
      }

      // Check if switching destination (reset selected_option & scope)
      const isDestinationSwitch =
        parsed.patch.destination &&
        stateRef.current.constraints_ledger.destination &&
        parsed.patch.destination !== stateRef.current.constraints_ledger.destination;

      const mergedLedger: ConstraintsLedger = isDestinationSwitch
        ? {
            origin: parsed.patch.origin || stateRef.current.constraints_ledger.origin,
            destination: parsed.patch.destination,
            date_range: parsed.patch.date_range,
            travelers: parsed.patch.travelers || stateRef.current.constraints_ledger.travelers,
            total_budget: parsed.patch.total_budget,
            dietary_restrictions:
              parsed.patch.dietary_restrictions ||
              stateRef.current.constraints_ledger.dietary_restrictions,
            custom_hard_rules: parsed.patch.custom_hard_rules || [],
            hotel_tier: parsed.patch.hotel_tier,
            pace: parsed.patch.pace,
          }
        : {
            ...stateRef.current.constraints_ledger,
            ...parsed.patch,
          };

      if (isDestinationSwitch) {
        commitMessages((prev) =>
          prev.map((m) =>
            m.card?.card_type === 'itinerary' && m.card.status === 'active'
              ? { ...m, card: { ...m.card, status: 'superseded' } }
              : m
          )
        );
      }

      const newScopeHash = `${mergedLedger.destination || ''}-${mergedLedger.travelers || ''}`;

      commitState((prev) => ({
        ...prev,
        version: newVersion,
        fencing_token: newFence,
        scope_hash: newScopeHash,
        selected_option: isDestinationSwitch ? undefined : prev.selected_option,
        constraints_ledger: mergedLedger,
      }));

      const missing = getMissingFields(mergedLedger);

      if (missing.length > 0) {
        const cardVersion = nextCardVersion();
        commitState((prev) => ({ ...prev, status: 'COLLECTING' }));
        commitMessages((prev) => [
          ...prev,
          {
            id: uid('msg'),
            role: 'assistant',
            text: mergedLedger.destination
              ? `收到！我已记录您想去${mergedLedger.destination}的想法。为了确保行程时间与预算精准可行，请帮我补全以下关键出行信息：`
              : '好的，请帮我确认出发地、目的地、出行日期与预算范围，我将即刻为您规划并核验路线：',
            created_at: Date.now(),
            card: {
              card_id: uid('card'),
              card_type: 'trip_param',
              card_version: cardVersion,
              base_version: newVersion,
              status: 'active',
              trip_param: {
                initial_ledger: {
                  ...mergedLedger,
                  origin: mergedLedger.origin || '上海',
                  destination: mergedLedger.destination || '北京',
                  date_range: mergedLedger.date_range || computeDateRange(4),
                  travelers: mergedLedger.travelers || 2,
                  total_budget: mergedLedger.total_budget || 8000,
                },
                missing_fields: missing,
              },
            },
          },
        ]);
        return;
      }

      // All required slots present -> proceed!
      proceedAfterParams(mergedLedger, newFence, newVersion, false);
    },
    [clearTimers, commitMessages, commitState, isStreaming, proceedAfterParams]
  );

  // Fast Lane: Submit TripParamCard (supports historical rollback if card_version < latest!)
  const submitTripParams = useCallback(
    (action: CardActionPayload, submittedLedger: ConstraintsLedger) => {
      if (seenActionsRef.current.has(action.action_id)) return;
      seenActionsRef.current.add(action.action_id);

      const newFence = stateRef.current.fencing_token + 1;
      const newVersion = stateRef.current.version + 1;

      // Historical card rollback check: invalidate downstream cards!
      const isHistoricalRollback = messagesRef.current.some(
        (m) => m.card && m.card.card_version > action.card_version
      );

      commitMessages((prev) =>
        prev.map((m) => {
          if (!m.card) return m;
          if (m.card.card_id === action.card_id) {
            return {
              ...m,
              card: {
                ...m.card,
                status: 'submitted',
                trip_param: m.card.trip_param
                  ? { ...m.card.trip_param, submitted_ledger: submittedLedger }
                  : undefined,
              },
            };
          }
          if (isHistoricalRollback && m.card.card_version > action.card_version) {
            return {
              ...m,
              card: {
                ...m.card,
                status: m.card.card_type === 'itinerary' ? 'superseded' : 'invalidated',
                invalidated_reason: '上游出行参数已修改',
              },
            };
          }
          return m;
        })
      );

      commitState((prev) => ({
        ...prev,
        version: newVersion,
        fencing_token: newFence,
        selected_option: isHistoricalRollback ? undefined : prev.selected_option,
        resolved_conflicts: isHistoricalRollback ? [] : prev.resolved_conflicts,
        constraints_ledger: submittedLedger,
      }));

      proceedAfterParams(submittedLedger, newFence, newVersion, false);
    },
    [commitMessages, commitState, proceedAfterParams]
  );

  // Fast Lane: Re-open an earlier submitted TripParamCard for rollback editing
  const reopenParamCard = useCallback(
    (cardId: string) => {
      commitMessages((prev) =>
        prev.map((m) =>
          m.card?.card_id === cardId
            ? {
                ...m,
                card: {
                  ...m.card,
                  status: 'active',
                  trip_param: m.card.trip_param
                    ? {
                        ...m.card.trip_param,
                        initial_ledger:
                          m.card.trip_param.submitted_ledger || m.card.trip_param.initial_ledger,
                      }
                    : undefined,
                },
              }
            : m
        )
      );
    },
    [commitMessages]
  );

  // Fast Lane: Resolve Memory Conflict
  const resolveConflict = useCallback(
    (action: CardActionPayload, option: ConflictOption, slotKey: string, conflictId: string) => {
      if (seenActionsRef.current.has(action.action_id)) return;
      seenActionsRef.current.add(action.action_id);

      const newFence = stateRef.current.fencing_token + 1;
      const newVersion = stateRef.current.version + 1;
      const nextLedger: ConstraintsLedger = {
        ...stateRef.current.constraints_ledger,
        ...option.apply_patch,
      };

      // Update memory atom if user chose new preference or confirmed memory
      if (option.memory_action === 'keep_new') {
        setMemories((prev) =>
          prev.map((mem) =>
            mem.slot_key === slotKey
              ? {
                  ...mem,
                  content: `近期确认偏好：${option.label}`,
                  value: String(Object.values(option.apply_patch)[0] || mem.value),
                  updated_at: new Date().toISOString().slice(0, 10),
                }
              : mem
          )
        );
      }

      commitMessages((prev) =>
        prev.map((m) =>
          m.card?.card_id === action.card_id
            ? { ...m, card: { ...m.card, status: 'submitted' } }
            : m
        )
      );

      commitState((prev) => ({
        ...prev,
        version: newVersion,
        fencing_token: newFence,
        constraints_ledger: nextLedger,
        resolved_conflicts: [...prev.resolved_conflicts, conflictId],
      }));

      proceedAfterParams(nextLedger, newFence, newVersion, false);
    },
    [commitMessages, commitState, proceedAfterParams]
  );

  // Fast Lane: Lock & Select Flight/Hotel Option
  const selectPackageOption = useCallback(
    (action: CardActionPayload, option: OptionItem) => {
      if (seenActionsRef.current.has(action.action_id)) return;
      seenActionsRef.current.add(action.action_id);

      const newFence = stateRef.current.fencing_token + 1;
      const newVersion = stateRef.current.version + 1;

      commitMessages((prev) =>
        prev.map((m) =>
          m.card?.card_id === action.card_id && m.card.option_compare
            ? {
                ...m,
                card: {
                  ...m.card,
                  status: 'submitted',
                  option_compare: {
                    ...m.card.option_compare,
                    selected_option_id: option.id,
                  },
                },
              }
            : m
        )
      );

      commitState((prev) => ({
        ...prev,
        version: newVersion,
        fencing_token: newFence,
        selected_option: option,
      }));

      proceedAfterParams(stateRef.current.constraints_ledger, newFence, newVersion, true);
    },
    [commitMessages, commitState, proceedAfterParams]
  );

  // Fast Lane: Toggle Pin on Itinerary Node (flight anchors stay locked)
  const toggleNodePin = useCallback(
    (cardId: string, dayIndex: number, nodeId: string) => {
      const nextDays = stateRef.current.days.map((d) =>
        d.day_index === dayIndex
          ? {
              ...d,
              nodes: d.nodes.map((n) =>
                n.node_id === nodeId && n.category !== 'flight'
                  ? { ...n, is_pinned: !n.is_pinned, is_just_updated: false }
                  : n
              ),
            }
          : d
      );

      const nextState: ItineraryState = {
        ...stateRef.current,
        version: stateRef.current.version + 1,
        days: nextDays,
      };
      commitState(() => nextState);
      setMemories((prev) => consolidateMemoryFromState(nextState, prev));

      commitMessages((prev) =>
        prev.map((m) =>
          m.card?.card_id === cardId && m.card.itinerary
            ? {
                ...m,
                card: {
                  ...m.card,
                  itinerary: { ...m.card.itinerary, days: nextDays },
                },
              }
            : m
        )
      );
    },
    [commitMessages, commitState]
  );

  // Fast Lane + Dry-Run Gate: Swap single node in ItineraryCard
  const swapNode = useCallback(
    (cardId: string, dayIndex: number, nodeId: string) => {
      const beforeState = JSON.parse(JSON.stringify(stateRef.current)) as ItineraryState;
      const beforeMessages = JSON.parse(
        JSON.stringify(sanitizeMessagesForSnapshot(messagesRef.current))
      ) as ChatMessage[];

      const catalog = getCatalogForDestination(stateRef.current.constraints_ledger.destination);
      const workingDays = JSON.parse(JSON.stringify(stateRef.current.days)) as typeof stateRef.current.days;
      const day = workingDays.find((d) => d.day_index === dayIndex);
      if (!day) return;
      const nodeIdx = day.nodes.findIndex((n) => n.node_id === nodeId);
      if (nodeIdx < 0 || day.nodes[nodeIdx].is_pinned) return;

      const oldNode = day.nodes[nodeIdx];
      const candidate = findSwapCandidate(
        oldNode,
        day,
        workingDays,
        catalog,
        stateRef.current.constraints_ledger.dietary_restrictions,
        stateRef.current.constraints_ledger.travelers || 2
      );
      if (!candidate) return;

      day.nodes = day.nodes.map((n, i) =>
        i === nodeIdx ? candidate : { ...n, is_just_updated: false }
      );
      const draftState: ItineraryState = {
        ...stateRef.current,
        version: stateRef.current.version + 1,
        days: workingDays,
      };

      const evalResult = evaluateNodeEditDryRun({
        beforeState,
        draftState,
        catalog,
        cardId,
        targetDayIndex: dayIndex,
        targetNodeIdx: nodeIdx,
        anchorNodeId: nodeId,
        protectedNodeId: candidate.node_id,
        requestedTitle: candidate.title,
      });

      if (evalResult.kind === 'dry_run') {
        setPendingDryRun(evalResult.preview);
        return;
      }

      setPendingDryRun(null);
      const nextState: ItineraryState = { ...evalResult.nextState, status: 'READY' };
      const costs = computeTripCostBreakdown(nextState);
      const slotLabel = getDayTimePeriodLabel(candidate.start_time);

      pushUndoEntry(
        `已为你调整 Day ${dayIndex} ${slotLabel}安排`,
        nextState,
        beforeState,
        beforeMessages
      );

      commitState(() => nextState);
      commitMessages((prev) =>
        prev.map((m) =>
          m.card?.card_id === cardId && m.card.itinerary
            ? {
                ...m,
                card: {
                  ...m.card,
                  itinerary: {
                    ...m.card.itinerary,
                    days: nextState.days,
                    package_cost: costs.committedPackageCost,
                    total_cost: costs.totalCost,
                    verifier_report: evalResult.report,
                  },
                },
              }
            : m
        )
      );
    },
    [commitMessages, commitState, pushUndoEntry]
  );

  // Read-only candidate preview for inline 3-option selection strip
  const getSwapCandidates = useCallback(
    (dayIndex: number, nodeId: string): SwapCandidateOption[] => {
      const day = stateRef.current.days.find((d) => d.day_index === dayIndex);
      if (!day) return [];
      const node = day.nodes.find((n) => n.node_id === nodeId);
      if (!node || node.is_pinned) return [];
      const catalog = getCatalogForDestination(stateRef.current.constraints_ledger.destination);
      return getSwapCandidatesForNode(node, day, stateRef.current, catalog);
    },
    []
  );

  // Fast Lane + Dry-Run Gate: Apply user-chosen candidate from inline 3-option strip
  const applySwapCandidate = useCallback(
    (cardId: string, dayIndex: number, nodeId: string, candidate: SwapCandidateOption) => {
      const beforeState = JSON.parse(JSON.stringify(stateRef.current)) as ItineraryState;
      const beforeMessages = JSON.parse(
        JSON.stringify(sanitizeMessagesForSnapshot(messagesRef.current))
      ) as ChatMessage[];

      const catalog = getCatalogForDestination(stateRef.current.constraints_ledger.destination);
      const workingDays = JSON.parse(JSON.stringify(stateRef.current.days)) as typeof stateRef.current.days;
      const dayIdx = workingDays.findIndex((d) => d.day_index === dayIndex);
      if (dayIdx < 0) return;
      const nodeIdx = workingDays[dayIdx].nodes.findIndex((n) => n.node_id === nodeId);
      if (nodeIdx < 0) return;

      workingDays[dayIdx] = applyCandidateSwapToDay(workingDays[dayIdx], nodeId, candidate);

      const draftState: ItineraryState = {
        ...stateRef.current,
        version: stateRef.current.version + 1,
        days: workingDays,
      };

      const evalResult = evaluateNodeEditDryRun({
        beforeState,
        draftState,
        catalog,
        cardId,
        targetDayIndex: dayIndex,
        targetNodeIdx: nodeIdx,
        anchorNodeId: nodeId,
        protectedNodeId: candidate.node.node_id,
        requestedTitle: candidate.node.title,
      });

      if (evalResult.kind === 'dry_run') {
        setPendingDryRun(evalResult.preview);
        return;
      }

      setPendingDryRun(null);
      const nextState: ItineraryState = { ...evalResult.nextState, status: 'READY' };
      const costs = computeTripCostBreakdown(nextState);
      const slotLabel = getDayTimePeriodLabel(candidate.node.start_time);

      pushUndoEntry(
        `已为你调整 Day ${dayIndex} ${slotLabel}安排`,
        nextState,
        beforeState,
        beforeMessages
      );

      commitState(() => nextState);
      commitMessages((prev) =>
        prev.map((m) =>
          m.card?.card_id === cardId && m.card.itinerary
            ? {
                ...m,
                card: {
                  ...m.card,
                  itinerary: {
                    ...m.card.itinerary,
                    days: nextState.days,
                    package_cost: costs.committedPackageCost,
                    total_cost: costs.totalCost,
                    verifier_report: evalResult.report,
                  },
                },
              }
            : m
        )
      );
    },
    [commitMessages, commitState, pushUndoEntry]
  );

  // Confirm inline Dry-Run Preview
  const confirmDryRunPreview = useCallback(() => {
    const preview = pendingDryRun;
    if (!preview) return;

    const beforeState = JSON.parse(JSON.stringify(stateRef.current)) as ItineraryState;
    const beforeMessages = JSON.parse(
      JSON.stringify(sanitizeMessagesForSnapshot(messagesRef.current))
    ) as ChatMessage[];

    setPendingDryRun(null);

    if (preview.blocked_data) {
      const blockedState: ItineraryState = {
        ...preview.proposed_state,
        version: stateRef.current.version + 1,
        status: 'BLOCKED',
      };
      pushUndoEntry(
        `尝试将行程调整为「${preview.requested_title}」`,
        blockedState,
        beforeState,
        beforeMessages
      );
      commitState(() => blockedState);
      commitMessages((prev) => [
        ...prev,
        {
          id: uid('msg'),
          role: 'assistant',
          text: `已尝试为您替换为「${preview.requested_title}」，但触发了预算或日程冲突，请确认以下调整方式：`,
          created_at: Date.now(),
          card: {
            card_id: uid('card'),
            card_type: 'blocked_resolve',
            card_version: nextCardVersion(),
            base_version: blockedState.version,
            status: 'active',
            blocked_resolve: preview.blocked_data,
          },
        },
      ]);
      return;
    }

    const committedState: ItineraryState = {
      ...preview.proposed_state,
      version: stateRef.current.version + 1,
      status: 'READY',
    };
    const costs = computeTripCostBreakdown(committedState);

    pushUndoEntry(
      preview.commit_summary,
      committedState,
      beforeState,
      beforeMessages
    );

    commitState(() => committedState);
    commitMessages((prev) =>
      prev.map((m) =>
        m.card?.card_id === preview.card_id && m.card.itinerary
          ? {
              ...m,
              card: {
                ...m.card,
                itinerary: {
                  ...m.card.itinerary,
                  days: committedState.days,
                  package_cost: costs.committedPackageCost,
                  total_cost: costs.totalCost,
                  verifier_report: preview.proposed_report,
                },
              },
            }
          : m
      )
    );
  }, [commitMessages, commitState, pendingDryRun, pushUndoEntry]);

  const cancelDryRunPreview = useCallback(() => {
    setPendingDryRun(null);
  }, []);

  // Fast Lane: Remove unpinned node
  const removeNode = useCallback(
    (cardId: string, dayIndex: number, nodeId: string) => {
      const targetDay = stateRef.current.days.find((d) => d.day_index === dayIndex);
      const targetNode = targetDay?.nodes.find((n) => n.node_id === nodeId);
      if (!targetNode || targetNode.is_pinned) return;

      const beforeState = JSON.parse(JSON.stringify(stateRef.current)) as ItineraryState;
      const beforeMessages = JSON.parse(
        JSON.stringify(sanitizeMessagesForSnapshot(messagesRef.current))
      ) as ChatMessage[];

      setPendingDryRun(null);

      const nextDays = stateRef.current.days.map((d) =>
        d.day_index === dayIndex
          ? {
              ...d,
              nodes: d.nodes
                .filter((n) => n.node_id !== nodeId || n.is_pinned)
                .map((n) => ({ ...n, is_just_updated: false })),
            }
          : {
              ...d,
              nodes: d.nodes.map((n) => ({ ...n, is_just_updated: false })),
            }
      );
      const nextState: ItineraryState = {
        ...stateRef.current,
        version: stateRef.current.version + 1,
        days: nextDays,
      };
      const report = verifyItinerary(nextState);
      const costs = computeTripCostBreakdown(nextState);
      const finalState: ItineraryState = { ...nextState, last_verifier_result: report };

      pushUndoEntry(
        `已移除 Day ${dayIndex} 的「${targetNode.title}」`,
        finalState,
        beforeState,
        beforeMessages
      );

      commitState(() => finalState);
      commitMessages((prev) =>
        prev.map((m) =>
          m.card?.card_id === cardId && m.card.itinerary
            ? {
                ...m,
                card: {
                  ...m.card,
                  itinerary: {
                    ...m.card.itinerary,
                    days: nextDays,
                    package_cost: costs.committedPackageCost,
                    total_cost: costs.totalCost,
                    verifier_report: report,
                  },
                },
              }
            : m
        )
      );
    },
    [commitMessages, commitState, pushUndoEntry]
  );

  // Fast Lane: Reorder unlocked node within the same day (skipping pinned nodes)
  const reorderNode = useCallback(
    (cardId: string, dayIndex: number, nodeId: string, direction: 'up' | 'down') => {
      const targetDay = stateRef.current.days.find((d) => d.day_index === dayIndex);
      const movedNode = targetDay?.nodes.find((n) => n.node_id === nodeId);
      if (!targetDay || !movedNode) return;
      const reorderedDay = reorderDayNodes(targetDay, nodeId, direction);
      if (!reorderedDay) return;

      const beforeState = JSON.parse(JSON.stringify(stateRef.current)) as ItineraryState;
      const beforeMessages = JSON.parse(
        JSON.stringify(sanitizeMessagesForSnapshot(messagesRef.current))
      ) as ChatMessage[];

      setPendingDryRun(null);

      const nextDays = stateRef.current.days.map((d) =>
        d.day_index === dayIndex ? reorderedDay : d
      );
      const nextState: ItineraryState = {
        ...stateRef.current,
        version: stateRef.current.version + 1,
        days: nextDays,
      };
      const report = verifyItinerary(nextState);
      const costs = computeTripCostBreakdown(nextState);
      const finalState: ItineraryState = { ...nextState, last_verifier_result: report };

      pushUndoEntry(
        `已调整 Day ${dayIndex}「${movedNode.title}」的游览顺序`,
        finalState,
        beforeState,
        beforeMessages
      );

      commitState(() => finalState);
      commitMessages((prev) =>
        prev.map((m) =>
          m.card?.card_id === cardId && m.card.itinerary
            ? {
                ...m,
                card: {
                  ...m.card,
                  itinerary: {
                    ...m.card.itinerary,
                    days: nextDays,
                    package_cost: costs.committedPackageCost,
                    total_cost: costs.totalCost,
                    verifier_report: report,
                  },
                },
              }
            : m
        )
      );
    },
    [commitMessages, commitState, pushUndoEntry]
  );

  // Fast Lane: Resolve BLOCKED state via one-click compromise
  const resolveBlocked = useCallback(
    (action: CardActionPayload, resolution: BlockedResolutionAction) => {
      if (seenActionsRef.current.has(action.action_id)) return;
      seenActionsRef.current.add(action.action_id);

      const beforeState = JSON.parse(JSON.stringify(stateRef.current)) as ItineraryState;
      const beforeMessages = JSON.parse(
        JSON.stringify(sanitizeMessagesForSnapshot(messagesRef.current))
      ) as ChatMessage[];

      setPendingDryRun(null);

      const newFence = stateRef.current.fencing_token + 1;
      const newVersion = stateRef.current.version + 1;
      const catalog = getCatalogForDestination(stateRef.current.constraints_ledger.destination);

      let nextLedger = { ...stateRef.current.constraints_ledger };
      let nextOption = stateRef.current.selected_option;
      let nextDays = JSON.parse(JSON.stringify(stateRef.current.days)) as typeof stateRef.current.days;

      if (resolution.patch_type === 'increase_budget' && typeof resolution.patch_value === 'number') {
        nextLedger.total_budget = resolution.patch_value;
      } else if (resolution.patch_type === 'downgrade_package') {
        const activeMode = stateRef.current.selected_option?.mode || 'bundle';
        const modeOptions = getOptionsForMode(
          catalog,
          activeMode,
          nextLedger.prebooked,
          nextLedger
        );
        const eco = modeOptions.find((p) => p.id === resolution.patch_value) || modeOptions[0];
        nextOption = eco;
      } else if (resolution.patch_type === 'shift_closed_day') {
        const curStart = nextLedger.date_range?.[0] || '2026-10-05';
        const d = new Date(`${curStart}T00:00:00`);
        d.setDate(d.getDate() + 1);
        const daysLen = Math.max(2, nextDays.length);
        const e = new Date(d);
        e.setDate(d.getDate() + daysLen - 1);
        nextLedger.date_range = [d.toISOString().slice(0, 10), e.toISOString().slice(0, 10)];
        nextDays = buildInitialDays(nextLedger, catalog, nextOption);
      } else if (resolution.patch_type === 'relax_dietary') {
        nextLedger.dietary_restrictions = [];
      } else if (resolution.patch_type === 'unpin_conflict') {
        nextDays = nextDays.map((d) => ({
          ...d,
          nodes: d.nodes.map((n) =>
            n.category !== 'flight' && (!resolution.patch_value || n.node_id === resolution.patch_value)
              ? { ...n, is_pinned: false }
              : n
          ),
        }));
      }

      commitMessages((prev) =>
        prev.map((m) =>
          m.card?.card_id === action.card_id
            ? { ...m, card: { ...m.card, status: 'submitted' } }
            : m
        )
      );

      const draftState: ItineraryState = {
        ...stateRef.current,
        version: newVersion,
        fencing_token: newFence,
        constraints_ledger: nextLedger,
        selected_option: nextOption,
        days: nextDays,
      };

      const { repairedState, report } = repairOrBlockItinerary(draftState, catalog);
      const costs = computeTripCostBreakdown(repairedState);
      const readyState: ItineraryState = { ...repairedState, status: 'READY' };

      const resolvedSummary =
        resolution.patch_type === 'increase_budget'
          ? `已将总预算调高至 ¥${(nextLedger.total_budget || 8000).toLocaleString()}`
          : resolution.patch_type === 'downgrade_package'
            ? `已改选更实惠的「${nextOption?.title || '经济型方案'}」`
            : resolution.patch_type === 'shift_closed_day'
              ? '已为你顺延出发日期以避开闭馆日'
              : resolution.patch_type === 'relax_dietary'
                ? '已为你保留所选餐厅并放宽忌口限制'
                : '已为你换成当天正常开放的景点';

      pushUndoEntry(
        resolvedSummary,
        readyState,
        beforeState,
        beforeMessages
      );

      commitState(() => readyState);

      setMemories((prev) => consolidateMemoryFromState(repairedState, prev));

      commitMessages((prev) => [
        ...prev.map((m) =>
          m.card?.card_type === 'itinerary' && m.card.status === 'active'
            ? { ...m, card: { ...m.card, status: 'superseded' as const } }
            : m
        ),
        {
          id: uid('msg'),
          role: 'assistant',
          text: `已应用妥协方案「${resolution.label}」，并重新通过全部 20 项行程约束校验：`,
          created_at: Date.now(),
          card: {
            card_id: uid('card'),
            card_type: 'itinerary',
            card_version: nextCardVersion(),
            base_version: newVersion,
            status: 'active',
            itinerary: {
              destination: catalog.city,
              cover_image: catalog.cover_image,
              days: repairedState.days,
              total_budget: nextLedger.total_budget || 8000,
              package_cost: costs.committedPackageCost,
              total_cost: costs.totalCost,
              verifier_report: report,
              selected_option: repairedState.selected_option,
              prebooked_summary: buildPrebookedSummary(nextLedger),
            },
          },
        },
      ]);
    },
    [commitMessages, commitState, pushUndoEntry]
  );

  // Multi-step Editorial Undo
  const undoLastEdit = useCallback(() => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;

    const top = stack[stack.length - 1];
    clearTimers();
    setIsStreaming(false);
    setPendingDryRun(null);

    const restoredState: ItineraryState = {
      ...JSON.parse(JSON.stringify(top.state_snapshot)),
      version: stateRef.current.version + 1,
      fencing_token: stateRef.current.fencing_token + 1,
    };
    const restoredMessages = JSON.parse(
      JSON.stringify(top.messages_snapshot)
    ) as ChatMessage[];

    commitUndoStack((prev) => prev.slice(0, -1));
    commitState(() => restoredState);
    commitMessages(() => restoredMessages);
  }, [clearTimers, commitMessages, commitState, commitUndoStack]);

  const createNewDraft = useCallback(() => {
    clearTimers();
    setIsStreaming(false);
    setPendingDryRun(null);

    // If active draft is already completely empty, just reset fencing token in place
    if (isDraftEmpty(stateRef.current, messagesRef.current)) {
      const fresh = makeInitialState();
      skipTimestampBumpRef.current = true;
      setDrafts((prev) =>
        prev.map((d) =>
          d.id === activeDraftIdRef.current
            ? { ...d, id: fresh.session_id, state: fresh, messages: [], undo_stack: [] }
            : d
        )
      );
      activeDraftIdRef.current = fresh.session_id;
      setActiveDraftId(fresh.session_id);
      commitUndoStack(() => []);
      commitState(() => fresh);
      commitMessages(() => []);
      return;
    }

    // Fence & snapshot current draft cleanly before creating a new one
    const currentSnapshotMsgs = sanitizeMessagesForSnapshot(messagesRef.current);
    const currentId = activeDraftIdRef.current;
    const currentUndo = undoStackRef.current;
    const fencedCurrentState: ItineraryState = {
      ...stateRef.current,
      fencing_token: stateRef.current.fencing_token + 1,
    };

    const freshState = makeInitialState();
    const newDraft: TripDraft = {
      id: freshState.session_id,
      updated_at: Date.now(),
      state: freshState,
      messages: [],
      undo_stack: [],
    };

    skipTimestampBumpRef.current = true;
    setDrafts((prev) => {
      const updated = prev
        .filter((d) => d.id === currentId || !isDraftEmpty(d.state, d.messages))
        .map((d) =>
          d.id === currentId
            ? {
                ...d,
                state: fencedCurrentState,
                messages: currentSnapshotMsgs,
                undo_stack: currentUndo,
              }
            : d
        );
      return [newDraft, ...updated];
    });
    activeDraftIdRef.current = newDraft.id;
    setActiveDraftId(newDraft.id);
    commitUndoStack(() => []);
    commitState(() => freshState);
    commitMessages(() => []);
  }, [clearTimers, commitMessages, commitState, commitUndoStack]);

  const switchDraft = useCallback(
    (targetDraftId: string) => {
      if (targetDraftId === activeDraftIdRef.current) return;
      const target = draftsRef.current.find((d) => d.id === targetDraftId);
      if (!target) return;

      clearTimers();
      setIsStreaming(false);
      setPendingDryRun(null);

      const currentId = activeDraftIdRef.current;
      const currentWasEmpty = isDraftEmpty(stateRef.current, messagesRef.current);
      const currentSnapshotMsgs = sanitizeMessagesForSnapshot(messagesRef.current);
      const currentUndo = undoStackRef.current;
      const fencedCurrentState: ItineraryState = {
        ...stateRef.current,
        fencing_token: stateRef.current.fencing_token + 1,
      };
      const targetState: ItineraryState = {
        ...target.state,
        fencing_token: (target.state.fencing_token || 1) + 1,
      };
      const targetMessages = sanitizeMessagesForSnapshot(target.messages);
      const targetUndo = target.undo_stack || [];

      skipTimestampBumpRef.current = true;
      setDrafts((prev) =>
        prev
          .filter((d) => !(currentWasEmpty && d.id === currentId))
          .map((d) =>
            d.id === currentId
              ? {
                  ...d,
                  state: fencedCurrentState,
                  messages: currentSnapshotMsgs,
                  undo_stack: currentUndo,
                }
              : d.id === targetDraftId
                ? {
                    ...d,
                    state: targetState,
                    messages: targetMessages,
                    undo_stack: targetUndo,
                  }
                : d
          )
      );

      activeDraftIdRef.current = targetDraftId;
      setActiveDraftId(targetDraftId);
      commitUndoStack(() => targetUndo);
      commitState(() => targetState);
      commitMessages(() => targetMessages);
    },
    [clearTimers, commitMessages, commitState, commitUndoStack]
  );

  const deleteDraft = useCallback(
    (targetDraftId: string) => {
      const remaining = draftsRef.current.filter((d) => d.id !== targetDraftId);

      if (targetDraftId !== activeDraftIdRef.current) {
        setDrafts(remaining);
        return;
      }

      clearTimers();
      setIsStreaming(false);
      setPendingDryRun(null);
      skipTimestampBumpRef.current = true;

      if (remaining.length > 0) {
        const sorted = [...remaining].sort((a, b) => b.updated_at - a.updated_at);
        const nextDraft = sorted[0];
        const nextState: ItineraryState = {
          ...nextDraft.state,
          fencing_token: (nextDraft.state.fencing_token || 1) + 1,
        };
        const nextMsgs = sanitizeMessagesForSnapshot(nextDraft.messages);
        const nextUndo = nextDraft.undo_stack || [];
        setDrafts(
          remaining.map((d) =>
            d.id === nextDraft.id
              ? { ...d, state: nextState, messages: nextMsgs, undo_stack: nextUndo }
              : d
          )
        );
        activeDraftIdRef.current = nextDraft.id;
        setActiveDraftId(nextDraft.id);
        commitUndoStack(() => nextUndo);
        commitState(() => nextState);
        commitMessages(() => nextMsgs);
      } else {
        const fresh = makeInitialState();
        const freshDraft: TripDraft = {
          id: fresh.session_id,
          updated_at: Date.now(),
          state: fresh,
          messages: [],
          undo_stack: [],
        };
        setDrafts([freshDraft]);
        activeDraftIdRef.current = freshDraft.id;
        setActiveDraftId(freshDraft.id);
        commitUndoStack(() => []);
        commitState(() => fresh);
        commitMessages(() => []);
      }
    },
    [clearTimers, commitMessages, commitState, commitUndoStack]
  );

  const draftSummaries = useMemo<TripDraftSummary[]>(() => {
    return drafts
      .filter((d) => d.id === activeDraftId || !isDraftEmpty(d.state, d.messages))
      .map((d) => {
        if (d.id === activeDraftId) {
          return deriveDraftSummary(d.id, d.updated_at, state, messages);
        }
        return deriveDraftSummary(d.id, d.updated_at, d.state, d.messages);
      })
      .sort((a, b) => b.updated_at - a.updated_at);
  }, [activeDraftId, drafts, messages, state]);

  const resetSession = createNewDraft;

  const resetMemories = useCallback(() => {
    setMemories(DEFAULT_MEMORIES);
  }, []);

  const latestUndoEntry = undoStack.length > 0 ? undoStack[undoStack.length - 1] : null;

  return {
    state,
    messages,
    memories,
    isStreaming,
    draftSummaries,
    activeDraftId,
    undoCount: undoStack.length,
    latestUndoEntry,
    pendingDryRun,
    sendMessage,
    submitTripParams,
    reopenParamCard,
    resolveConflict,
    selectPackageOption,
    toggleNodePin,
    swapNode,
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
    resetSession,
    resetMemories,
  };
}
