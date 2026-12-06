import {
  getCatalogForDestination,
  getOptionsForMode,
} from '../../src/data/travelCatalog';
import {
  applyCandidateSwapToDay,
  buildInitialDays,
  findSwapCandidate,
  getSwapCandidatesForNode,
  reorderDayNodes,
} from '../../src/engine/itineraryBuilder';
import {
  computeDateRange,
  consolidateMemoryFromState,
  getMissingFields,
  parseUserTravelInput,
  recallAndDetectConflicts,
  type ParsedIntentResult,
} from '../../src/engine/nluAndMemory';
import {
  computeTripCostBreakdown,
  repairOrBlockItinerary,
  verifyItinerary,
} from '../../src/engine/verifier';
import { evaluateNodeEditDryRun } from '../../src/engine/dryRunEngine';
import type {
  BlockedResolutionAction,
  ChatMessage,
  ConflictOption,
  ConstraintsLedger,
  DayPlan,
  EmbeddedCard,
  ItineraryNode,
  ItineraryState,
  MemoryAtom,
  OptionCompareMode,
  OptionItem,
  PendingDryRunPreview,
  SwapCandidateOption,
  TripDraft,
  UndoEntry,
  VerifierReport,
} from '../../src/types/routify';
import { AppError } from '../errors';
import {
  appendAssistantMessage,
  appendUserMessage,
  buildItineraryCardData,
  findCardMessage,
  findLatestActiveItineraryCardId,
  hasActiveWaitingCard,
  invalidateWaitingCards,
  makeCard,
  markCardSubmitted,
  supersedeActiveItineraries,
  syncActiveItineraryCard,
} from './cards';
import {
  deepClone,
  getDayTimePeriodLabel,
  newId,
  todayIso,
} from './helpers';

const MAX_UNDO_STEPS = 15;

export interface PendingPreviewState {
  preview: PendingDryRunPreview;
  baseVersion: number;
}

export interface SessionContext {
  draft: TripDraft;
  memories: MemoryAtom[];
  pending: PendingPreviewState | null;
  cardCounter: number;
  stages: string[];
}

export interface UndoContext {
  summaryText: string;
  beforeState: ItineraryState;
  beforeMessages: ChatMessage[];
}

export function createSessionContext(
  draft: TripDraft,
  memories: MemoryAtom[],
  pending: PendingPreviewState | null,
  cardCounter: number
): SessionContext {
  return { draft, memories, pending, cardCounter, stages: [] };
}

function sanitizeMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.filter((message) => !message.is_streaming);
}

export class SessionEngine {
  constructor(private readonly ctx: SessionContext) {}

  get state(): ItineraryState {
    return this.ctx.draft.state;
  }

  private set state(next: ItineraryState) {
    this.ctx.draft.state = next;
  }

  get messages(): ChatMessage[] {
    return this.ctx.draft.messages;
  }

  private set messages(next: ChatMessage[]) {
    this.ctx.draft.messages = next;
  }

  get undoStack(): UndoEntry[] {
    return this.ctx.draft.undo_stack || [];
  }

  private set undoStack(next: UndoEntry[]) {
    this.ctx.draft.undo_stack = next;
  }

  private markUpdated(): void {
    this.ctx.draft.updated_at = Date.now();
  }

  private nextCardVersion(): number {
    const version = Math.max(1, this.ctx.cardCounter);
    this.ctx.cardCounter = version + 1;
    return version;
  }

  private resolveNodeCardId(cardId?: string): string {
    const target = cardId || findLatestActiveItineraryCardId(this.messages);
    if (!target) {
      throw new AppError(409, 'NO_ACTIVE_ITINERARY', '当前没有可编辑的行程卡');
    }
    if (cardId) {
      const card = findCardMessage(this.messages, cardId)?.card;
      if (!card || card.card_type !== 'itinerary' || card.status !== 'active') {
        throw new AppError(409, 'CARD_NOT_ACTIVE', '目标行程卡已失效，请刷新后重试');
      }
    }
    return target;
  }

  private setPending(preview: PendingDryRunPreview, baseVersion: number): void {
    this.ctx.pending = { preview, baseVersion };
  }

  private clearPending(): void {
    this.ctx.pending = null;
  }

  private pushUndoEntry(
    summaryText: string,
    nextState: ItineraryState,
    beforeState: ItineraryState,
    beforeMessages: ChatMessage[]
  ): void {
    const costs = computeTripCostBreakdown(nextState);
    const totalBudget = nextState.constraints_ledger.total_budget || 8000;
    const entry: UndoEntry = {
      id: newId('undo'),
      summary_text: summaryText,
      remaining_budget: totalBudget - costs.totalCost,
      total_budget: totalBudget,
      state_snapshot: deepClone(beforeState),
      messages_snapshot: deepClone(sanitizeMessages(beforeMessages)),
      created_at: Date.now(),
    };
    this.undoStack = [...this.undoStack.slice(-(MAX_UNDO_STEPS - 1)), entry];
  }

  // ---------------------------------------------------------------------------
  // Chat / natural language
  // ---------------------------------------------------------------------------

