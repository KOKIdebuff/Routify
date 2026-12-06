import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  Plane,
  RefreshCw,
  Trash2,
  Undo2,
  Unlock,
  Utensils,
} from 'lucide-react';
import { canReorderNode } from '../../engine/itineraryBuilder';
import {
  EmbeddedCard,
  PendingDryRunPreview,
  SwapCandidateOption,
  UndoEntry,
} from '../../types/routify';

interface ItineraryCardProps {
  card: EmbeddedCard;
  pendingDryRun?: PendingDryRunPreview | null;
  onConfirmDryRun?: () => void;
  onCancelDryRun?: () => void;
  latestUndoEntry?: UndoEntry | null;
  onUndoLastEdit?: () => void;
  onTogglePin: (cardId: string, dayIndex: number, nodeId: string) => void;
  getSwapCandidates: (dayIndex: number, nodeId: string) => Promise<SwapCandidateOption[]>;
  onApplySwapCandidate: (
    cardId: string,
    dayIndex: number,
    nodeId: string,
    candidate: SwapCandidateOption
  ) => void;
  onRemoveNode: (cardId: string, dayIndex: number, nodeId: string) => void;
  onReorderNode: (
    cardId: string,
    dayIndex: number,
    nodeId: string,
    direction: 'up' | 'down'
  ) => void;
}

interface CandidateState {
  status: 'loading' | 'ready' | 'error';
  items: SwapCandidateOption[];
  message?: string;
}

type CandidateStateMap = Record<string, CandidateState>;

