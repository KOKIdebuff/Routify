import React, { useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2 } from 'lucide-react';
import {
  BlockedResolutionAction,
  CardActionPayload,
  EmbeddedCard,
} from '../../types/routify';

interface BlockedResolutionCardProps {
  card: EmbeddedCard;
  sessionId: string;
  onResolve: (action: CardActionPayload, resolution: BlockedResolutionAction) => void | Promise<void>;
}

export const BlockedResolutionCard: React.FC<BlockedResolutionCardProps> = ({
  card,
  sessionId,
  onResolve,
}) => {
  const data = card.blocked_resolve;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (!data) return null;

  if (card.status === 'invalidated') {
    return (
      <div className="mt-3 rounded-xl border border-[#E7E2D8] bg-[#F4F0E8]/70 px-5 py-3.5 opacity-65">
        <div className="flex items-center justify-between text-xs text-[#78716C]">
          <span>行程调整提醒 · {data.conflict_title}</span>
          <span>已失效 · {card.invalidated_reason || '已被新输入替代'}</span>
        </div>
      </div>
    );
  }

  const handleSelect = async (res: BlockedResolutionAction) => {
    if (card.status !== 'active' || selectedId) return;
    setSelectedId(res.id);
    try {
      await onResolve(
        {
          action_id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          session_id: sessionId,
          card_id: card.card_id,
          card_type: 'blocked_resolve',
          card_version: card.card_version,
          base_version: card.base_version,
          payload: { resolution_id: res.id },
        },
        res
      );
    } finally {
      setSelectedId(null);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2]/75 p-6">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" />
        <div className="flex-1">
          <h3 className="font-editorial text-lg font-medium text-[#7F1D1D]">
            {data.conflict_title}
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#7F1D1D]/90">
            {data.conflict_reason.replace(
              '由于该节点已被锁定或当期行程天数有限，无法在不调整日期或解锁的情况下直接通行。',
              '因为您指定一定要去这里，或者这天刚好赶上闭馆，您可以顺延一天出发，或改去当天正常开放的景点。'
            )}
          </p>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {data.resolutions.map((res) => {
              const isChosen = selectedId === res.id;
              const isDisabled = card.status !== 'active' || selectedId !== null;
              return (
                <button
                  key={res.id}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => handleSelect(res)}
                  className={`flex flex-col justify-between rounded-lg border p-4 text-left transition-colors cursor-pointer ${
                    isChosen
                      ? 'border-[#14532D] bg-[#ECFDF5]'
                      : card.status === 'submitted'
                        ? 'border-[#E7E2D8] bg-white/60 opacity-60'
                        : 'border-[#E7E2D8] bg-white hover:border-[#14532D] hover:bg-[#FBF9F5]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#1C1917]">
                      {res.label}
                    </span>
                    {isChosen ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#14532D]" />
                    ) : (
                      <ArrowRight className="h-4 w-4 shrink-0 text-[#78716C]" />
                    )}
                  </div>
                  <span className="mt-1.5 text-xs leading-relaxed text-[#57534E]">
                    {res.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
