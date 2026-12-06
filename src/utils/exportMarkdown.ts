import { computeTripCostBreakdown } from '../engine/verifier';
import { ItineraryNode, ItineraryState } from '../types/routify';

function formatNodeCategory(category: ItineraryNode['category']): string {
  if (category === 'flight') return '交通';
  if (category === 'dining') return '餐饮';
  if (category === 'hotel') return '住宿';
  return '游览';
}

export function formatItineraryMarkdown(state: ItineraryState): string {
  const { constraints_ledger: ledger, selected_option, days, last_verifier_result } = state;
  const destination = ledger.destination || '旅行';
  const dayCount = days.length;
  const costs = computeTripCostBreakdown(state);
  const totalBudget = ledger.total_budget || 0;
  const remaining = totalBudget - costs.totalCost;

  const lines: string[] = [];

  // Title & Overview
  lines.push(`# ${destination} ${dayCount > 0 ? `${dayCount}日` : ''}旅行计划`);
  lines.push('');

  const overviewParts: string[] = [];
  if (ledger.origin || ledger.destination) {
    overviewParts.push(`起止：${ledger.origin || '未指定'} → ${destination}`);
  }
  if (ledger.date_range) {
    overviewParts.push(`日期：${ledger.date_range[0]} 至 ${ledger.date_range[1]}`);
  }
  if (ledger.travelers) {
    overviewParts.push(`人数：${ledger.travelers} 人`);
  }
  if (totalBudget > 0) {
    overviewParts.push(`总预算：¥${totalBudget.toLocaleString()}`);
  }
  lines.push(`> ${overviewParts.join(' · ')}`);

  if (ledger.dietary_restrictions.length > 0) {
    lines.push(`> 饮食偏好：${ledger.dietary_restrictions.join('、')}`);
  }
  lines.push('');

  // Transport & Accommodation
  const preFlight = ledger.prebooked?.flight;
  const preHotel = ledger.prebooked?.hotel;
  const hasTransportOrHotel = Boolean(
    selected_option || preFlight?.enabled || (preHotel?.enabled && preHotel.district)
  );

  if (hasTransportOrHotel) {
    lines.push('## 交通与住宿安排');
    lines.push('');
    if (preFlight?.enabled) {
      const flightCostNote =
        preFlight.cost && preFlight.cost > 0
          ? `（已花 ¥${preFlight.cost.toLocaleString()}）`
          : '';
      lines.push(
        `- **自订往返交通**：${preFlight.arrival_time} 抵达 / ${preFlight.departure_time} 返程${flightCostNote}`
      );
    }
    if (preHotel?.enabled && preHotel.district) {
      const hotelCostNote =
        preHotel.cost_total && preHotel.cost_total > 0
          ? `（已花 ¥${preHotel.cost_total.toLocaleString()}）`
          : '';
      lines.push(`- **自订住宿**：${preHotel.district}${hotelCostNote}`);
    }
    if (selected_option) {
      lines.push(
        `- **选定方案**：${selected_option.title}（¥${selected_option.total_price.toLocaleString()}）`
      );
      if (selected_option.flight_summary) {
        lines.push(`  - 交通：${selected_option.flight_summary}`);
      }
      if (selected_option.hotel_summary) {
        lines.push(`  - 住宿：${selected_option.hotel_summary}`);
      }
    }
    lines.push('');
  }

  // Daily Timeline
  lines.push('## 每日行程时间轴');
  lines.push('');

  for (const day of days) {
    lines.push(`### Day ${day.day_index} · ${day.date}（${day.weekday_label}）${day.theme}`);
    lines.push('');

    const dayViolations = (last_verifier_result?.violations || []).filter(
      (v) => v.day_index === day.day_index
    );

    for (const node of day.nodes) {
      const cat = formatNodeCategory(node.category);
      const costText =
        node.category === 'flight'
          ? '已计入交通住宿'
          : node.cost === 0
            ? '免费'
            : `¥${node.cost.toLocaleString()}`;
      const transitText =
        node.transit_minutes > 0 ? ` · 通勤约 ${node.transit_minutes} 分钟` : '';
      const lockText = node.is_pinned ? ' · 已锁定' : '';

      lines.push(
        `- **${node.start_time}–${node.end_time} ${node.title}**（${cat} · ${node.district} · ${costText}${transitText}${lockText}）`
      );
      if (node.description) {
        lines.push(`  - ${node.description}`);
      }

      const nodeWarnings = dayViolations.filter((v) => v.node_id === node.node_id);
      for (const w of nodeWarnings) {
        lines.push(`  - 提醒：${w.detail}`);
      }
    }
    lines.push('');
  }

  // Cost Summary
  lines.push('## 花费明细汇总');
  lines.push('');
  lines.push(`- 交通与住宿：¥${costs.committedPackageCost.toLocaleString()}`);
  lines.push(`- 当地游览与餐饮：¥${costs.activityCost.toLocaleString()}`);
  lines.push(`- **预估总花费**：¥${costs.totalCost.toLocaleString()}`);
  if (totalBudget > 0) {
    const balanceNote =
      remaining >= 0
        ? `剩余 ¥${remaining.toLocaleString()}`
        : `超出预算 ¥${Math.abs(remaining).toLocaleString()}`;
    lines.push(`- 预算上限：¥${totalBudget.toLocaleString()}（${balanceNote}）`);
  }

  return lines.join('\n').trim() + '\n';
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback to execCommand below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
