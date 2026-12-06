import { CatalogSpot, DestinationCatalog } from '../data/travelCatalog';
import {
  ConstraintsLedger,
  DayPlan,
  ItineraryNode,
  OptionItem,
} from '../types/routify';
import { computeTripCostBreakdown, isSpotDietaryCompliant, spotToNode } from './verifier';

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function enumerateDates(dateRange?: [string, string]): { date: string; weekday_num: number; weekday_label: string }[] {
  const startStr = dateRange?.[0] || '2026-10-01';
  const endStr = dateRange?.[1] || '2026-10-04';
  const start = new Date(`${startStr}T00:00:00`);
  const end = new Date(`${endStr}T00:00:00`);
  const result: { date: string; weekday_num: number; weekday_label: string }[] = [];
  const cur = new Date(start);
  let guard = 0;
  while (cur <= end && guard < 10) {
    const wd = cur.getDay();
    result.push({
      date: cur.toISOString().slice(0, 10),
      weekday_num: wd,
      weekday_label: WEEKDAY_LABELS[wd],
    });
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  if (result.length === 0) {
    const wd = start.getDay();
    result.push({
      date: startStr,
      weekday_num: wd,
      weekday_label: WEEKDAY_LABELS[wd],
    });
  }
  return result;
}

export function buildInitialDays(
  ledger: ConstraintsLedger,
  catalog: DestinationCatalog,
  selectedOption?: OptionItem
): DayPlan[] {
  const dateInfos = enumerateDates(ledger.date_range);
  const travelers = Math.max(1, ledger.travelers || 2);
  const restrictions = ledger.dietary_restrictions || [];
  const isCompact = ledger.pace === 'compact';

  const usedSightIds = new Set<string>();
  const diningCompliant = catalog.dining.filter((d) => isSpotDietaryCompliant(d, restrictions));
  const diningPool = diningCompliant.length > 0 ? diningCompliant : catalog.dining;

  const prebookedFlightCost = ledger.prebooked?.flight?.enabled ? (ledger.prebooked.flight.cost ?? 0) : 0;
  const prebookedHotelCost = ledger.prebooked?.hotel?.enabled ? (ledger.prebooked.hotel.cost_total ?? 0) : 0;
  const committedPkgCost = prebookedFlightCost + prebookedHotelCost + (selectedOption?.total_price ?? 0);
  const remainingAfterPkg = (ledger.total_budget || 8000) - committedPkgCost;
  const perPersonDayAllowance = remainingAfterPkg / (Math.max(1, dateInfos.length) * travelers);
  const isTightBudget = Boolean(
    ledger.total_budget && (ledger.total_budget <= 1500 || perPersonDayAllowance < 260)
  );

  const sightCandidatesPool = isTightBudget
    ? [...catalog.sights].sort((a, b) => a.base_cost_per_person - b.base_cost_per_person)
    : catalog.sights;

  const pickDining = (slot: 'lunch' | 'dinner', dayIdx: number): CatalogSpot => {
    const slotMatches = diningPool.filter((d) => d.meal_slot === slot);
    const basePool = slotMatches.length > 0 ? slotMatches : diningPool;
    if (isTightBudget) {
      const sorted = [...basePool].sort((a, b) => a.base_cost_per_person - b.base_cost_per_person);
      const maxMealPerPerson = Math.max(45, perPersonDayAllowance * 0.36);
      const affordable = sorted.filter((d) => d.base_cost_per_person <= maxMealPerPerson);
      const tightPool = affordable.length > 0 ? affordable : sorted.slice(0, 1);
      return tightPool[dayIdx % tightPool.length];
    }
    return basePool[dayIdx % basePool.length];
  };

  const hasForbiddenRule = ledger.custom_hard_rules.some((r) => r.includes('故宫'));
  const prebookedFlight = ledger.prebooked?.flight?.enabled ? ledger.prebooked.flight : undefined;
  const prebookedHotel = ledger.prebooked?.hotel?.enabled ? ledger.prebooked.hotel : undefined;
  const arrivalTime = prebookedFlight?.arrival_time || selectedOption?.arrival_time || '09:30';
  const departureTime = prebookedFlight?.departure_time || selectedOption?.departure_time || '17:30';
  const hotelDistrictLabel =
    prebookedHotel?.district?.trim() || (selectedOption?.hotel_summary ? '已选酒店商圈' : '交通枢纽');

  return dateInfos.map((info, idx) => {
    const dayIndex = idx + 1;
    const isFirst = dayIndex === 1;
    const isLast = dayIndex === dateInfos.length;
    const nodes: ItineraryNode[] = [];

    // Pinned arrival anchor on Day 1 when flight is prebooked or selected via option card
    if (isFirst && (prebookedFlight || selectedOption?.flight_summary)) {
      nodes.push({
        node_id: `anchor-arrival-d1`,
        title: prebookedFlight ? '已自订抵达交通' : '去程交通抵达',
        category: 'flight',
        district: hotelDistrictLabel,
        start_time: arrivalTime,
        end_time: arrivalTime,
        transit_minutes: 0,
        cost: 0,
        description: prebookedHotel
          ? `落地后前往「${prebookedHotel.district}」寄存行李或办理入住，预留 60 分钟接驳缓冲。`
          : '抵达目的地交通枢纽，预留至少 60 分钟进城接驳缓冲。',
        is_pinned: true,
      });
    }

    const earliestActivityStartM = isFirst
      ? Math.max(toMinutes('09:00'), toMinutes(arrivalTime) + 60)
      : toMinutes('09:00');
    const latestActivityEndM = isLast
      ? Math.min(toMinutes('17:00'), toMinutes(departureTime) - 90)
      : toMinutes('21:30');

    // Pick morning sight if enough room before lunch
    let morningSight: CatalogSpot | undefined;
    if (earliestActivityStartM < toMinutes('11:30')) {
      if (isFirst && hasForbiddenRule) {
        morningSight = sightCandidatesPool.find((s) => s.id.includes('forbidden'));
      }
      if (!morningSight) {
        morningSight =
          sightCandidatesPool.find(
            (s) =>
              !usedSightIds.has(s.id) &&
              !(s.closed_weekdays?.includes(info.weekday_num))
          ) || sightCandidatesPool.find((s) => !usedSightIds.has(s.id));
      }
    }

    let cursorEnd = earliestActivityStartM;

    if (morningSight) {
      usedSightIds.add(morningSight.id);
      const dur = isFirst ? 105 : 150;
      const startM = isFirst ? earliestActivityStartM : toMinutes(morningSight.default_start);
      const endM = Math.min(latestActivityEndM, startM + dur);
      if (endM - startM >= 45) {
        const isForcedPin = isFirst && hasForbiddenRule && morningSight.id.includes('forbidden');
        nodes.push(
          spotToNode(
            morningSight,
            travelers,
            dayIndex,
            fromMinutes(startM),
            fromMinutes(endM),
            isFirst ? 35 : 20,
            isForcedPin
          )
        );
        cursorEnd = endM;
      }
    }

    // Lunch (respect arrival buffer and departure buffer)
    const lunchStartM = Math.max(toMinutes('12:15'), cursorEnd + 15);
    const lunchEndM = lunchStartM + 75;
    if (lunchStartM <= toMinutes('14:15') && lunchEndM <= latestActivityEndM) {
      const lunch = pickDining('lunch', idx);
      nodes.push(
        spotToNode(
          lunch,
          travelers,
          dayIndex,
          fromMinutes(lunchStartM),
          fromMinutes(lunchEndM),
          15,
          false
        )
      );
      cursorEnd = lunchEndM;
    }

    // Afternoon sight
    const afternoonStartM = Math.max(toMinutes('14:15'), cursorEnd + 25);
    const afternoonEndM = Math.min(latestActivityEndM, afternoonStartM + 135);
    if (afternoonEndM - afternoonStartM >= 60) {
      const afternoonSight =
        sightCandidatesPool.find(
          (s) =>
            !usedSightIds.has(s.id) &&
            !(s.closed_weekdays?.includes(info.weekday_num))
        ) ||
        (isCompact ? sightCandidatesPool.find((s) => !usedSightIds.has(s.id)) : undefined);

      if (afternoonSight) {
        usedSightIds.add(afternoonSight.id);
        nodes.push(
          spotToNode(
            afternoonSight,
            travelers,
            dayIndex,
            fromMinutes(afternoonStartM),
            fromMinutes(afternoonEndM),
            25,
            false
          )
        );
        cursorEnd = afternoonEndM;
      }
    }

    // Dinner (skip on last day to respect 90-min airport/station departure buffer)
    if (!isLast) {
      const dinnerStartM = Math.max(toMinutes('18:00'), cursorEnd + 20);
      const dinner = pickDining('dinner', idx + 1);
      nodes.push(
        spotToNode(
          dinner,
          travelers,
          dayIndex,
          fromMinutes(dinnerStartM),
          fromMinutes(dinnerStartM + 90),
          20,
          false
        )
      );
    }

    // Pinned departure anchor on final Day
    if (isLast && (prebookedFlight || selectedOption?.flight_summary)) {
      nodes.push({
        node_id: `anchor-departure-d${dayIndex}`,
        title: prebookedFlight ? '已自订返程交通' : '返程交通出发',
        category: 'flight',
        district: hotelDistrictLabel,
        start_time: departureTime,
        end_time: departureTime,
        transit_minutes: 45,
        cost: 0,
        description: `预留至少 90 分钟从市区前往机场/车站办理值机或进站。`,
        is_pinned: true,
      });
    }

    const themePrefix = isFirst
      ? '抵达安顿与初探'
      : isLast
        ? '收官漫步与从容返程'
        : '深度风物与城市脉络';

    return {
      day_index: dayIndex,
      date: info.date,
      weekday_label: info.weekday_label,
      weekday_num: info.weekday_num,
      theme: `${catalog.city} · ${themePrefix}`,
      nodes,
    };
  });
}

export function findSwapCandidate(
  node: ItineraryNode,
  day: DayPlan,
  allDays: DayPlan[],
  catalog: DestinationCatalog,
  restrictions: string[],
  travelers: number,
  preferCheaper = false
): ItineraryNode | null {
  if (node.category === 'dining') {
    const candidates = catalog.dining
      .filter(
        (d) =>
          d.title !== node.title &&
          isSpotDietaryCompliant(d, restrictions)
      )
      .sort((a, b) =>
        preferCheaper ? a.base_cost_per_person - b.base_cost_per_person : 0
      );
    const chosen = candidates[0] || catalog.dining.find((d) => d.title !== node.title);
    if (!chosen) return null;
    return {
      ...spotToNode(
        chosen,
        travelers,
        day.day_index,
        node.start_time,
        node.end_time,
        node.transit_minutes,
        false
      ),
      is_just_updated: true,
    };
  }

  if (node.category === 'sight') {
    const usedTitles = new Set(allDays.flatMap((d) => d.nodes.map((n) => n.title)));
    const candidates = catalog.sights
      .filter(
        (s) =>
          s.title !== node.title &&
          !usedTitles.has(s.title) &&
          !(s.closed_weekdays?.includes(day.weekday_num))
      )
      .sort((a, b) =>
        preferCheaper ? a.base_cost_per_person - b.base_cost_per_person : 0
      );
    const chosen =
      candidates[0] ||
      catalog.sights.find(
        (s) => s.title !== node.title && !(s.closed_weekdays?.includes(day.weekday_num))
      );
    if (!chosen) return null;
    return {
      ...spotToNode(
        chosen,
        travelers,
        day.day_index,
        node.start_time,
        node.end_time,
        node.transit_minutes,
        false
      ),
      is_just_updated: true,
    };
  }

  return null;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function fromMinutes(totalMins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 55, totalMins));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function canReorderNode(
  nodes: ItineraryNode[],
  nodeId: string,
  direction: 'up' | 'down'
): boolean {
  const idx = nodes.findIndex((n) => n.node_id === nodeId);
  if (idx < 0 || nodes[idx].is_pinned) return false;
  const step = direction === 'up' ? -1 : 1;
  for (let i = idx + step; i >= 0 && i < nodes.length; i += step) {
    if (!nodes[i].is_pinned) return true;
  }
  return false;
}

export function reorderDayNodes(
  day: DayPlan,
  nodeId: string,
  direction: 'up' | 'down'
): DayPlan | null {
  const idx = day.nodes.findIndex((n) => n.node_id === nodeId);
  if (idx < 0 || day.nodes[idx].is_pinned) return null;

  const step = direction === 'up' ? -1 : 1;
  let targetIdx = -1;
  for (let i = idx + step; i >= 0 && i < day.nodes.length; i += step) {
    if (!day.nodes[i].is_pinned) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx < 0) return null;

  const nextNodes: ItineraryNode[] = day.nodes.map((n) => ({
    ...n,
    is_just_updated: false,
  }));

  const temp = nextNodes[idx];
  nextNodes[idx] = nextNodes[targetIdx];
  nextNodes[targetIdx] = temp;

  nextNodes[idx].is_just_updated = true;
  nextNodes[targetIdx].is_just_updated = true;

  const defaultDayStart = day.day_index === 1 ? toMinutes('10:30') : toMinutes('09:00');
  let cursorEnd = defaultDayStart;

  for (let i = 0; i < nextNodes.length; i++) {
    const node = nextNodes[i];
    const prev = i > 0 ? nextNodes[i - 1] : null;
    const computedTransit =
      node.category === 'flight'
        ? node.transit_minutes
        : i === 0
          ? day.day_index === 1
            ? 35
            : 20
          : prev?.category === 'flight'
            ? 60
            : prev && prev.district === node.district
              ? 15
              : 25;

    if (node.is_pinned) {
      node.transit_minutes = computedTransit;
      cursorEnd = toMinutes(node.end_time);
    } else {
      const origDuration = Math.max(
        45,
        toMinutes(node.end_time) - toMinutes(node.start_time)
      );
      node.transit_minutes = computedTransit;
      const newStart = i === 0 ? defaultDayStart : cursorEnd + computedTransit;
      const newEnd = newStart + origDuration;
      node.start_time = fromMinutes(newStart);
      node.end_time = fromMinutes(newEnd);
      cursorEnd = newEnd;
    }
  }

  return {
    ...day,
    nodes: nextNodes,
  };
}

const SUBURBAN_DISTRICTS = new Set([
  '怀柔北郊',
  '海淀西郊',
  '广汉北线',
  '岚山区',
  '近郊风景区',
  '成华北郊',
]);

function computeCandidateTransit(
  spotDistrict: string,
  prevDistrict: string | null,
  dayIndex: number
): number {
  const isSuburban = SUBURBAN_DISTRICTS.has(spotDistrict);
  if (!prevDistrict) {
    return dayIndex === 1 ? 35 : isSuburban ? 40 : 15;
  }
  if (prevDistrict === spotDistrict) {
    return 10;
  }
  return isSuburban ? 45 : 25;
}

export function getSwapCandidatesForNode(
  node: ItineraryNode,
  day: DayPlan,
  state: import('../types/routify').ItineraryState,
  catalog: DestinationCatalog
): import('../types/routify').SwapCandidateOption[] {
  const travelers = Math.max(1, state.constraints_ledger.travelers || 1);
  const restrictions = state.constraints_ledger.dietary_restrictions || [];
  const totalBudget = state.constraints_ledger.total_budget || 0;
  const packageCost = computeTripCostBreakdown(state).committedPackageCost;
  const usedTitles = new Set(state.days.flatMap((d) => d.nodes.map((n) => n.title)));

  const nodeIdx = day.nodes.findIndex((n) => n.node_id === node.node_id);
  const prevNode = nodeIdx > 0 ? day.nodes[nodeIdx - 1] : null;
  const nextNode = nodeIdx >= 0 && nodeIdx < day.nodes.length - 1 ? day.nodes[nodeIdx + 1] : null;

  const currentOtherCosts = state.days.reduce(
    (acc, d) =>
      acc +
      d.nodes.reduce(
        (s, n) => (n.node_id === node.node_id ? s : s + n.cost),
        0
      ),
    0
  );

  const rawPool: CatalogSpot[] =
    node.category === 'dining'
      ? catalog.dining.filter(
          (d) =>
            d.title !== node.title &&
            isSpotDietaryCompliant(d, restrictions)
        )
      : catalog.sights.filter(
          (s) =>
            s.title !== node.title &&
            !usedTitles.has(s.title) &&
            !(s.closed_weekdays?.includes(day.weekday_num))
        );

  const pool =
    rawPool.length > 0
      ? rawPool
      : node.category === 'sight'
        ? catalog.sights.filter(
            (s) => s.title !== node.title && !(s.closed_weekdays?.includes(day.weekday_num))
          )
        : catalog.dining.filter((d) => d.title !== node.title);

  const cleanOptions: import('../types/routify').SwapCandidateOption[] = [];
  const tradeoffOptions: import('../types/routify').SwapCandidateOption[] = [];

  for (const spot of pool) {
    const newTransit = computeCandidateTransit(
      spot.district,
      prevNode?.district || null,
      day.day_index
    );
    const transitDelta = newTransit - node.transit_minutes;

    const origDur = Math.max(45, toMinutes(node.end_time) - toMinutes(node.start_time));
    const spotNaturalDur = Math.max(
      45,
      toMinutes(spot.default_end) - toMinutes(spot.default_start)
    );
    const useDur = spot.category === 'dining' ? origDur : Math.max(origDur, Math.min(spotNaturalDur, origDur + 45));

    const newStartM = prevNode
      ? Math.max(toMinutes(node.start_time), toMinutes(prevNode.end_time) + newTransit)
      : toMinutes(node.start_time);
    const newEndM = newStartM + useDur;

    // Check open hours compatibility
    if (spot.open_hours) {
      const [o, c] = spot.open_hours;
      if (newStartM < toMinutes(o) || newEndM > toMinutes(c)) {
        continue;
      }
    }

    const causesShift =
      Boolean(nextNode && newEndM + (nextNode.district === spot.district ? 10 : 25) > toMinutes(nextNode.start_time) + 5) ||
      transitDelta >= 20;

    const candidateNode: ItineraryNode = {
      ...spotToNode(
        spot,
        travelers,
        day.day_index,
        fromMinutes(newStartM),
        fromMinutes(newEndM),
        newTransit,
        false
      ),
      is_just_updated: true,
    };

    const costDelta = candidateNode.cost - node.cost;
    const projectedTotal = packageCost + currentOtherCosts + candidateNode.cost;
    const budgetOver = totalBudget > 0 && projectedTotal > totalBudget ? projectedTotal - totalBudget : 0;

    let impactNote: string | undefined;
    if (budgetOver > 0 && causesShift) {
      impactNote = `超总预算 ¥${budgetOver.toLocaleString()} 且将顺延午后安排`;
    } else if (budgetOver > 0) {
      impactNote = `超总预算 ¥${budgetOver.toLocaleString()}`;
    } else if (causesShift && nextNode) {
      impactNote = '将顺延午后安排';
    }

    const opt: import('../types/routify').SwapCandidateOption = {
      candidate_id: `cand-${spot.id}`,
      spot_id: spot.id,
      node: candidateNode,
      cost_delta: costDelta,
      transit_delta: transitDelta,
      causes_shift: causesShift,
      has_budget_overrun: budgetOver > 0,
      impact_note: impactNote,
    };

    if (!opt.has_budget_overrun && !opt.causes_shift) {
      cleanOptions.push(opt);
    } else {
      tradeoffOptions.push(opt);
    }
  }

  // Prioritize fully compliant candidates, allow at most 1 with explicit shift/budget tradeoff note
  const result = cleanOptions.slice(0, 3);
  if (result.length < 3 && tradeoffOptions.length > 0) {
    result.push(tradeoffOptions[0]);
  }
  return result.slice(0, 3);
}

export function applyCandidateSwapToDay(
  day: DayPlan,
  nodeId: string,
  candidate: import('../types/routify').SwapCandidateOption
): DayPlan {
  const idx = day.nodes.findIndex((n) => n.node_id === nodeId);
  if (idx < 0) return day;

  const nextNodes: ItineraryNode[] = day.nodes.map((n, i) =>
    i === idx
      ? { ...candidate.node, is_just_updated: true }
      : { ...n, is_just_updated: false }
  );

  // If causes_shift or overlap, gently shift unlocked downstream nodes in the same day
  let cursorEnd = toMinutes(nextNodes[idx].end_time);
  for (let i = idx + 1; i < nextNodes.length; i++) {
    const cur = nextNodes[i];
    const prev = nextNodes[i - 1];
    const computedTransit = cur.category === 'flight' ? cur.transit_minutes : prev.district === cur.district ? 15 : 25;
    if (cur.is_pinned) {
      cur.transit_minutes = computedTransit;
      cursorEnd = Math.max(cursorEnd, toMinutes(cur.end_time));
    } else {
      const curStart = toMinutes(cur.start_time);
      const minStart = cursorEnd + computedTransit;
      cur.transit_minutes = computedTransit;
      if (minStart > curStart) {
        const dur = Math.max(45, toMinutes(cur.end_time) - curStart);
        cur.start_time = fromMinutes(minStart);
        cur.end_time = fromMinutes(minStart + dur);
        cur.is_just_updated = true;
        cursorEnd = minStart + dur;
      } else {
        cursorEnd = toMinutes(cur.end_time);
      }
    }
  }

  return {
    ...day,
    nodes: nextNodes,
  };
}
