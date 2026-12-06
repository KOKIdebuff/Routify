import React, { useState } from 'react';
import { CheckCircle2, Info } from 'lucide-react';
import { CardActionPayload, ConflictOption, EmbeddedCard } from '../../types/routify';

interface ConflictConfirmCardProps {
  card: EmbeddedCard;
  sessionId: string;
  onResolve: (
    action: CardActionPayload,
    option: ConflictOption,
    slotKey: string,
    conflictId: string
  ) => void | Promise<void>;
}

export const ConflictConfirmCard: React.FC<ConflictConfirmCardProps> = ({
  card,
  sessionId,
  onResolve,
}) => {
  const data = card.conflict_confirm;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (!data) return null;

  const isDisabled = card.status !== 'active' || selectedId !== null;

  const handlePick = async (option: ConflictOption) => {
    if (isDisabled) return;
    setSelectedId(option.id);
    try {
      await onResolve(
        {
          action_id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          session_id: sessionId,
          card_id: card.card_id,
          card_type: 'conflict_confirm',
          card_version: card.card_version,
          base_version: card.base_version,
          payload: { selected_option_id: option.id },
        },
        option,
        data.slot_key,
        data.conflict_id
      );
    } finally {
      setSelectedId(null);
    }
  };

  if (card.status === 'invalidated') {
    return (
      <div className="mt-3 rounded-xl border border-[#E7E2D8] bg-[#F4F0E8]/70 px-5 py-3.5 opacity-65">
        <div className="flex items-center justify-between text-xs text-[#78716C]">
          <span>偏好确认 · {data.summary}</span>
          <span>已失效 · {card.invalidated_reason || '已被新输入替代'}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-3 rounded-xl border border-[#F59E0B]/35 bg-[#FEF3C7]/45 p-5">
      <div className="flex items-start gap-2.5">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
        <div className="flex-1">
          <div className="space-y-1.5 text-sm text-[#1C1917]">
            <p className="text-[#57534E]">
              <span className="font-medium text-[#78350F]">过往习惯：</span>
              {data.memory_content}
            </p>
            <p className="text-[#1C1917]">
              <span className="font-medium text-[#78350F]">本次提到：</span>
              {data.current_request}
            </p>
          </div>

          <div className="mt-4 flex flex-wrap gap-2.5">
            {data.options.map((opt) => {
              const chosen = selectedId === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => handlePick(opt)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    chosen
                      ? 'border-[#14532D] bg-[#14532D] text-white'
                      : card.status === 'submitted'
                        ? 'border-[#E7E2D8] bg-white/60 text-[#78716C]'
                        : 'border-[#D97706]/40 bg-white text-[#1C1917] hover:border-[#14532D] hover:bg-[#ECFDF5] hover:text-[#14532D]'
                  }`}
                >
                  {chosen && <CheckCircle2 className="h-3.5 w-3.5" />}
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