  handleUserMessage(text: string): void {
    const stateBefore = this.state;
    const version = stateBefore.version + 1;
    const fencing = stateBefore.fencing_token + 1;
    this.ctx.stages = [];
    this.clearPending();

    const wasInterrupting = hasActiveWaitingCard(this.messages);
    if (wasInterrupting) {
      this.messages = invalidateWaitingCards(this.messages, '已被新输入替代');
    }
    this.messages = appendUserMessage(this.messages, text);

    const beforeState = deepClone(stateBefore);
    const beforeMessages = deepClone(sanitizeMessages(this.messages));

    const parsed = parseUserTravelInput(text, stateBefore.constraints_ledger);

    if (
      stateBefore.status === 'READY' &&
      stateBefore.days.length > 0 &&
      (parsed.intent === 'swap_node' ||
        parsed.intent === 'change_budget' ||
        parsed.intent === 'extend_days')
    ) {
      const nextLedger: ConstraintsLedger = {
        ...stateBefore.constraints_ledger,
        ...parsed.patch,
      };

      if (parsed.intent === 'extend_days' && nextLedger.date_range) {
        const currentCount = stateBefore.days.length;
        nextLedger.date_range = computeDateRange(Math.min(7, currentCount + 1));
        this.state = {
          ...stateBefore,
          version,
          fencing_token: fencing,
          constraints_ledger: nextLedger,
        };
        this.messages = supersedeActiveItineraries(this.messages);
        this.proceedAfterParams(nextLedger, version, fencing, true, {
          summaryText: `已为你将行程扩展至 ${Math.min(7, currentCount + 1)} 天`,
          beforeState,
          beforeMessages,
        });
        this.markUpdated();
        return;
      }

      if (parsed.intent === 'change_budget') {
        this.state = {
          ...stateBefore,
          version,
          fencing_token: fencing,
          constraints_ledger: nextLedger,
        };
        this.messages = supersedeActiveItineraries(this.messages);
        this.proceedAfterParams(nextLedger, version, fencing, true, {
          summaryText: `已为你调整总预算至 ¥${(nextLedger.total_budget || 8000).toLocaleString()}`,
          beforeState,
          beforeMessages,
        });
        this.markUpdated();
        return;
      }

      if (
        parsed.intent === 'swap_node' &&
        this.tryNaturalLanguageSwap(parsed, nextLedger, version, fencing, beforeState, beforeMessages)
      ) {
        return;
      }
    }

    const isDestinationSwitch = Boolean(
      parsed.patch.destination &&
        stateBefore.constraints_ledger.destination &&
        parsed.patch.destination !== stateBefore.constraints_ledger.destination
    );

    const mergedLedger: ConstraintsLedger = isDestinationSwitch
      ? {
          origin: parsed.patch.origin || stateBefore.constraints_ledger.origin,
          destination: parsed.patch.destination,
          date_range: parsed.patch.date_range,
          travelers: parsed.patch.travelers || stateBefore.constraints_ledger.travelers,
          total_budget: parsed.patch.total_budget,
          dietary_restrictions:
            parsed.patch.dietary_restrictions ||
            stateBefore.constraints_ledger.dietary_restrictions,
          custom_hard_rules: parsed.patch.custom_hard_rules || [],
          hotel_tier: parsed.patch.hotel_tier,
          pace: parsed.patch.pace,
        }
      : {
          ...stateBefore.constraints_ledger,
          ...parsed.patch,
        };

    this.validateLedgerBounds(mergedLedger);

    if (isDestinationSwitch) {
      this.messages = supersedeActiveItineraries(this.messages);
    }

    const nextScopeHash = `${mergedLedger.destination || ''}-${mergedLedger.travelers || ''}`;

    this.state = {
      ...stateBefore,
      version,
      fencing_token: fencing,
      scope_hash: nextScopeHash,
      selected_option: isDestinationSwitch ? undefined : stateBefore.selected_option,
      constraints_ledger: mergedLedger,
    };

    const missing = getMissingFields(mergedLedger);
    if (missing.length > 0) {
      const cardVersion = this.nextCardVersion();
      this.state = { ...this.state, status: 'COLLECTING' };
      const card = makeCard('trip_param', cardVersion, version);
      card.trip_param = {
        initial_ledger: {
          ...mergedLedger,
          origin: mergedLedger.origin || '上海',
          destination: mergedLedger.destination || '北京',
          date_range: mergedLedger.date_range || computeDateRange(4),
          travelers: mergedLedger.travelers || 2,
          total_budget: mergedLedger.total_budget || 8000,
        },
        missing_fields: missing,
      };
      this.messages = appendAssistantMessage(
        this.messages,
        mergedLedger.destination
          ? `收到！我已记录您想去${mergedLedger.destination}的想法。为了确保行程时间与预算精准可行，请帮我补全以下关键出行信息：`
          : '好的，请帮我确认出发地、目的地、出行日期与预算范围，我将即刻为您规划并核验路线：',
        card
      );
      this.markUpdated();
      return;
    }

    this.proceedAfterParams(mergedLedger, version, fencing, false);
    this.markUpdated();
  }

