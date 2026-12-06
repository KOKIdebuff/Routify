import React, { useState } from 'react';
import { Calendar, ChevronDown, ChevronUp, Edit3, Plane, Building2, Users, Wallet } from 'lucide-react';
import {
  CardActionPayload,
  ConstraintsLedger,
  EmbeddedCard,
  HotelTier,
  PrebookedAnchors,
} from '../../types/routify';

interface TripParamCardProps {
  card: EmbeddedCard;
  sessionId: string;
  onSubmit: (action: CardActionPayload, ledger: ConstraintsLedger) => void | Promise<void>;
  onReopen: (cardId: string) => void;
}

const DIETARY_OPTIONS = ['不吃辣', '素食', '清真', '不吃海鲜'];
const HOTEL_TIERS: { value: HotelTier; label: string }[] = [
  { value: 'economy', label: '经济型' },
  { value: 'comfort', label: '舒适型' },
  { value: 'luxury', label: '奢华体验' },
];

export const TripParamCard: React.FC<TripParamCardProps> = ({
  card,
  sessionId,
  onSubmit,
  onReopen,
}) => {
  const data = card.trip_param;
  if (!data) return null;

  const init = data.submitted_ledger || data.initial_ledger;
  const initFlight = init.prebooked?.flight;
  const initHotel = init.prebooked?.hotel;

  const [origin, setOrigin] = useState(init.origin || '上海');
  const [destination, setDestination] = useState(init.destination || '北京');
  const [startDate, setStartDate] = useState(init.date_range?.[0] || '2026-10-01');
  const [endDate, setEndDate] = useState(init.date_range?.[1] || '2026-10-04');
  const [travelers, setTravelers] = useState(init.travelers || 2);
  const initialBudget = init.total_budget || 8000;
  const [budget, setBudget] = useState(initialBudget);
  const [budgetInput, setBudgetInput] = useState(String(initialBudget));
  const [dietary, setDietary] = useState<string[]>(init.dietary_restrictions || []);
  const [hotelTier, setHotelTier] = useState<HotelTier>(init.hotel_tier || 'comfort');

  const [showPrebooked, setShowPrebooked] = useState(
    Boolean(initFlight?.enabled || initHotel?.enabled)
  );
  const [flightEnabled, setFlightEnabled] = useState(Boolean(initFlight?.enabled));
  const [arrivalTime, setArrivalTime] = useState(initFlight?.arrival_time || '10:30');
  const [departureTime, setDepartureTime] = useState(initFlight?.departure_time || '17:30');
  const [flightCost, setFlightCost] = useState(
    initFlight?.cost !== undefined && initFlight.cost > 0 ? String(initFlight.cost) : ''
  );

  const [hotelEnabled, setHotelEnabled] = useState(Boolean(initHotel?.enabled));
  const [hotelDistrict, setHotelDistrict] = useState(initHotel?.district || '');
  const [hotelCost, setHotelCost] = useState(
    initHotel?.cost_total !== undefined && initHotel.cost_total > 0
      ? String(initHotel.cost_total)
      : ''
  );
  const [prebookedError, setPrebookedError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const toggleDietary = (tag: string) => {
    setDietary((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || card.status !== 'active') return;

    if (showPrebooked && !flightEnabled && !hotelEnabled) {
      setPrebookedError('请至少勾选「已订往返交通」或「已订住宿」，或收起此项');
      return;
    }
    if (showPrebooked && hotelEnabled && !hotelDistrict.trim()) {
      setPrebookedError('请填写已订酒店所在商圈（例如：前门附近）');
      return;
    }

    setPrebookedError(null);
    setSubmitting(true);

    const parsedFlightCost = flightCost.trim() ? Math.max(0, Number(flightCost)) : undefined;
    const parsedHotelCost = hotelCost.trim() ? Math.max(0, Number(hotelCost)) : undefined;

    const prebooked: PrebookedAnchors | undefined =
      showPrebooked && (flightEnabled || hotelEnabled)
        ? {
            flight: flightEnabled
              ? {
                  enabled: true,
                  arrival_time: arrivalTime || '10:30',
                  departure_time: departureTime || '17:30',
                  cost: Number.isFinite(parsedFlightCost) ? parsedFlightCost : undefined,
                }
              : undefined,
            hotel: hotelEnabled
              ? {
                  enabled: true,
                  district: hotelDistrict.trim(),
                  cost_total: Number.isFinite(parsedHotelCost) ? parsedHotelCost : undefined,
                }
              : undefined,
          }
        : undefined;

    const parsedBudget = Number(budgetInput);
    const normalizedBudget =
      budgetInput.trim() !== '' && Number.isFinite(parsedBudget) && parsedBudget > 0
        ? Math.max(500, Math.round(parsedBudget))
        : Math.max(500, budget);
    setBudget(normalizedBudget);
    setBudgetInput(String(normalizedBudget));

    const safeEnd = endDate < startDate ? startDate : endDate;
    const nextLedger: ConstraintsLedger = {
      ...init,
      origin: origin.trim() || '上海',
      destination: destination.trim() || '北京',
      date_range: [startDate, safeEnd],
      travelers,
      total_budget: normalizedBudget,
      dietary_restrictions: dietary,
      hotel_tier: hotelTier,
      prebooked,
    };

    try {
      await onSubmit(
        {
          action_id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          session_id: sessionId,
          card_id: card.card_id,
          card_type: 'trip_param',
          card_version: card.card_version,
          base_version: card.base_version,
          payload: { ...nextLedger },
        },
        nextLedger
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (card.status === 'invalidated') {
    return (
      <div className="mt-3 rounded-xl border border-[#E7E2D8] bg-[#F4F0E8]/70 px-5 py-3.5 opacity-65">
        <div className="flex items-center justify-between gap-4 text-sm text-[#78716C]">
          <span>
            出行参数卡 · {init.origin || '未指定'} → {init.destination || '未指定'}
          </span>
          <span className="text-xs font-medium whitespace-nowrap shrink-0">
            已失效 · {card.invalidated_reason || '已被新需求替代'}
          </span>
        </div>
      </div>
    );
  }

  if (card.status === 'submitted' && data.submitted_ledger) {
    const sub = data.submitted_ledger;
    const preFlight = sub.prebooked?.flight;
    const preHotel = sub.prebooked?.hotel;

    return (
      <div className="mt-3 rounded-xl border border-[#E7E2D8] bg-white px-5 py-3.5 transition-colors">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#1C1917]">
            <span className="font-semibold">
              {sub.origin} → {sub.destination}
            </span>
            <span className="text-[#A8A29E]" aria-hidden="true">·</span>
            <span className="font-mono text-xs text-[#57534E] tabular-nums">
              {sub.date_range?.[0]} 至 {sub.date_range?.[1]}
            </span>
            <span className="text-[#A8A29E]" aria-hidden="true">·</span>
            <span className="text-[#57534E] tabular-nums">{sub.travelers} 人</span>
            <span className="text-[#A8A29E]" aria-hidden="true">·</span>
            <span className="font-mono text-[#14532D] font-medium tabular-nums">
              预算 ¥{(sub.total_budget || 0).toLocaleString()}
            </span>
            {sub.dietary_restrictions.length > 0 && (
              <>
                <span className="text-[#A8A29E]" aria-hidden="true">·</span>
                <span className="text-[#57534E]">
                  {sub.dietary_restrictions.join('、')}
                </span>
              </>
            )}
            {preFlight?.enabled && (
              <>
                <span className="text-[#A8A29E]" aria-hidden="true">·</span>
                <span className="font-mono text-xs text-[#14532D] tabular-nums">
                  已订交通 {preFlight.arrival_time}/{preFlight.departure_time}
                </span>
              </>
            )}
            {preHotel?.enabled && preHotel.district && (
              <>
                <span className="text-[#A8A29E]" aria-hidden="true">·</span>
                <span className="text-xs text-[#14532D]">
                  已订住宿·{preHotel.district}
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => onReopen(card.card_id)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F4F0E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Edit3 className="h-3.5 w-3.5 text-[#57534E]" />
            修改
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3 rounded-xl border border-[#E7E2D8] bg-white p-6"
    >
      <div className="mb-5 flex items-baseline justify-between gap-4 border-b border-[#E7E2D8] pb-3.5">
        <h3 className="font-editorial text-lg font-medium text-[#1C1917]">
          确认出行需求与偏好
        </h3>
        <span className="text-xs text-[#78716C]">
          填写后即可为你定制每日行程
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-[#57534E]">
            出发城市
          </label>
          <input
            type="text"
            value={origin}
            onChange={(e) => setOrigin(e.target.value)}
            placeholder="例如：上海"
            className="w-full rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3.5 py-2 text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-[#57534E]">
            目的地城市
          </label>
          <input
            type="text"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder="例如：北京 / 京都 / 成都"
            className="w-full rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3.5 py-2 text-sm text-[#1C1917] focus:border-[#14532D] focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#57534E]">
            <Calendar className="h-3.5 w-3.5" />
            出发日期
          </label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3.5 py-2 font-mono text-sm text-[#1C1917] tabular-nums focus:border-[#14532D] focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#57534E]">
            <Calendar className="h-3.5 w-3.5" />
            返程日期
          </label>
          <input
            type="date"
            value={endDate}
            min={startDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3.5 py-2 font-mono text-sm text-[#1C1917] tabular-nums focus:border-[#14532D] focus:outline-none"
          />
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 border-t border-[#E7E2D8] pt-5 sm:grid-cols-2">
        <div>
          <label className="mb-2 flex items-center justify-between text-xs font-medium text-[#57534E]">
            <span className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5" />
              同行人数
            </span>
            <span className="font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
              {travelers} 人
            </span>
          </label>
          <div className="flex items-center gap-2">
            {[1, 2, 3, 4, 5].map((num) => (
              <button
                key={num}
                type="button"
                onClick={() => setTravelers(num)}
                className={`flex-1 rounded-lg border py-2 font-mono text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                  travelers === num
                    ? 'border-[#14532D] bg-[#14532D] text-white'
                    : 'border-[#E7E2D8] bg-[#FBF9F5] text-[#57534E] hover:bg-[#F4F0E8]'
                }`}
              >
                {num}人
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium text-[#57534E]">
            <label
              htmlFor={`budget-input-${card.card_id}`}
              className="flex items-center gap-1.5 whitespace-nowrap"
            >
              <Wallet className="h-3.5 w-3.5" />
              <span>总预算上限（含交通住宿）</span>
            </label>
            <div className="inline-flex items-center rounded-md border border-[#E7E2D8] bg-[#FBF9F5] px-2 py-0.5 focus-within:border-[#14532D] focus-within:bg-white transition-colors">
              <span className="font-mono text-xs font-medium text-[#78716C]">¥</span>
              <input
                id={`budget-input-${card.card_id}`}
                type="number"
                min={500}
                step={100}
                inputMode="numeric"
                aria-label="手动输入总预算金额"
                value={budgetInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setBudgetInput(raw);
                  const num = Number(raw);
                  if (raw.trim() !== '' && Number.isFinite(num) && num > 0) {
                    setBudget(Math.round(num));
                  }
                }}
                onBlur={() => {
                  const num = Number(budgetInput);
                  const clamped =
                    budgetInput.trim() !== '' && Number.isFinite(num) && num > 0
                      ? Math.max(500, Math.round(num))
                      : Math.max(500, budget);
                  setBudget(clamped);
                  setBudgetInput(String(clamped));
                }}
                className="w-20 bg-transparent pl-1 text-right font-mono text-sm font-semibold text-[#14532D] tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
            </div>
          </div>
          <input
            type="range"
            min={500}
            max={25000}
            step={500}
            aria-label="拖动调节总预算"
            value={Math.min(25000, Math.max(500, budget))}
            onChange={(e) => {
              const val = Number(e.target.value);
              setBudget(val);
              setBudgetInput(String(val));
            }}
            className="mt-2 h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[#E7E2D8] accent-[#14532D]"
          />
          <div className="mt-1 flex justify-between font-mono text-[11px] text-[#78716C] tabular-nums">
            <span>¥500</span>
            <span>¥12,000</span>
            <span>¥25,000</span>
          </div>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 border-t border-[#E7E2D8] pt-5 sm:grid-cols-2">
        <div>
          <span className="mb-2 block text-xs font-medium text-[#57534E]">
            饮食偏好与忌口
          </span>
          <div className="flex flex-wrap gap-2">
            {DIETARY_OPTIONS.map((tag) => {
              const active = dietary.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleDietary(tag)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#14532D] bg-[#ECFDF5] text-[#14532D]'
                      : 'border-[#E7E2D8] bg-[#FBF9F5] text-[#57534E] hover:bg-[#F4F0E8]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <span className="mb-2 block text-xs font-medium text-[#57534E]">
            期望住宿标准
          </span>
          <div className="flex gap-2">
            {HOTEL_TIERS.map((tier) => (
              <button
                key={tier.value}
                type="button"
                onClick={() => setHotelTier(tier.value)}
                className={`flex-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  hotelTier === tier.value
                    ? 'border-[#14532D] bg-[#ECFDF5] text-[#14532D]'
                    : 'border-[#E7E2D8] bg-[#FBF9F5] text-[#57534E] hover:bg-[#F4F0E8]'
                }`}
              >
                {tier.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Collapsible Prebooked Flight/Hotel Anchor Disclosure (collapsed by default) */}
      <div className="mt-5 border-t border-[#E7E2D8] pt-4">
        <button
          type="button"
          onClick={() => {
            setShowPrebooked((v) => !v);
            setPrebookedError(null);
          }}
          className="flex w-full items-center justify-between text-left text-xs font-medium text-[#57534E] hover:text-[#1C1917] transition-colors cursor-pointer"
        >
          <span>我已自行预订部分机酒</span>
          <span className="inline-flex items-center gap-1 text-[#14532D] whitespace-nowrap shrink-0">
            {showPrebooked ? (
              <>
                收起
                <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                展开填写
                <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </span>
        </button>

        {showPrebooked && (
          <div className="mt-4 divide-y divide-[#E7E2D8] border-t border-[#E7E2D8]">
            {/* Flight prebooked row */}
            <div className="py-3.5">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1C1917] cursor-pointer">
                <input
                  type="checkbox"
                  checked={flightEnabled}
                  onChange={(e) => {
                    setFlightEnabled(e.target.checked);
                    setPrebookedError(null);
                  }}
                  className="h-3.5 w-3.5 rounded border-[#D6CEBE] accent-[#14532D]"
                />
                <Plane className="h-3.5 w-3.5 text-[#14532D]" />
                <span>已订往返交通</span>
                <span className="font-normal text-[#78716C]">
                  · 将按抵达和返程时间安排首末日行程
                </span>
              </label>

              {flightEnabled && (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-[#78716C]">
                      首日抵达时间
                    </label>
                    <input
                      type="time"
                      value={arrivalTime}
                      onChange={(e) => setArrivalTime(e.target.value)}
                      className="w-full rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3 py-1.5 font-mono text-xs text-[#1C1917] tabular-nums focus:border-[#14532D] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[#78716C]">
                      末日返程时间
                    </label>
                    <input
                      type="time"
                      value={departureTime}
                      onChange={(e) => setDepartureTime(e.target.value)}
                      className="w-full rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3 py-1.5 font-mono text-xs text-[#1C1917] tabular-nums focus:border-[#14532D] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[#78716C]">
                      往返交通已花金额
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={flightCost}
                      onChange={(e) => setFlightCost(e.target.value)}
                      placeholder="已花金额（选填，留空则不占当前预算）"
                      className="w-full rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3 py-1.5 font-mono text-xs text-[#1C1917] tabular-nums placeholder:font-sans placeholder:text-[#A8A29E] focus:border-[#14532D] focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Hotel prebooked row */}
            <div className="pt-3.5">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1C1917] cursor-pointer">
                <input
                  type="checkbox"
                  checked={hotelEnabled}
                  onChange={(e) => {
                    setHotelEnabled(e.target.checked);
                    setPrebookedError(null);
                  }}
                  className="h-3.5 w-3.5 rounded border-[#D6CEBE] accent-[#14532D]"
                />
                <Building2 className="h-3.5 w-3.5 text-[#14532D]" />
                <span>已订住宿</span>
                <span className="font-normal text-[#78716C]">
                  · 将按入住商圈就近安排每日行程
                </span>
              </label>

              {hotelEnabled && (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-[#78716C]">
                      已订酒店所在商圈
                    </label>
                    <input
                      type="text"
                      value={hotelDistrict}
                      onChange={(e) => {
                        setHotelDistrict(e.target.value);
                        setPrebookedError(null);
                      }}
                      placeholder="例如：前门附近 / 京都站旁"
                      className="w-full rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3 py-1.5 text-xs text-[#1C1917] placeholder:text-[#A8A29E] focus:border-[#14532D] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[#78716C]">
                      住宿已花总金额
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={hotelCost}
                      onChange={(e) => setHotelCost(e.target.value)}
                      placeholder="已花金额（选填，留空则不占当前预算）"
                      className="w-full rounded-lg border border-[#E7E2D8] bg-[#FBF9F5] px-3 py-1.5 font-mono text-xs text-[#1C1917] tabular-nums placeholder:font-sans placeholder:text-[#A8A29E] focus:border-[#14532D] focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {prebookedError && (
              <p className="pt-2.5 text-xs text-[#B45309]">{prebookedError}</p>
            )}
          </div>
        )}
      </div>

      <div className="mt-6 flex items-center justify-end gap-3 border-t border-[#E7E2D8] pt-4">
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-[#14532D] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#166534] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {submitting ? '正在提交...' : '生成行程'}
        </button>
      </div>
    </form>
  );
};
