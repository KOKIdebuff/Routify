import type { DraftRecord } from '../db/drafts';
import { isDraftEmpty } from './helpers';
import type { TripDraftSummary } from '../../src/types/routify';

export function deriveDraftSummary(record: DraftRecord): TripDraftSummary {
  const { state, messages } = record;
  const ledger = state.constraints_ledger;
  const empty = isDraftEmpty(state, messages);
  let title = '新旅程规划';

  if (ledger.destination) {
    title = `${ledger.origin ? `${ledger.origin} → ` : ''}${ledger.destination}${
      state.days.length > 0 ? ` · ${state.days.length} 日` : ''
    }`;
  } else {
    const firstUserMessage = messages.find((message) => message.role === 'user')?.text.trim();
    if (firstUserMessage) {
      title =
        firstUserMessage.length > 16
          ? `${firstUserMessage.slice(0, 16)}…`
          : firstUserMessage;
    }
  }

  const subParts: string[] = [];
  if (ledger.date_range) {
    subParts.push(
      `${ledger.date_range[0].slice(5)} 至 ${ledger.date_range[1].slice(5)}`
    );
  }
  if (ledger.total_budget) {
    subParts.push(`预算 ¥${ledger.total_budget.toLocaleString()}`);
  }
  const subtitle = subParts.length > 0 ? subParts.join(' · ') : '待补充行程信息';

  const statusLabel =
    state.days.length > 0 && state.status === 'READY'
      ? '已生成'
      : state.status === 'BLOCKED'
        ? '待调整'
        : empty
          ? '新草稿'
          : '规划中';

  return {
    id: record.id,
    title,
    subtitle,
    status_label: statusLabel,
    updated_at: record.updatedAt,
    is_empty: empty,
  };
}

export function buildDraftSummaries(
  records: DraftRecord[],
  activeDraftId: string
): TripDraftSummary[] {
  return records
    .filter(
      (record) =>
        record.id === activeDraftId || !isDraftEmpty(record.state, record.messages)
    )
    .map(deriveDraftSummary)
    .sort((a, b) => b.updated_at - a.updated_at);
}