  private tryNaturalLanguageSwap(
    parsed: ParsedIntentResult,
    nextLedger: ConstraintsLedger,
    version: number,
    fencing: number,
    beforeState: ItineraryState,
    beforeMessages: ChatMessage[]
  ): boolean {
    const targetDayIndex = parsed.requested_day || 1;
    const category = parsed.swap_category || 'dining';
    const catalog = getCatalogForDestination(nextLedger.destination);
    const workingDays = deepClone(this.state.days);
    const day =
      workingDays.find((candidate) => candidate.day_index === targetDayIndex) ||
      workingDays[0];
    if (!day) return false;

    const nodeIndex = day.nodes.findIndex(
      (node) => node.category === category && !node.is_pinned
    );
    if (nodeIndex < 0) return false;

    const oldNode = day.nodes[nodeIndex];
    const travelers = nextLedger.travelers || 2;

    let replacement: ItineraryNode | null;
    if (parsed.wants_hotpot_or_spicy) {
      const spicy = catalog.dining.find((spot) => spot.dietary_tags?.includes('spicy'));
      replacement = spicy
        ? {
            ...oldNode,
            node_id: newId('node'),
            title: spicy.title,
            dietary_tags: ['spicy'],
            cost: spicy.base_cost_per_person * travelers,
            description: spicy.description,
            is_pinned: true,
            is_just_updated: true,
          }
        : findSwapCandidate(
            oldNode,
            day,
            workingDays,
            catalog,
            nextLedger.dietary_restrictions || [],
            travelers
          );
    } else {
      replacement = findSwapCandidate(
        oldNode,
        day,
        workingDays,
        catalog,
        nextLedger.dietary_restrictions || [],
        travelers
      );
    }

    if (!replacement) return false;

    day.nodes = day.nodes.map((node, index) =>
      index === nodeIndex ? replacement! : { ...node, is_just_updated: false }
    );

    const draftState: ItineraryState = {
      ...this.state,
      version,
      fencing_token: fencing,
      constraints_ledger: nextLedger,
      days: workingDays,
    };

    const activeItineraryCardId = findLatestActiveItineraryCardId(this.messages);
    const evalResult = evaluateNodeEditDryRun({
      beforeState,
      draftState,
      catalog,
      cardId: activeItineraryCardId || '',
      targetDayIndex: day.day_index,
      targetNodeIdx: nodeIndex,
      anchorNodeId: oldNode.node_id,
      protectedNodeId: replacement.node_id,
      requestedTitle: replacement.title,
    });

    if (evalResult.kind === 'dry_run' && activeItineraryCardId) {
      this.setPending(evalResult.preview, beforeState.version);
      this.messages = appendAssistantMessage(
        this.messages,
        '已为您试算这项调整对预算与整趟行程的影响，请在行程卡内确认是否接受：'
      );
      this.markUpdated();
      return true;
    }

    const finalState: ItineraryState =
      evalResult.kind === 'direct'
        ? { ...evalResult.nextState, version, fencing_token: fencing, status: 'READY' }
        : {
            ...evalResult.preview.proposed_state,
            version,
            fencing_token: fencing,
            status: 'READY',
          };
    const finalReport =
      evalResult.kind === 'direct'
        ? evalResult.report
        : evalResult.preview.proposed_report;

    this.pushUndoEntry(
      `已为你调整 Day ${day.day_index} ${getDayTimePeriodLabel(replacement.start_time)}安排`,
      finalState,
      beforeState,
      beforeMessages
    );

    this.state = finalState;
    this.messages = supersedeActiveItineraries(this.messages);
    const card = makeCard('itinerary', this.nextCardVersion(), version);
    card.itinerary = buildItineraryCardData(
      finalState,
      catalog,
      finalReport,
      finalState.selected_option
    );
    this.messages = appendAssistantMessage(
      this.messages,
      `已将 Day ${day.day_index} 的「${oldNode.title}」替换为「${replacement.title}」，并重新通过全部 20 项行程校验：`,
      card
    );
    this.markUpdated();
    return true;
  }

