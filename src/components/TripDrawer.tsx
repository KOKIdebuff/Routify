import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Lock,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import { computeTripCostBreakdown } from '../engine/verifier';
import { ItineraryState, MemoryAtom } from '../types/routify';
import { copyTextToClipboard, formatItineraryMarkdown } from '../utils/exportMarkdown';

interface TripDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  state: ItineraryState;
  memories: MemoryAtom[];
  onToggleNodePin: (dayIndex: number, nodeId: string) => void;
  onResetMemories: () => void;
}

export const TripDrawer: React.FC<TripDrawerProps> = ({
  isOpen,
  onClose,
  state,
  memories,
  onToggleNodePin,
  onResetMemories,
}) => {
  const [copied, setCopied] = useState(false);
  const copyTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) {
        window.clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  const { constraints_ledger: ledger, selected_option, days, last_verifier_result } = state;
  const costs = computeTripCostBreakdown(state);
  const totalCost = costs.totalCost;
  const budget = ledger.total_budget || 0;
  const preFlight = ledger.prebooked?.flight;
  const preHotel = ledger.prebooked?.hotel;
  const hasLockedResources = Boolean(
    selected_option || preFlight?.enabled || (preHotel?.enabled && preHotel.district)
  );

  const handleExportMarkdown = async () => {
    if (days.length === 0) return;
    const markdown = formatItineraryMarkdown(state);
    const ok = await copyTextToClipboard(markdown);
    if (ok) {
      setCopied(true);
      if (copyTimeoutRef.current) {
        window.clearTimeout(copyTimeoutRef.current);
      }
      copyTimeoutRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-[#1C1917]/30 backdrop-blur-[1px] transition-opacity"
      />

      {/* Drawer Panel */}
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[#E7E2D8] bg-[#FBF9F5] shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E7E2D8] bg-white px-6 py-4">
          <div className="min-w-0">
            <h2 className="font-editorial text-lg font-medium text-[#1C1917] truncate">
              行程单与完整时间轴
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={days.length === 0}
              onClick={handleExportMarkdown}
              title={days.length === 0 ? '生成行程后即可复制路书' : '复制 Markdown 格式路书'}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                days.length === 0
                  ? 'border-[#E7E2D8] bg-[#FBF9F5] text-[#A8A29E] cursor-not-allowed'
                  : copied
                    ? 'border-[#14532D] bg-[#ECFDF5] text-[#14532D] cursor-pointer'
                    : 'border-[#E7E2D8] bg-[#FBF9F5] text-[#1C1917] hover:border-[#14532D] hover:bg-[#ECFDF5]/60 cursor-pointer'
              }`}
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#14532D]" />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#57534E]" />
                  <span>一键复制路书</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭抽屉"
              className="rounded-lg border border-[#E7E2D8] p-1.5 text-[#57534E] hover:bg-[#F4F0E8] hover:text-[#1C1917] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-7">
          {/* 1. Trip Basic Info */}
          <section>
            <h3 className="text-xs font-semibold tracking-wider text-[#57534E]">
              出行基本信息
            </h3>
            <dl className="mt-3 divide-y divide-[#E7E2D8] rounded-xl border border-[#E7E2D8] bg-white px-4 text-sm">
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#78716C]">起止城市</dt>
                <dd className="font-medium text-[#1C1917]">
                  {ledger.origin || '待定'} → {ledger.destination || '待定'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#78716C]">出行日期</dt>
                <dd className="font-mono text-xs text-[#1C1917] tabular-nums">
                  {ledger.date_range
                    ? `${ledger.date_range[0]} 至 ${ledger.date_range[1]}`
                    : '待确认'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#78716C]">同行人数</dt>
                <dd className="font-mono text-[#1C1917] tabular-nums">
                  {ledger.travelers ? `${ledger.travelers} 人` : '待确认'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#78716C]">总预算 / 已规划</dt>
                <dd className="font-mono tabular-nums">
                  <span className="font-semibold text-[#14532D]">
                    ¥{totalCost.toLocaleString()}
                  </span>
                  <span className="text-[#78716C]">
                    {' '}
                    / {budget > 0 ? `¥${budget.toLocaleString()}` : '未设'}
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#78716C]">饮食忌口</dt>
                <dd className="text-right text-[#1C1917]">
                  {ledger.dietary_restrictions.length > 0
                    ? ledger.dietary_restrictions.join(' · ')
                    : '无特殊忌口'}
                </dd>
              </div>
              {ledger.custom_hard_rules.length > 0 && (
                <div className="flex items-start justify-between gap-4 py-2.5">
                  <dt className="shrink-0 text-[#78716C]">硬性要求</dt>
                  <dd className="text-right text-xs text-[#1C1917]">
                    {ledger.custom_hard_rules.join(' · ')}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {/* 2. Pinned Package & Prebooked Anchors */}
          {hasLockedResources && (
            <section>
              <h3 className="text-xs font-semibold tracking-wider text-[#57534E]">
                已锁定交通与住宿
              </h3>
              <div className="mt-3 space-y-2 rounded-xl border border-[#14532D]/30 bg-[#ECFDF5]/60 p-4">
                {preFlight?.enabled && (
                  <div className="text-xs text-[#1C1917]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">
                        自订往返交通 · {preFlight.arrival_time} 抵 / {preFlight.departure_time} 返
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#14532D] whitespace-nowrap shrink-0">
                        <Lock className="h-3 w-3" />
                        锚点锁定
                      </span>
                    </div>
                    {preFlight.cost !== undefined && preFlight.cost > 0 && (
                      <p className="mt-0.5 font-mono text-[11px] text-[#57534E] tabular-nums">
                        已付金额 ¥{preFlight.cost.toLocaleString()}（已计入总预算）
                      </p>
                    )}
                  </div>
                )}

                {preHotel?.enabled && preHotel.district && (
                  <div className="text-xs text-[#1C1917]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">
                        自订住宿 · {preHotel.district}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#14532D] whitespace-nowrap shrink-0">
                        <Lock className="h-3 w-3" />
                        连住锁定
                      </span>
                    </div>
                    {preHotel.cost_total !== undefined && preHotel.cost_total > 0 && (
                      <p className="mt-0.5 font-mono text-[11px] text-[#57534E] tabular-nums">
                        已付金额 ¥{preHotel.cost_total.toLocaleString()}（已计入总预算）
                      </p>
                    )}
                  </div>
                )}

                {selected_option && (
                  <div className={preFlight?.enabled || preHotel?.enabled ? 'border-t border-[#14532D]/15 pt-2' : ''}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#1C1917]">
                        {selected_option.title}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] whitespace-nowrap shrink-0">
                        <Lock className="h-3 w-3" />
                        已锁定
                      </span>
                    </div>
                    {selected_option.flight_summary && (
                      <p className="mt-1 text-xs text-[#57534E]">
                        {selected_option.flight_summary}
                      </p>
                    )}
                    {selected_option.hotel_summary && (
                      <p className="mt-0.5 text-xs text-[#57534E]">
                        {selected_option.hotel_summary}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 3. Full Itinerary Timeline */}
          <section>
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold tracking-wider text-[#57534E]">
                逐日行程总览
              </h3>
              {last_verifier_result?.passed && days.length > 0 && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  全部 20 项校验通过
                </span>
              )}
            </div>

            {days.length === 0 ? (
              <div className="mt-3 rounded-xl border border-dashed border-[#D6CEBE] bg-white/60 px-4 py-6 text-center text-xs text-[#78716C]">
                尚未生成逐日日程，请在左侧对话中确认出行需求与交通方案。
              </div>
            ) : (
              <div className="mt-3 space-y-4">
                {days.map((day) => (
                  <div
                    key={day.day_index}
                    className="overflow-hidden rounded-xl border border-[#E7E2D8] bg-white"
                  >
                    <div className="flex items-center justify-between border-b border-[#E7E2D8] bg-[#F4F0E8]/60 px-4 py-2.5">
                      <span className="text-xs font-semibold text-[#1C1917]">
                        Day {day.day_index} · {day.weekday_label}
                      </span>
                      <span className="font-mono text-[11px] text-[#78716C] tabular-nums">
                        {day.date}
                      </span>
                    </div>
                    <div className="divide-y divide-[#E7E2D8]">
                      {day.nodes.map((node) => (
                        <div
                          key={node.node_id}
                          className="flex items-center justify-between gap-3 px-4 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] text-[#78716C] tabular-nums">
                                {node.start_time}
                              </span>
                              <span className="truncate text-xs font-medium text-[#1C1917]">
                                {node.title}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#78716C] tabular-nums">
                              {node.district} ·{' '}
                              {node.category === 'flight'
                                ? '交通锚点'
                                : node.cost === 0
                                  ? '免费'
                                  : `¥${node.cost}`}
                            </div>
                          </div>
                          {node.category === 'flight' ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-[#14532D]/30 bg-[#ECFDF5] px-2 py-1 text-[11px] font-medium text-[#14532D] whitespace-nowrap shrink-0">
                              <Lock className="h-3 w-3" />
                              锚点锁定
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onToggleNodePin(day.day_index, node.node_id)}
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                node.is_pinned
                                  ? 'border-[#14532D] bg-[#ECFDF5] text-[#14532D]'
                                  : 'border-[#E7E2D8] text-[#78716C] hover:bg-[#F4F0E8]'
                              }`}
                            >
                              {node.is_pinned ? (
                                <>
                                  <Lock className="h-3 w-3" />
                                  锁定中
                                </>
                              ) : (
                                <>
                                  <Unlock className="h-3 w-3" />
                                  未锁
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 4. Traveler Preference Memory */}
          <section>
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-[#57534E]">
                <Sparkles className="h-3.5 w-3.5 text-[#14532D]" />
                常驻出行偏好记忆
              </h3>
              <button
                type="button"
                onClick={onResetMemories}
                className="text-[11px] text-[#78716C] hover:text-[#1C1917] underline cursor-pointer"
              >
                恢复默认偏好
              </button>
            </div>
            <div className="mt-3 divide-y divide-[#E7E2D8] rounded-xl border border-[#E7E2D8] bg-white px-4">
              {memories.map((m) => (
                <div key={m.id} className="py-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#1C1917]">{m.label}</span>
                    <span className="text-[11px] text-[#78716C]">{m.updated_at}</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
                    {m.content}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
};
