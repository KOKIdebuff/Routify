import React, { useState } from 'react';
import { Lock, Plane, Building2, Check } from 'lucide-react';
import { CardActionPayload, EmbeddedCard, OptionItem } from '../../types/routify';

interface OptionCompareCardProps {
  card: EmbeddedCard;
  sessionId: string;
  onSelect: (action: CardActionPayload, option: OptionItem) => void | Promise<void>;
}

export const OptionCompareCard: React.FC<OptionCompareCardProps> = ({
  card,
  sessionId,
  onSelect,
}) => {
  const data = card.option_compare;
  const [processingId, setProcessingId] = useState<string | null>(null);
  if (!data) return null;

  const mode = data.mode || 'bundle';
  const isDayTripOnly = mode === 'bundle' && data.options.every((o) => !o.hotel_summary);
  const modeTitle =
    mode === 'hotel_only'
      ? `${data.destination} · 住宿方案比选`
      : mode === 'flight_only' || isDayTripOnly
        ? `${data.destination} · 往返交通方案比选`
        : `${data.destination} · 往返交通与住宿方案比选`;
  const priceLabel =
    mode === 'hotel_only'
      ? '住宿总价'
      : mode === 'flight_only' || isDayTripOnly
        ? '往返交通总价'
        : '往返含住总价';

  if (card.status === 'invalidated') {
    return (
      <div className="mt-3 rounded-xl border border-[#E7E2D8] bg-[#F4F0E8]/70 px-5 py-3.5 opacity-65">
        <div className="flex items-center justify-between text-xs text-[#78716C]">
          <span>{modeTitle}</span>
          <span>已失效 · {card.invalidated_reason || '已被新需求替代'}</span>
        </div>
      </div>
    );
  }

  const handleLock = async (option: OptionItem) => {
    if (card.status !== 'active' || processingId) return;
    setProcessingId(option.id);
    try {
      await onSelect(
        {
          action_id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          session_id: sessionId,
          card_id: card.card_id,
          card_type: 'option_compare',
          card_version: card.card_version,
          base_version: card.base_version,
          payload: { option_id: option.id },
        },
        option
      );
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-[#E7E2D8] bg-white">
      <div className="border-b border-[#E7E2D8] px-6 py-4">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="font-editorial text-lg font-medium text-[#1C1917]">
            {modeTitle}
          </h3>
          <span className="text-xs text-[#78716C] whitespace-nowrap shrink-0">
            选定后将锁定，局部微调不改写
          </span>
        </div>
      </div>

      {data.locked_context_note && (
        <div className="flex items-center gap-2 border-b border-[#E7E2D8] bg-[#FBF9F5] px-6 py-2.5 text-xs text-[#14532D]">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>{data.locked_context_note}</span>
        </div>
      )}

      <div className="divide-y divide-[#E7E2D8]">
        {data.options.map((opt) => {
          const isSelected = data.selected_option_id === opt.id;
          const isBusy = processingId === opt.id;
          const isDisabled = card.status !== 'active' || processingId !== null;

          return (
            <div
              key={opt.id}
              className={`px-6 py-5 transition-colors ${
                isSelected ? 'bg-[#ECFDF5]/60' : 'bg-white'
              }`}
            >
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                    <h4 className="text-base font-semibold text-[#1C1917]">
                      {opt.title}
                    </h4>
                    <span className="text-xs text-[#78716C]">{opt.subtitle}</span>
                  </div>

                  <div className="space-y-1 text-sm text-[#57534E]">
                    {mode !== 'hotel_only' && opt.flight_summary && (
                      <p className="flex items-start gap-2">
                        <Plane className="mt-0.5 h-4 w-4 shrink-0 text-[#78716C]" />
                        <span>{opt.flight_summary}</span>
                      </p>
                    )}
                    {mode !== 'flight_only' && opt.hotel_summary && (
                      <p className="flex items-start gap-2">
                        <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-[#78716C]" />
                        <span>{opt.hotel_summary}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-xs text-[#78716C]">
                    <span className="font-medium text-[#14532D]">{opt.match_reason}</span>
                    {opt.highlights.map((h) => (
                      <React.Fragment key={h}>
                        <span aria-hidden="true">·</span>
                        <span>{h}</span>
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-between gap-4 sm:flex-col sm:items-end">
                  <div className="text-left sm:text-right">
                    <div className="font-mono text-xl font-semibold text-[#1C1917] tabular-nums">
                      ¥{opt.total_price.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-[#78716C]">{priceLabel}</div>
                  </div>

                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() => handleLock(opt)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isSelected
                        ? 'bg-[#14532D] text-white'
                        : card.status === 'submitted'
                          ? 'border border-[#E7E2D8] bg-[#FBF9F5] text-[#A8A29E] cursor-not-allowed'
                          : 'bg-[#14532D] text-white hover:bg-[#166534] disabled:opacity-60'
                    }`}
                  >
                    {isSelected ? (
                      <>
                        <Lock className="h-3.5 w-3.5" />
                        已锁定
                      </>
                    ) : isBusy ? (
                      '锁定中...'
                    ) : (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        选定并锁定
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