  private validateLedgerBounds(ledger: ConstraintsLedger): void {
    if (typeof ledger.total_budget === 'number') {
      if (
        !Number.isFinite(ledger.total_budget) ||
        ledger.total_budget < 500 ||
        ledger.total_budget > 1_000_000
      ) {
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          '总预算需在 ¥500 至 ¥1,000,000 之间',
          { total_budget: ledger.total_budget }
        );
      }
    }
    if (typeof ledger.travelers === 'number') {
      if (
        !Number.isInteger(ledger.travelers) ||
        ledger.travelers < 1 ||
        ledger.travelers > 10
      ) {
        throw new AppError(422, 'VALIDATION_ERROR', '同行人数需在 1–10 人之间', {
          travelers: ledger.travelers,
        });
      }
    }
  }

  private proceedAfterParams(
    ledger: ConstraintsLedger,
    version: number,
    fencing: number,
    skipCompare: boolean,
    undoContext?: UndoContext
  ): void {
    this.state = {
      ...this.state,
      constraints_ledger: ledger,
      version,
      fencing_token: fencing,
    };

    const conflict = recallAndDetectConflicts(
      ledger,
      this.ctx.memories,
      this.state.resolved_conflicts
    );

    if (conflict) {
      const cardVersion = this.nextCardVersion();
      this.state = { ...this.state, status: 'COLLECTING' };
      const card = makeCard('conflict_confirm', cardVersion, version);
      card.conflict_confirm = conflict;
      this.messages = appendAssistantMessage(this.messages, conflict.summary, card);
      this.ctx.stages = ['核对旅行偏好与饮食忌口', '检视过往出行习惯'];
      return;
    }

    const catalog = getCatalogForDestination(ledger.destination);
    const hasPrebookedFlight = Boolean(ledger.prebooked?.flight?.enabled);
    const hasPrebookedHotel = Boolean(
      ledger.prebooked?.hotel?.enabled && ledger.prebooked.hotel.district.trim()
    );
    const bothPrebooked = hasPrebookedFlight && hasPrebookedHotel;

    if (!skipCompare && !this.state.selected_option && !bothPrebooked) {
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
      const isDayTrip = options.every((option) => !option.hotel_summary) && mode === 'bundle';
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

      const cardVersion = this.nextCardVersion();
      this.state = { ...this.state, status: 'SELECTING' };
      const card = makeCard('option_compare', cardVersion, version);
      card.option_compare = {
        mode,
        destination: catalog.city,
        locked_context_note: lockedContextNote,
        options,
      };
      this.messages = appendAssistantMessage(this.messages, promptText, card);
      this.ctx.stages = [
        `加载 ${catalog.city} 偏好与硬约束账本`,
        stageTwoLabel,
        '核算剩余预算与同行人数适配度',
      ];
      return;
    }

    const fallbackMode: OptionCompareMode = hasPrebookedFlight
      ? 'hotel_only'
      : hasPrebookedHotel
        ? 'flight_only'
        : 'bundle';
    const fallbackOptions = getOptionsForMode(catalog, fallbackMode, ledger.prebooked, ledger);
    const tierIndex =
      ledger.hotel_tier === 'luxury' ? 2 : ledger.hotel_tier === 'comfort' ? 1 : 0;

    const activeOption = bothPrebooked
      ? undefined
      : this.state.selected_option || fallbackOptions[tierIndex];

    const draftDays = buildInitialDays(ledger, catalog, activeOption);
    const draftState: ItineraryState = {
      ...this.state,
      constraints_ledger: ledger,
      selected_option: activeOption,
      days: draftDays,
      version,
      fencing_token: fencing,
    };

    const { repairedState, report, blockedData } = repairOrBlockItinerary(
      draftState,
      catalog
    );

    if (blockedData) {
      const blockedNextState: ItineraryState = {
        ...repairedState,
        version,
        fencing_token: fencing,
        status: 'BLOCKED',
      };
      if (undoContext) {
        this.pushUndoEntry(
          undoContext.summaryText,
          blockedNextState,
          undoContext.beforeState,
          undoContext.beforeMessages
        );
      }
      this.state = blockedNextState;
      const card = makeCard('blocked_resolve', this.nextCardVersion(), version);
      card.blocked_resolve = blockedData;
      this.messages = appendAssistantMessage(
        this.messages,
        `在为您校验 ${catalog.city} 行程时发现一处无法直接绕过的客观限制，您可以直接选择下方的替代方案一键解套：`,
        card
      );
      this.ctx.stages = [
        bothPrebooked ? '锁定自订机酒锚点与硬约束账本' : '加载已锁定交通住宿与硬约束账本',
        `编排 ${catalog.city} 逐日景点与餐厅动线...`,
        '校验营业时间、闭馆日与接驳预算规则 (20项)...',
      ];
      return;
    }

    const readyNextState: ItineraryState = {
      ...repairedState,
      version,
      fencing_token: fencing,
      status: 'READY',
    };

    if (undoContext) {
      this.pushUndoEntry(
        undoContext.summaryText,
        readyNextState,
        undoContext.beforeState,
        undoContext.beforeMessages
      );
    }

    this.state = readyNextState;
    this.ctx.memories = consolidateMemoryFromState(repairedState, this.ctx.memories);

    this.messages = supersedeActiveItineraries(this.messages);
    const card = makeCard('itinerary', this.nextCardVersion(), version);
    card.itinerary = buildItineraryCardData(
      readyNextState,
      catalog,
      report,
      activeOption
    );
    this.messages = appendAssistantMessage(
      this.messages,
      bothPrebooked
        ? `已直接锁定您预填的交通与住宿锚点，为您生成 ${catalog.city} ${repairedState.days.length} 日行程，并完成全部 20 项时间窗、接驳预留与预算规则核验：`
        : `已为您生成 ${catalog.city} ${repairedState.days.length} 日行程，并完成全部 20 项营业时间、交通衔接与预算规则核验。您可以点击任意节点进行锁定或微调：`,
      card
    );
    this.ctx.stages = [
      bothPrebooked ? '锁定自订机酒锚点与硬约束账本' : '加载已锁定交通住宿与硬约束账本',
      `编排 ${catalog.city} 逐日景点与餐厅动线...`,
      '校验营业时间、闭馆日与接驳预算规则 (20项)...',
    ];
  }

  // ---------------------------------------------------------------------------
  // Card actions
  // ---------------------------------------------------------------------------

  submitTripParam(cardId: string, cardVersion: number | undefined, ledger: ConstraintsLedger): void {
    this.clearPending();
    const message = findCardMessage(this.messages, cardId);
    const card = message?.card;
    if (!card || card.card_type !== 'trip_param') {
      throw new AppError(404, 'CARD_NOT_FOUND', '出行参数卡不存在');
    }
    if (card.status !== 'active') {
      throw new AppError(409, 'CARD_NOT_ACTIVE', '该出行参数卡已提交或已失效');
    }
    if (
      cardVersion !== undefined &&
      Number.isFinite(cardVersion) &&
      cardVersion !== card.card_version
    ) {
      throw new AppError(409, 'CARD_STALE', '出行参数卡版本已变化，请刷新后重试');
    }
    const missing = getMissingFields(ledger);
    if (missing.length > 0) {
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        `出行参数不完整：${missing.join('、')}`,
        { missing }
      );
    }

    const isHistoricalRollback = this.messages.some(
      (message) => message.card && message.card.card_version > card.card_version
    );

    this.messages = this.messages.map((item) => {
      if (!item.card) return item;
      if (item.card.card_id === cardId) {
        return {
          ...item,
          card: {
            ...item.card,
            status: 'submitted',
            trip_param: item.card.trip_param
              ? { ...item.card.trip_param, submitted_ledger: ledger }
              : undefined,
          },
        };
      }
      if (isHistoricalRollback && item.card.card_version > card.card_version) {
        return {
          ...item,
          card: {
            ...item.card,
            status: item.card.card_type === 'itinerary' ? 'superseded' : 'invalidated',
            invalidated_reason: '上游出行参数已修改',
          },
        };
      }
      return item;
    });

    const stateBefore = this.state;
    const version = stateBefore.version + 1;
    const fencing = stateBefore.fencing_token + 1;
    this.state = {
      ...stateBefore,
      version,
      fencing_token: fencing,
      selected_option: isHistoricalRollback ? undefined : stateBefore.selected_option,
      resolved_conflicts: isHistoricalRollback ? [] : stateBefore.resolved_conflicts,
      constraints_ledger: ledger,
    };

    this.proceedAfterParams(ledger, version, fencing, false);
    this.markUpdated();
  }

  reopenCard(cardId: string): void {
    const message = findCardMessage(this.messages, cardId);
    const card = message?.card;
    if (!card || card.card_type !== 'trip_param') {
      throw new AppError(404, 'CARD_NOT_FOUND', '出行参数卡不存在');
    }
    this.messages = this.messages.map((item) => {
      if (item.card?.card_id !== cardId) return item;
      return {
        ...item,
        card: {
          ...item.card,
          status: 'active',
          trip_param: item.card.trip_param
            ? {
                ...item.card.trip_param,
                initial_ledger:
                  item.card.trip_param.submitted_ledger ||
                  item.card.trip_param.initial_ledger,
              }
            : undefined,
        },
      };
    });
    this.markUpdated();
  }

  assertCardVersion(cardId: string, cardVersion?: number): void {
    if (cardVersion === undefined) return;
    const card = findCardMessage(this.messages, cardId)?.card;
    if (!card) {
      throw new AppError(404, 'CARD_NOT_FOUND', '卡片不存在');
    }
    if (card.card_version !== cardVersion) {
      throw new AppError(
        409,
        'CARD_STALE',
        `卡片版本已变化：期望 ${cardVersion}，当前 ${card.card_version}`
      );
    }
  }

  resolveConflict(cardId: string, optionId: string): void {
    this.clearPending();
    const card = findCardMessage(this.messages, cardId)?.card;    if (!card || card.card_type !== 'conflict_confirm' || !card.conflict_confirm) {
      throw new AppError(404, 'CARD_NOT_FOUND', '偏好确认卡不存在');
    }
    if (card.status !== 'active') {
      throw new AppError(409, 'CARD_NOT_ACTIVE', '该偏好确认卡已处理或已失效');
    }
    const option: ConflictOption | undefined = card.conflict_confirm.options.find(
      (candidate) => candidate.id === optionId
    );
    if (!option) {
      throw new AppError(422, 'VALIDATION_ERROR', '未找到该偏好选项');
    }

    const slotKey = card.conflict_confirm.slot_key;
    const conflictId = card.conflict_confirm.conflict_id;
    const stateBefore = this.state;
    const version = stateBefore.version + 1;
    const fencing = stateBefore.fencing_token + 1;
    const nextLedger: ConstraintsLedger = {
      ...stateBefore.constraints_ledger,
      ...option.apply_patch,
    };

    if (option.memory_action === 'keep_new') {
      this.ctx.memories = this.ctx.memories.map((memory) =>
        memory.slot_key === slotKey
          ? {
              ...memory,
              content: `近期确认偏好：${option.label}`,
              value: String(Object.values(option.apply_patch)[0] || memory.value),
              updated_at: todayIso(),
            }
          : memory
      );
    }

    this.messages = markCardSubmitted(this.messages, cardId);
    this.state = {
      ...stateBefore,
      version,
      fencing_token: fencing,
      constraints_ledger: nextLedger,
      resolved_conflicts: [...stateBefore.resolved_conflicts, conflictId],
    };

    this.proceedAfterParams(nextLedger, version, fencing, false);
    this.markUpdated();
  }

  selectOption(cardId: string, optionId: string): void {
    this.clearPending();
    const card = findCardMessage(this.messages, cardId)?.card;
    if (!card || card.card_type !== 'option_compare' || !card.option_compare) {
      throw new AppError(404, 'CARD_NOT_FOUND', '方案比选卡不存在');
    }
    if (card.status !== 'active') {
      throw new AppError(409, 'CARD_NOT_ACTIVE', '该方案比选卡已锁定或已失效');
    }
    const option: OptionItem | undefined = card.option_compare.options.find(
      (candidate) => candidate.id === optionId
    );
    if (!option) {
      throw new AppError(422, 'VALIDATION_ERROR', '未找到该方案');
    }

    this.messages = this.messages.map((item) => {
      if (item.card?.card_id !== cardId || !item.card.option_compare) return item;
      return {
        ...item,
        card: {
          ...item.card,
          status: 'submitted',
          option_compare: {
            ...item.card.option_compare,
            selected_option_id: option.id,
          },
        },
      };
    });

    const stateBefore = this.state;
    const version = stateBefore.version + 1;
    const fencing = stateBefore.fencing_token + 1;
    this.state = {
      ...stateBefore,
      version,
      fencing_token: fencing,
      selected_option: option,
    };

    this.proceedAfterParams(
      stateBefore.constraints_ledger,
      version,
      fencing,
      true
    );
    this.markUpdated();
  }

  // ---------------------------------------------------------------------------
  // Itinerary node editing
  // ---------------------------------------------------------------------------

  togglePin(cardId: string | undefined, dayIndex: number, nodeId: string): void {
    const targetCardId = this.resolveNodeCardId(cardId);
    const day = this.state.days.find((candidate) => candidate.day_index === dayIndex);
    const node = day?.nodes.find((candidate) => candidate.node_id === nodeId);
    if (!day || !node) {
      throw new AppError(422, 'NODE_NOT_FOUND', '未找到该行程节点');
    }
    if (node.category === 'flight') {
      throw new AppError(422, 'VALIDATION_ERROR', '交通锚点默认锁定，不能切换');
    }

    const nextDays = this.state.days.map((candidate) =>
      candidate.day_index === dayIndex
        ? {
            ...candidate,
            nodes: candidate.nodes.map((item) =>
              item.node_id === nodeId
                ? { ...item, is_pinned: !item.is_pinned, is_just_updated: false }
                : item
            ),
          }
        : candidate
    );

    const stateBefore = this.state;
    const nextState: ItineraryState = {
      ...stateBefore,
      version: stateBefore.version + 1,
      fencing_token: stateBefore.fencing_token + 1,
      days: nextDays,
    };
    this.state = nextState;
    this.clearPending();
    this.ctx.memories = consolidateMemoryFromState(nextState, this.ctx.memories);
    this.messages = syncActiveItineraryCard(
      this.messages,
      nextState,
      nextState.last_verifier_result,
      targetCardId
    );
    this.markUpdated();
  }

  swapNode(
    cardId: string | undefined,
    dayIndex: number,
    nodeId: string,
    candidateId?: string
  ): void {
    const beforeState = deepClone(this.state);
    const beforeMessages = deepClone(sanitizeMessages(this.messages));
    const targetCardId = this.resolveNodeCardId(cardId);

    const catalog = getCatalogForDestination(this.state.constraints_ledger.destination);
    const workingDays = deepClone(this.state.days);
    const day = workingDays.find((candidate) => candidate.day_index === dayIndex);
    if (!day) throw new AppError(422, 'NODE_NOT_FOUND', '未找到该日期');
    const nodeIndex = day.nodes.findIndex((node) => node.node_id === nodeId);
    if (nodeIndex < 0) throw new AppError(422, 'NODE_NOT_FOUND', '未找到该行程节点');
    const oldNode = day.nodes[nodeIndex];
    if (oldNode.is_pinned) throw new AppError(422, 'NODE_PINNED', '该节点已锁定，请先解锁');

    let candidate: SwapCandidateOption | undefined;
    if (candidateId) {
      const candidates = getSwapCandidatesForNode(oldNode, day, this.state, catalog);
      candidate = candidates.find(
        (item) => item.candidate_id === candidateId || item.spot_id === candidateId
      );
      if (!candidate) {
        throw new AppError(422, 'CANDIDATE_NOT_FOUND', '该候选已不可用，请刷新候选列表');
      }
      day.nodes = applyCandidateSwapToDay(day, nodeId, candidate).nodes;
    } else {
      const replacement = findSwapCandidate(
        oldNode,
        day,
        workingDays,
        catalog,
        this.state.constraints_ledger.dietary_restrictions,
        this.state.constraints_ledger.travelers || 2
      );
      if (!replacement) {
        throw new AppError(422, 'CANDIDATE_NOT_FOUND', '当前节点没有可替换的候选');
      }
      day.nodes = day.nodes.map((node, index) =>
        index === nodeIndex ? replacement : { ...node, is_just_updated: false }
      );
      candidate = {
        candidate_id: `auto-${replacement.node_id}`,
        spot_id: replacement.node_id,
        node: replacement,
        cost_delta: replacement.cost - oldNode.cost,
        transit_delta: replacement.transit_minutes - oldNode.transit_minutes,
        causes_shift: false,
        has_budget_overrun: false,
      };
    }

    const draftState: ItineraryState = {
      ...this.state,
      version: this.state.version + 1,
      days: workingDays,
    };

    const evalResult = evaluateNodeEditDryRun({
      beforeState,
      draftState,
      catalog,
      cardId: targetCardId,
      targetDayIndex: dayIndex,
      targetNodeIdx: nodeIndex,
      anchorNodeId: nodeId,
      protectedNodeId: candidate.node.node_id,
      requestedTitle: candidate.node.title,
    });

    if (evalResult.kind === 'dry_run') {
      this.setPending(evalResult.preview, beforeState.version);
      this.markUpdated();
      return;
    }

    this.clearPending();
    const nextState: ItineraryState = {
      ...evalResult.nextState,
      version: beforeState.version + 1,
      fencing_token: beforeState.fencing_token + 1,
      status: 'READY',
    };
    const report = evalResult.report;

    this.pushUndoEntry(
      `已为你调整 Day ${dayIndex} ${getDayTimePeriodLabel(candidate.node.start_time)}安排`,
      nextState,
      beforeState,
      beforeMessages
    );
    this.state = nextState;
    this.messages = syncActiveItineraryCard(this.messages, nextState, report, targetCardId);
    this.markUpdated();
  }

  getCandidates(dayIndex: number, nodeId: string): SwapCandidateOption[] {
    const day = this.state.days.find((candidate) => candidate.day_index === dayIndex);
    const node = day?.nodes.find((candidate) => candidate.node_id === nodeId);
    if (!day || !node) {
      throw new AppError(422, 'NODE_NOT_FOUND', '未找到该行程节点');
    }
    if (node.is_pinned) return [];
    const catalog = getCatalogForDestination(this.state.constraints_ledger.destination);
    return getSwapCandidatesForNode(node, day, this.state, catalog);
  }

  confirmPreview(previewId: string): void {
    const pending = this.ctx.pending;
    if (!pending || pending.preview.preview_id !== previewId) {
      throw new AppError(409, 'PREVIEW_NOT_FOUND', '预演结果不存在或已被新的修改替代');
    }
    if (pending.baseVersion !== this.state.version) {
      throw new AppError(409, 'PREVIEW_STALE', '预演结果已过期，请重新试算');
    }

    const beforeState = deepClone(this.state);
    const beforeMessages = deepClone(sanitizeMessages(this.messages));
    const version = this.state.version + 1;
    const fencing = this.state.fencing_token + 1;
    const preview = pending.preview;
    this.clearPending();

    if (preview.blocked_data) {
      const blockedState: ItineraryState = {
        ...preview.proposed_state,
        version,
        fencing_token: fencing,
        status: 'BLOCKED',
      };
      this.pushUndoEntry(
        `尝试将行程调整为「${preview.requested_title}」`,
        blockedState,
        beforeState,
        beforeMessages
      );
      this.state = blockedState;
      const card = makeCard('blocked_resolve', this.nextCardVersion(), version);
      card.blocked_resolve = preview.blocked_data;
      this.messages = appendAssistantMessage(
        this.messages,
        `已尝试为您替换为「${preview.requested_title}」，但触发了预算或日程冲突，请确认以下调整方式：`,
        card
      );
      this.markUpdated();
      return;
    }

    const committedState: ItineraryState = {
      ...preview.proposed_state,
      version,
      fencing_token: fencing,
      status: 'READY',
    };
    this.pushUndoEntry(
      preview.commit_summary,
      committedState,
      beforeState,
      beforeMessages
    );
    this.state = committedState;
    this.messages = syncActiveItineraryCard(
      this.messages,
      committedState,
      preview.proposed_report,
      preview.card_id
    );
    this.markUpdated();
  }

  cancelPreview(previewId: string): void {
    const pending = this.ctx.pending;
    if (!pending || pending.preview.preview_id !== previewId) {
      throw new AppError(409, 'PREVIEW_NOT_FOUND', '预演结果不存在或已被新的修改替代');
    }
    this.clearPending();
  }

  removeNode(cardId: string | undefined, dayIndex: number, nodeId: string): void {
    const targetCardId = this.resolveNodeCardId(cardId);
    const day = this.state.days.find((candidate) => candidate.day_index === dayIndex);
    const node = day?.nodes.find((candidate) => candidate.node_id === nodeId);
    if (!day || !node) {
      throw new AppError(422, 'NODE_NOT_FOUND', '未找到该行程节点');
    }
    if (node.is_pinned) {
      throw new AppError(422, 'NODE_PINNED', '该节点已锁定，请先解锁');
    }

    const beforeState = deepClone(this.state);
    const beforeMessages = deepClone(sanitizeMessages(this.messages));
    this.clearPending();

    const nextDays = this.state.days.map((candidate) =>
      candidate.day_index === dayIndex
        ? {
            ...candidate,
            nodes: candidate.nodes
              .filter((item) => item.node_id !== nodeId || item.is_pinned)
              .map((item) => ({ ...item, is_just_updated: false })),
          }
        : {
            ...candidate,
            nodes: candidate.nodes.map((item) => ({ ...item, is_just_updated: false })),
          }
    );

    const nextState: ItineraryState = {
      ...this.state,
      version: this.state.version + 1,
      fencing_token: this.state.fencing_token + 1,
      days: nextDays,
    };
    const report = verifyItinerary(nextState);
    const finalState: ItineraryState = { ...nextState, last_verifier_result: report };

    this.pushUndoEntry(
      `已移除 Day ${dayIndex} 的「${node.title}」`,
      finalState,
      beforeState,
      beforeMessages
    );
    this.state = finalState;
    this.messages = syncActiveItineraryCard(
      this.messages,
      finalState,
      report,
      targetCardId
    );
    this.markUpdated();
  }

  reorderNode(
    cardId: string | undefined,
    dayIndex: number,
    nodeId: string,
    direction: 'up' | 'down'
  ): void {
    const targetCardId = this.resolveNodeCardId(cardId);
    const targetDay = this.state.days.find((candidate) => candidate.day_index === dayIndex);
    const movedNode = targetDay?.nodes.find((candidate) => candidate.node_id === nodeId);
    if (!targetDay || !movedNode) {
      throw new AppError(422, 'NODE_NOT_FOUND', '未找到该行程节点');
    }
    const reorderedDay = reorderDayNodes(targetDay, nodeId, direction);
    if (!reorderedDay) {
      throw new AppError(422, 'VALIDATION_ERROR', '该节点无法朝这个方向继续移动');
    }

    const beforeState = deepClone(this.state);
    const beforeMessages = deepClone(sanitizeMessages(this.messages));
    this.clearPending();

    const nextDays = this.state.days.map((candidate) =>
      candidate.day_index === dayIndex ? reorderedDay : candidate
    );
    const nextState: ItineraryState = {
      ...this.state,
      version: this.state.version + 1,
      fencing_token: this.state.fencing_token + 1,
      days: nextDays,
    };
    const report = verifyItinerary(nextState);
    const finalState: ItineraryState = { ...nextState, last_verifier_result: report };

    this.pushUndoEntry(
      `已调整 Day ${dayIndex}「${movedNode.title}」的游览顺序`,
      finalState,
      beforeState,
      beforeMessages
    );
    this.state = finalState;
    this.messages = syncActiveItineraryCard(
      this.messages,
      finalState,
      report,
      targetCardId
    );
    this.markUpdated();
  }

  resolveBlocked(cardId: string, resolutionId: string): void {
    const card = findCardMessage(this.messages, cardId)?.card;
    if (!card || card.card_type !== 'blocked_resolve' || !card.blocked_resolve) {
      throw new AppError(404, 'CARD_NOT_FOUND', '解套卡不存在');
    }
    if (card.status !== 'active') {
      throw new AppError(409, 'CARD_NOT_ACTIVE', '该解套卡已处理或已失效');
    }
    const resolution: BlockedResolutionAction | undefined =
      card.blocked_resolve.resolutions.find((item) => item.id === resolutionId);
    if (!resolution) {
      throw new AppError(422, 'RESOLUTION_NOT_FOUND', '未找到该解套方案');
    }

    const beforeState = deepClone(this.state);
    const beforeMessages = deepClone(sanitizeMessages(this.messages));
    this.clearPending();

    const version = this.state.version + 1;
    const fencing = this.state.fencing_token + 1;
    const catalog = getCatalogForDestination(this.state.constraints_ledger.destination);

    let nextLedger: ConstraintsLedger = { ...this.state.constraints_ledger };
    let nextOption: OptionItem | undefined = this.state.selected_option;
    let nextDays: DayPlan[] = deepClone(this.state.days);

    if (
      resolution.patch_type === 'increase_budget' &&
      typeof resolution.patch_value === 'number'
    ) {
      nextLedger.total_budget = resolution.patch_value;
    } else if (resolution.patch_type === 'downgrade_package') {
      const activeMode = this.state.selected_option?.mode || 'bundle';
      const modeOptions = getOptionsForMode(
        catalog,
        activeMode,
        nextLedger.prebooked,
        nextLedger
      );
      nextOption =
        modeOptions.find((option) => option.id === resolution.patch_value) ||
        modeOptions[0];
    } else if (resolution.patch_type === 'shift_closed_day') {
      const currentStart = nextLedger.date_range?.[0] || '2026-10-05';
      const start = new Date(`${currentStart}T00:00:00`);
      start.setDate(start.getDate() + 1);
      const daysLength = Math.max(2, nextDays.length);
      const end = new Date(start);
      end.setDate(start.getDate() + daysLength - 1);
      nextLedger.date_range = [
        start.toISOString().slice(0, 10),
        end.toISOString().slice(0, 10),
      ];
      nextDays = buildInitialDays(nextLedger, catalog, nextOption);
    } else if (resolution.patch_type === 'relax_dietary') {
      nextLedger.dietary_restrictions = [];
    } else if (resolution.patch_type === 'unpin_conflict') {
      nextDays = nextDays.map((day) => ({
        ...day,
        nodes: day.nodes.map((node) =>
          node.category !== 'flight' &&
          (!resolution.patch_value || node.node_id === resolution.patch_value)
            ? { ...node, is_pinned: false }
            : node
        ),
      }));
    }

    this.messages = markCardSubmitted(this.messages, cardId);

    const draftState: ItineraryState = {
      ...this.state,
      version,
      fencing_token: fencing,
      constraints_ledger: nextLedger,
      selected_option: nextOption,
      days: nextDays,
    };

    const { repairedState, report, blockedData } = repairOrBlockItinerary(
      draftState,
      catalog
    );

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

    if (blockedData) {
      throw new AppError(
        409,
        'BLOCKED_UNRESOLVED',
        `应用妥协方案「${resolution.label}」后仍存在无法自动修复的冲突（${blockedData.rule_id}），请换一个解套方案或撤销后重新规划`,
        {
          rule_id: blockedData.rule_id,
          attempted_resolution: resolution.id,
          conflict_title: blockedData.conflict_title,
        }
      );
    }

    const readyState: ItineraryState = {
      ...repairedState,
      version,
      fencing_token: fencing,
      status: 'READY',
    };

    this.pushUndoEntry(resolvedSummary, readyState, beforeState, beforeMessages);
    this.state = readyState;
    this.ctx.memories = consolidateMemoryFromState(repairedState, this.ctx.memories);

    this.messages = supersedeActiveItineraries(this.messages);
    const itineraryCard = makeCard('itinerary', this.nextCardVersion(), version);
    itineraryCard.itinerary = buildItineraryCardData(
      readyState,
      catalog,
      report,
      readyState.selected_option
    );
    this.messages = appendAssistantMessage(
      this.messages,
      `已应用妥协方案「${resolution.label}」，并重新通过全部 20 项行程约束校验：`,
      itineraryCard
    );
    this.markUpdated();
  }

  undo(): void {
    const stack = this.undoStack;
    if (stack.length === 0) {
      throw new AppError(409, 'NO_UNDO', '没有可以撤销的修改');
    }

    const top = stack[stack.length - 1];
    this.clearPending();

    const restoredState: ItineraryState = {
      ...deepClone(top.state_snapshot),
      version: this.state.version + 1,
      fencing_token: this.state.fencing_token + 1,
    };
    const restoredMessages = deepClone(sanitizeMessages(top.messages_snapshot));

    this.undoStack = stack.slice(0, -1);
    this.state = restoredState;
    this.messages = restoredMessages;
    this.markUpdated();
  }
}
