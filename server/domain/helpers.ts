import { randomUUID } from 'node:crypto';
import type { ConstraintsLedger, ItineraryState } from '../../src/types/routify';

export function newId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

export function deepClone<T>(value: T): T {
  return structuredClone(value);
}

export function makeInitialState(draftId: string): ItineraryState {
  return {
    session_id: draftId,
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

export function isDraftEmpty(state: ItineraryState, messages: unknown[]): boolean {
  return (
    messages.length === 0 &&
    !state.constraints_ledger.destination &&
    state.days.length === 0
  );
}

export function buildPrebookedSummary(ledger: ConstraintsLedger): string | undefined {
  const parts: string[] = [];
  if (ledger.prebooked?.flight?.enabled) {
    const flight = ledger.prebooked.flight;
    const costPart =
      flight.cost && flight.cost > 0 ? `（已付 ¥${flight.cost.toLocaleString()}）` : '';
    parts.push(
      `已自订往返交通 ${flight.arrival_time} 抵 / ${flight.departure_time} 返${costPart}`
    );
  }
  if (ledger.prebooked?.hotel?.enabled && ledger.prebooked.hotel.district.trim()) {
    const hotel = ledger.prebooked.hotel;
    const costPart =
      hotel.cost_total && hotel.cost_total > 0
        ? `（已付 ¥${hotel.cost_total.toLocaleString()}）`
        : '';
    parts.push(`已自订住宿·${hotel.district.trim()}${costPart}`);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export function getDayTimePeriodLabel(hhmm: string): string {
  const hour = Number(hhmm.split(':')[0] || 12);
  if (hour < 11) return '上午';
  if (hour < 14) return '午间';
  if (hour < 17) return '下午';
  return '晚间';
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