export const ItineraryCard: React.FC<ItineraryCardProps> = ({
  card,
  pendingDryRun,
  onConfirmDryRun,
  onCancelDryRun,
  latestUndoEntry,
  onUndoLastEdit,
  onTogglePin,
  getSwapCandidates,
  onApplySwapCandidate,
  onRemoveNode,
  onReorderNode,
}) => {
  const data = card.itinerary;
  const [activeDay, setActiveDay] = useState(1);
  const [imgFailed, setImgFailed] = useState(false);
  const [expandedSwapNodes, setExpandedSwapNodes] = useState<Set<string>>(() => new Set());
  const [candidateStates, setCandidateStates] = useState<CandidateStateMap>({});
  const candidateRequestRef = useRef<Record<string, number>>({});

  const activeDryRun =
    pendingDryRun && pendingDryRun.card_id === card.card_id ? pendingDryRun : null;

  const loadSwapCandidates = async (dayIndex: number, nodeId: string) => {
    const key = `${dayIndex}:${nodeId}`;
    const requestId = (candidateRequestRef.current[key] ?? 0) + 1;
    candidateRequestRef.current[key] = requestId;
    setCandidateStates((prev) => ({
      ...prev,
      [key]: { status: 'loading', items: [] },
    }));
    try {
      const items = await getSwapCandidates(dayIndex, nodeId);
      if (candidateRequestRef.current[key] !== requestId) return;
      setCandidateStates((prev) => ({
        ...prev,
        [key]: { status: 'ready', items },
      }));
    } catch (error) {
      if (candidateRequestRef.current[key] !== requestId) return;
      setCandidateStates((prev) => ({
        ...prev,
        [key]: {
          status: 'error',
          items: [],
          message: error instanceof Error ? error.message : '查询失败',
        },
      }));
    }
  };

  useEffect(() => {
    if (activeDryRun) {
      setActiveDay(activeDryRun.day_index);
      setExpandedSwapNodes((prev) => {
        if (!prev.has(activeDryRun.node_id)) return prev;
        const next = new Set(prev);
        next.delete(activeDryRun.node_id);
        return next;
      });
    }
  }, [activeDryRun]);

  const toggleSwapExpand = (dayIndex: number, nodeId: string) => {
    const willExpand = !expandedSwapNodes.has(nodeId);
    setExpandedSwapNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
    if (willExpand) void loadSwapCandidates(dayIndex, nodeId);
  };

  const handleSelectCandidate = (
    dayIndex: number,
    nodeId: string,
    candidate: SwapCandidateOption
  ) => {
    setExpandedSwapNodes((prev) => {
      const next = new Set(prev);
      next.delete(nodeId);
      return next;
    });
    onApplySwapCandidate(card.card_id, dayIndex, nodeId, candidate);
  };

  if (!data) return null;

  const isHistorical = card.status === 'superseded' || card.status === 'invalidated';
  const currentDay = data.days.find((d) => d.day_index === activeDay) || data.days[0];
  const showDryRunAtDayTop =
    !isHistorical &&
    Boolean(activeDryRun) &&
    currentDay?.day_index !== activeDryRun?.day_index;

  const budgetRatio = data.total_budget > 0 ? Math.min(100, Math.round((data.total_cost / data.total_budget) * 100)) : 0;
  const isOverBudget = data.total_budget > 0 && data.total_cost > data.total_budget;

  return (
    <div
      className={`mt-3 overflow-hidden rounded-xl border border-[#E7E2D8] bg-white transition-opacity ${
        isHistorical ? 'opacity-70' : ''
      }`}
    >
      {/* Historical banner if superseded by rollback/replan */}
      {isHistorical && (
        <div className="flex items-center justify-between border-b border-[#E7E2D8] bg-[#F4F0E8] px-6 py-2 text-xs text-[#78716C]">
          <span>历史版本 · 已根据后续调整生成新行程</span>
          <span>只读快照</span>
        </div>
      )}

      {/* Optional editorial cover header */}
      {data.cover_image && !imgFailed ? (
        <div className="relative h-40 w-full overflow-hidden bg-[#F4F0E8]">
          <img
            src={data.cover_image}
            alt={`${data.destination} 旅行风貌`}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#1C1917]/80 via-[#1C1917]/30 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 px-6 py-4 text-white">
            <div>
              <h3 className="font-editorial text-xl font-medium">
                {data.destination} · {data.days.length} 日定制行程
              </h3>
              {(data.prebooked_summary || data.selected_option) && (
                <p className="mt-0.5 text-xs text-white/85">
                  {[data.prebooked_summary, data.selected_option?.title].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0">
              {data.verifier_report.passed ? (
                <span className="inline-flex items-center gap-1.5 text-[#ECFDF5]">
                  <CheckCircle2 className="h-4 w-4 text-[#86EFAC]" />
                  <span>已通过 {data.verifier_report.passed_count} 项校验</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[#FDE68A]">
                  <AlertCircle className="h-4 w-4 text-[#FBBF24]" />
                  <span>
                    已通过 {data.verifier_report.passed_count}/{data.verifier_report.total_rules} 项校验 · {data.verifier_report.violations.length} 处时段提醒
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[#E7E2D8] px-6 py-4">
          <div>
            <h3 className="font-editorial text-xl font-medium text-[#1C1917]">
              {data.destination} · {data.days.length} 日定制行程
            </h3>
            {(data.prebooked_summary || data.selected_option) && (
              <p className="mt-0.5 text-xs text-[#57534E]">
                {[data.prebooked_summary, data.selected_option?.title].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0">
            {data.verifier_report.passed ? (
              <span className="inline-flex items-center gap-1.5 text-[#14532D]">
                <CheckCircle2 className="h-4 w-4" />
                <span>已通过 {data.verifier_report.passed_count} 项校验</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[#B45309]">
                <AlertCircle className="h-4 w-4 text-[#D97706]" />
                <span>
                  已通过 {data.verifier_report.passed_count}/{data.verifier_report.total_rules} 项校验 · {data.verifier_report.violations.length} 处时段提醒
                </span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Budget Progress Strip */}
      <div className="border-b border-[#E7E2D8] bg-[#FBF9F5] px-6 py-3.5">
        <div className="flex items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2 text-[#57534E]">
            <span>预算使用进度</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              机酒 ¥{data.package_cost.toLocaleString()} + 当地 ¥
              {Math.max(0, data.total_cost - data.package_cost).toLocaleString()}
            </span>
          </div>
          <div className="font-mono font-medium tabular-nums">
            <span className={isOverBudget ? 'text-[#B91C1C]' : 'text-[#14532D]'}>
              ¥{data.total_cost.toLocaleString()}
            </span>
            <span className="text-[#78716C]"> / ¥{data.total_budget.toLocaleString()}</span>
          </div>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E7E2D8]">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isOverBudget ? 'bg-[#B91C1C]' : 'bg-[#14532D]'
            }`}
            style={{ width: `${budgetRatio}%` }}
          />
        </div>
      </div>

      {/* Day Switcher Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E7E2D8] px-6 py-2.5">
        {data.days.map((day) => {
          const isActive = day.day_index === currentDay?.day_index;
          return (
            <button
              key={day.day_index}
              type="button"
              onClick={() => setActiveDay(day.day_index)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-[#14532D] text-white'
                  : 'text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917]'
              }`}
            >
              Day {day.day_index} · {day.weekday_label}
            </button>
          );
        })}
      </div>

      {/* Active Day Content */}
      {currentDay && (
        <div>
          <div className="flex items-baseline justify-between gap-4 border-b border-[#E7E2D8] bg-[#FBF9F5]/60 px-6 py-3">
            <span className="text-sm font-medium text-[#1C1917]">
              {currentDay.theme}
            </span>
            <span className="font-mono text-xs text-[#78716C] tabular-nums whitespace-nowrap shrink-0">
              {currentDay.date} · {currentDay.weekday_label}
            </span>
          </div>

          {/* Fallback Dry-Run Preview Banner if user switched to another day tab */}
          {showDryRunAtDayTop && activeDryRun && (
            <div className="border-b border-[#E7E2D8] bg-[#FFFBEB]/85 px-6 py-3.5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2 text-xs leading-relaxed text-[#1C1917]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                  <span>
                    <span className="font-medium text-[#B45309]">
                      Day {activeDryRun.day_index} 预演影响：
                    </span>
                    {activeDryRun.impact_summary}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={onConfirmDryRun}
                    className="rounded-lg bg-[#14532D] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#166534] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    接受连带调整
                  </button>
                  <button
                    type="button"
                    onClick={onCancelDryRun}
                    className="rounded-lg border border-[#E7E2D8] bg-white px-3.5 py-1.5 text-xs font-medium text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    取消本次修改
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="divide-y divide-[#E7E2D8]">
            {currentDay.nodes.map((node) => {
              const nodeViolations = data.verifier_report.violations.filter(
                (v) => v.day_index === currentDay.day_index && v.node_id === node.node_id
              );
              const canMoveUp =
                !isHistorical &&
                !node.is_pinned &&
                canReorderNode(currentDay.nodes, node.node_id, 'up');
              const canMoveDown =
                !isHistorical &&
                !node.is_pinned &&
                canReorderNode(currentDay.nodes, node.node_id, 'down');

              return (
                <div
                  key={node.node_id}
                  className={`group px-6 py-4 transition-colors ${
                    node.is_just_updated ? 'animate-node-update' : 'bg-white'
                  }`}
                >
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    {/* Left: Time & Transit */}
                    <div className="w-28 shrink-0">
                      <div className="font-mono text-sm font-medium text-[#1C1917] tabular-nums">
                        {node.start_time}–{node.end_time}
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-[#78716C] tabular-nums">
                        <Clock className="h-3 w-3" />
                        <span>通勤 {node.transit_minutes}m</span>
                      </div>
                    </div>

                    {/* Center: Details */}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1C1917]">
                          {node.category === 'flight' ? (
                            <Plane className="h-3.5 w-3.5 text-[#14532D]" />
                          ) : node.category === 'dining' ? (
                            <Utensils className="h-3.5 w-3.5 text-[#B45309]" />
                          ) : (
                            <MapPin className="h-3.5 w-3.5 text-[#14532D]" />
                          )}
                          {node.title}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[#78716C]">
                        <span>
                          {node.category === 'flight'
                            ? '交通锚点'
                            : node.category === 'dining'
                              ? '餐饮'
                              : '游览'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{node.district}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[#1C1917] tabular-nums">
                          {node.category === 'flight'
                            ? '已计入交通住宿'
                            : node.cost === 0
                              ? '免费'
                              : `¥${node.cost.toLocaleString()}`}
                        </span>
                        {node.open_hours && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              开放 {node.open_hours[0]}–{node.open_hours[1]}
                            </span>
                          </>
                        )}
                      </div>

                      <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
                        {node.description}
                      </p>

                      {nodeViolations.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {nodeViolations.map((v, vIdx) => (
                            <p
                              key={`${v.rule_id}-${vIdx}`}
                              className="flex items-start gap-1.5 text-xs leading-relaxed text-[#B45309]"
                            >
                              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                              <span>{v.detail}</span>
                            </p>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Right: Up/Down Reorder + Pin / Swap / Remove (flight anchor is read-only locked) */}
                    {!isHistorical && (
                      <div className="flex shrink-0 items-center gap-1.5 pt-1 sm:pt-0">
                        {node.category === 'flight' ? (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-[#14532D]/30 bg-[#ECFDF5] px-2.5 py-1.5 text-xs font-medium text-[#14532D] whitespace-nowrap shrink-0">
                            <Lock className="h-3 w-3" />
                            已锁定锚点
                          </span>
                        ) : (
                          <>
                            {!node.is_pinned && (
                              <div className="flex items-center gap-1 opacity-100 transition-opacity duration-150 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                                <button
                                  type="button"
                                  disabled={!canMoveUp}
                                  onClick={() =>
                                    onReorderNode(card.card_id, currentDay.day_index, node.node_id, 'up')
                                  }
                                  title="上移顺位"
                                  aria-label="上移顺位"
                                  className="inline-flex items-center justify-center rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] p-1.5 text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!canMoveDown}
                                  onClick={() =>
                                    onReorderNode(card.card_id, currentDay.day_index, node.node_id, 'down')
                                  }
                                  title="下移顺位"
                                  aria-label="下移顺位"
                                  className="inline-flex items-center justify-center rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] p-1.5 text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={() => onTogglePin(card.card_id, currentDay.day_index, node.node_id)}
                              title={node.is_pinned ? '取消锁定' : '锁定节点'}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                node.is_pinned
                                  ? 'border-[#14532D] bg-[#ECFDF5] text-[#14532D]'
                                  : 'border-[#E7E2D8] bg-[#FBF9F5] text-[#57534E] hover:bg-[#F4F0E8]'
                              }`}
                            >
                              {node.is_pinned ? (
                                <>
                                  <Lock className="h-3 w-3" />
                                  已锁定
                                </>
                              ) : (
                                <>
                                  <Unlock className="h-3 w-3" />
                                  锁定
                                </>
                              )}
                            </button>

                            {!node.is_pinned && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => toggleSwapExpand(currentDay.day_index, node.node_id)}
                                  title="展开备选推荐"
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                    expandedSwapNodes.has(node.node_id)
                                      ? 'border-[#14532D] bg-[#ECFDF5] text-[#14532D]'
                                      : 'border-[#E7E2D8] bg-[#FBF9F5] text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917]'
                                  }`}
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  {expandedSwapNodes.has(node.node_id) ? '收起' : '换一个'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => onRemoveNode(card.card_id, currentDay.day_index, node.node_id)}
                                  title="从行程移除"
                                  className="inline-flex items-center rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] p-1.5 text-[#78716C] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#B91C1C] transition-colors cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Inline 3-Option Selection Strip (zero pills, strict single-line rows) */}
                  {!isHistorical && !node.is_pinned && node.category !== 'flight' && expandedSwapNodes.has(node.node_id) && (() => {
                    const candidateKey = `${currentDay.day_index}:${node.node_id}`;
                    const candidateState = candidateStates[candidateKey];
                    const candidates = candidateState?.items ?? [];
                    return (
                      <div className="-mx-6 -mb-4 mt-3.5 border-t border-[#E7E2D8] bg-[#F4F0E8]/65 px-6">
                        {!candidateState || candidateState.status === 'loading' ? (
                          <div className="flex items-center gap-2 py-2.5 text-xs text-[#78716C]">
                            <RefreshCw className="h-3 w-3 animate-spin" />
                            正在查询可替换方案…
                          </div>
                        ) : candidateState.status === 'error' ? (
                          <div className="flex items-center justify-between gap-3 py-2.5 text-xs text-[#B45309]">
                            <span>查询可替换方案失败：{candidateState.message || '未知错误'}</span>
                            <button
                              type="button"
                              onClick={() => void loadSwapCandidates(currentDay.day_index, node.node_id)}
                              className="rounded-md border border-[#B45309]/40 bg-white px-2.5 py-1 text-xs font-medium text-[#B45309] hover:bg-[#FEF3C7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              重试
                            </button>
                          </div>
                        ) : candidates.length === 0 ? (
                          <div className="py-2.5 text-xs text-[#78716C]">
                            当前行程已覆盖同类别合规推荐，暂无其他替代方案。
                          </div>
                        ) : (
                          <div className="divide-y divide-[#E7E2D8]">
                            {candidates.map((cand) => {
                              const costText =
                                cand.cost_delta < 0
                                  ? `省 ¥${Math.abs(cand.cost_delta).toLocaleString()}`
                                  : cand.cost_delta > 0
                                    ? `多花 ¥${cand.cost_delta.toLocaleString()}`
                                    : '费用持平';
                              const transitText =
                                cand.transit_delta < 0
                                  ? `通勤少 ${Math.abs(cand.transit_delta)} 分钟`
                                  : cand.transit_delta > 0
                                    ? `车程增 ${cand.transit_delta} 分钟`
                                    : '通勤持平';

                              return (
                                <div
                                  key={cand.candidate_id}
                                  className="flex items-center justify-between gap-3 py-2.5"
                                >
                                  <div className="min-w-0 flex-1 truncate text-xs text-[#1C1917]">
                                    <span className="font-medium">{cand.node.title}</span>
                                    <span className="mx-1.5 text-[#A8A29E]" aria-hidden="true">·</span>
                                    <span
                                      className={`font-mono tabular-nums ${
                                        cand.cost_delta < 0
                                          ? 'text-[#14532D]'
                                          : cand.cost_delta > 0
                                            ? 'text-[#B45309]'
                                            : 'text-[#57534E]'
                                      }`}
                                    >
                                      {costText}
                                    </span>
                                    <span className="mx-1.5 text-[#A8A29E]" aria-hidden="true">·</span>
                                    <span className="text-[#57534E] tabular-nums">
                                      {transitText}
                                      {cand.impact_note ? `（${cand.impact_note}）` : ''}
                                    </span>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSelectCandidate(
                                        currentDay.day_index,
                                        node.node_id,
                                        cand
                                      )
                                    }
                                    className="rounded-md border border-[#14532D]/35 bg-white px-2.5 py-1 text-xs font-medium text-[#14532D] hover:bg-[#14532D] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                  >
                                    选用
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  {/* Inline Dry-Run Preview Confirmation Strip (2 options only: Accept / Cancel) */}
                  {!isHistorical &&
                    activeDryRun &&
                    activeDryRun.day_index === currentDay.day_index &&
                    activeDryRun.node_id === node.node_id && (
                      <div className="-mx-6 -mb-4 mt-3.5 border-t border-[#E7E2D8] bg-[#FFFBEB]/85 px-6 py-3.5">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex items-start gap-2 text-xs leading-relaxed text-[#1C1917]">
                            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                            <span>{activeDryRun.impact_summary}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={onConfirmDryRun}
                              className="rounded-lg bg-[#14532D] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#166534] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              接受连带调整
                            </button>
                            <button
                              type="button"
                              onClick={onCancelDryRun}
                              className="rounded-lg border border-[#E7E2D8] bg-white px-3.5 py-1.5 text-xs font-medium text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              取消本次修改
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Quiet Editorial Undo Footer on Latest Active Itinerary Card */}
      {!isHistorical && latestUndoEntry && onUndoLastEdit && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E7E2D8] bg-[#FBF9F5] px-6 py-2.5 text-xs text-[#57534E]">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span>
              {latestUndoEntry.summary_text
                .replace(/^已应用方案「(.+?)」并完成重排$/, '已按「$1」为你重新排好行程')
                .replace(/并同步优化关联安排$/, '并连带调整了其他天数的安排')
                .replace(/的游览顺位$/, '的游览顺序')}
              ，
            </span>
            <span className="font-mono tabular-nums">
              {latestUndoEntry.remaining_budget >= 0
                ? `总预算剩余 ¥${latestUndoEntry.remaining_budget.toLocaleString()}`
                : `总预算超出 ¥${Math.abs(latestUndoEntry.remaining_budget).toLocaleString()}`}
            </span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={onUndoLastEdit}
              className="inline-flex items-center gap-1 font-medium text-[#14532D] underline decoration-[#14532D]/40 underline-offset-4 hover:decoration-[#14532D] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Undo2 className="h-3 w-3" />
              <span>撤销此步</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
