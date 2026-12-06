import { CatalogSpot, DestinationCatalog, getOptionsForMode } from '../data/travelCatalog';
import {
  BlockedResolutionData,
  DayPlan,
  ItineraryNode,
  ItineraryState,
  VerifierReport,
  VerifierViolation,
} from '../types/routify';

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function addMinutes(hhmm: string, mins: number): string {
  const total = Math.max(0, Math.min(23 * 60 + 55, toMinutes(hhmm) + mins));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export interface TripCostBreakdown {
  prebookedFlightCost: number;
  prebookedHotelCost: number;
  selectedPackageCost: number;
  committedPackageCost: number;
  activityCost: number;
  totalCost: number;
  remainingBudgetAfterPrebooked: number;
}

export function computeTripCostBreakdown(state: ItineraryState): TripCostBreakdown {
  const prebooked = state.constraints_ledger.prebooked;
  const prebookedFlightCost = prebooked?.flight?.enabled ? (prebooked.flight.cost ?? 0) : 0;
  const prebookedHotelCost = prebooked?.hotel?.enabled ? (prebooked.hotel.cost_total ?? 0) : 0;
  const selectedPackageCost = state.selected_option ? state.selected_option.total_price : 0;
  const committedPackageCost = prebookedFlightCost + prebookedHotelCost + selectedPackageCost;
  const activityCost = state.days.reduce(
    (acc, d) => acc + d.nodes.reduce((s, n) => s + n.cost, 0),
    0
  );
  const totalBudget = state.constraints_ledger.total_budget || 0;
  return {
    prebookedFlightCost,
    prebookedHotelCost,
    selectedPackageCost,
    committedPackageCost,
    activityCost,
    totalCost: committedPackageCost + activityCost,
    remainingBudgetAfterPrebooked: totalBudget - prebookedFlightCost - prebookedHotelCost,
  };
}

export function verifyItinerary(state: ItineraryState): VerifierReport {
  const violations: VerifierViolation[] = [];
  const { constraints_ledger, days, selected_option } = state;
  const travelers = Math.max(1, constraints_ledger.travelers || 1);
  const totalBudget = constraints_ledger.total_budget || 0;
  const costs = computeTripCostBreakdown(state);
  const packageCost = costs.committedPackageCost;

  const flightArrivalTime = constraints_ledger.prebooked?.flight?.enabled
    ? constraints_ledger.prebooked.flight.arrival_time
    : selected_option?.arrival_time;
  const flightDepartureTime = constraints_ledger.prebooked?.flight?.enabled
    ? constraints_ledger.prebooked.flight.departure_time
    : selected_option?.departure_time;

  // Track which of the 20 rules are violated
  const violatedRules = new Set<string>();
  const addViolation = (v: VerifierViolation) => {
    violatedRules.add(v.rule_id);
    violations.push(v);
  };

  // R01-R05: Operating hours, closed weekdays, meal windows, day count
  const expectedDays = (() => {
    if (!constraints_ledger.date_range) return days.length;
    const [s, e] = constraints_ledger.date_range;
    const diff = Math.round(
      (new Date(e).getTime() - new Date(s).getTime()) / (1000 * 60 * 60 * 24)
    );
    return Math.max(1, diff + 1);
  })();

  if (days.length > 0 && days.length !== expectedDays) {
    addViolation({
      rule_id: 'R05',
      rule_type: 'hours',
      detail: `行程天数（${days.length} 天）与日期范围（${expectedDays} 天）不一致`,
    });
  }

  const seenSightTitles = new Set<string>();
  let totalActivityCost = 0;

  for (const day of days) {
    let dailyTransit = 0;
    let prevDistrict = '';
    let districtSwitches = 0;
    let dayCost = 0;

    for (let i = 0; i < day.nodes.length; i++) {
      const node = day.nodes[i];
      totalActivityCost += node.cost;
      dayCost += node.cost;
      dailyTransit += node.transit_minutes;

      if (prevDistrict && prevDistrict !== node.district) {
        districtSwitches += 1;
      }
      prevDistrict = node.district;

      // R01: Closed weekday check
      if (node.closed_weekdays && node.closed_weekdays.includes(day.weekday_num)) {
        addViolation({
          rule_id: 'R01',
          rule_type: 'hours',
          node_id: node.node_id,
          day_index: day.day_index,
          conflict_window: `${day.weekday_label} (${node.start_time}–${node.end_time})`,
          detail: `Day ${day.day_index}（${day.weekday_label}）「${node.title}」例行闭馆，无法安排参观`,
        });
      }

      // R02: Opening hours window
      if (node.open_hours) {
        const [openStr, closeStr] = node.open_hours;
        if (
          toMinutes(node.start_time) < toMinutes(openStr) ||
          toMinutes(node.end_time) > toMinutes(closeStr)
        ) {
          addViolation({
            rule_id: 'R02',
            rule_type: 'hours',
            node_id: node.node_id,
            day_index: day.day_index,
            conflict_window: `${node.start_time}–${node.end_time} vs ${openStr}–${closeStr}`,
            detail: `当前时段（${node.start_time}–${node.end_time}）已超出开放时间（${openStr}–${closeStr}），是否调回顺位或点击「换一个」？`,
          });
        }
      }

      // R03 & R04: Dining time windows
      if (node.category === 'dining') {
        const startM = toMinutes(node.start_time);
        const isLunchWindow = startM >= toMinutes('10:45') && startM <= toMinutes('14:30');
        const isDinnerWindow = startM >= toMinutes('16:45') && startM <= toMinutes('21:45');
        if (startM < toMinutes('15:00') && !isLunchWindow) {
          addViolation({
            rule_id: 'R03',
            rule_type: 'hours',
            node_id: node.node_id,
            day_index: day.day_index,
            detail: `当前时段（${node.start_time}）偏离常规午餐窗口（10:45–14:30），是否调整顺位或点击「换一个」？`,
          });
        }
        if (startM >= toMinutes('15:00') && !isDinnerWindow) {
          addViolation({
            rule_id: 'R04',
            rule_type: 'hours',
            node_id: node.node_id,
            day_index: day.day_index,
            detail: `当前时段（${node.start_time}）偏离常规午晚餐时段，是否调整顺位或点击「换一个」？`,
          });
        }
      }

      if (node.category === 'flight') {
        continue;
      }

      // R06: Arrival buffer on Day 1 (>= 60 min after actual arrival time or baseline)
      const firstActivityIdx = day.nodes.findIndex((n) => n.category !== 'flight');
      if (day.day_index === 1 && i === firstActivityIdx) {
        const minAllowed = flightArrivalTime ? toMinutes(flightArrivalTime) + 60 : toMinutes('08:30');
        if (toMinutes(node.start_time) < minAllowed) {
          addViolation({
            rule_id: 'R06',
            rule_type: 'transit',
            node_id: node.node_id,
            day_index: 1,
            detail: flightArrivalTime
              ? `首日首站（${node.start_time}）距抵达时间（${flightArrivalTime}）不足 60 分钟接驳缓冲`
              : '首日抵达后首站时间过早，未预留充足接驳缓冲（至少 60 分钟）',
          });
        }
      }

      // R07: Intra-day overlap & transit buffer (skip flight anchors governed by R06/R09)
      if (i > 0) {
        const prev = day.nodes[i - 1];
        if (
          prev.category !== 'flight' &&
          toMinutes(prev.end_time) + node.transit_minutes > toMinutes(node.start_time) + 5
        ) {
          addViolation({
            rule_id: 'R07',
            rule_type: 'transit',
            node_id: node.node_id,
            day_index: day.day_index,
            conflict_window: `${prev.end_time} + ${node.transit_minutes}m > ${node.start_time}`,
            detail: `与上一项「${prev.title}」之间接驳时间紧张（需约 ${node.transit_minutes} 分钟），建议微调顺位`,
          });
        }
      }

      // R09: Final day departure buffer (>= 90 min before departure time)
      const lastActivityIdx = (() => {
        for (let k = day.nodes.length - 1; k >= 0; k--) {
          if (day.nodes[k].category !== 'flight') return k;
        }
        return -1;
      })();
      if (day.day_index === days.length && i === lastActivityIdx) {
        const maxAllowed = flightDepartureTime
          ? toMinutes(flightDepartureTime) - 90
          : toMinutes('16:30');
        if (toMinutes(node.end_time) > maxAllowed) {
          addViolation({
            rule_id: 'R09',
            rule_type: 'transit',
            node_id: node.node_id,
            day_index: day.day_index,
            detail: flightDepartureTime
              ? `末站结束（${node.end_time}）距返程时间（${flightDepartureTime}）不足 90 分钟赶赴缓冲`
              : `返程日末站结束较晚（${node.end_time}），前往机场或车站缓冲不足 90 分钟`,
          });
        }
      }

      // R18: Dietary restrictions compliance
      if (node.category === 'dining' && constraints_ledger.dietary_restrictions.length > 0) {
        const tags = node.dietary_tags || [];
        for (const restrict of constraints_ledger.dietary_restrictions) {
          if (restrict.includes('辣') && tags.includes('spicy')) {
            addViolation({
              rule_id: 'R18',
              rule_type: 'constraint',
              node_id: node.node_id,
              day_index: day.day_index,
              detail: `Day ${day.day_index}「${node.title}」为重辣菜系，与“${restrict}”忌口冲突`,
            });
          }
          if (restrict.includes('素') && !tags.includes('vegetarian-friendly')) {
            addViolation({
              rule_id: 'R18',
              rule_type: 'constraint',
              node_id: node.node_id,
              day_index: day.day_index,
              detail: `Day ${day.day_index}「${node.title}」缺少纯素食选项，与“${restrict}”冲突`,
            });
          }
          if (restrict.includes('清真') && !tags.includes('halal-friendly')) {
            addViolation({
              rule_id: 'R18',
              rule_type: 'constraint',
              node_id: node.node_id,
              day_index: day.day_index,
              detail: `Day ${day.day_index}「${node.title}」不符合“${restrict}”饮食要求`,
            });
          }
          if (restrict.includes('海鲜') && tags.includes('seafood')) {
            addViolation({
              rule_id: 'R18',
              rule_type: 'constraint',
              node_id: node.node_id,
              day_index: day.day_index,
              detail: `Day ${day.day_index}「${node.title}」含海鲜主菜，与“${restrict}”冲突`,
            });
          }
        }
      }

      // R19: Duplicate sights across itinerary
      if (node.category === 'sight') {
        if (seenSightTitles.has(node.title)) {
          addViolation({
            rule_id: 'R19',
            rule_type: 'constraint',
            node_id: node.node_id,
            day_index: day.day_index,
            detail: `行程中重复安排了「${node.title}」`,
          });
        }
        seenSightTitles.add(node.title);
      }
    }

    // R08: Daily transit fatigue cap
    if (dailyTransit > 180) {
      addViolation({
        rule_id: 'R08',
        rule_type: 'transit',
        day_index: day.day_index,
        detail: `Day ${day.day_index} 累计市内通勤达 ${dailyTransit} 分钟，超出舒适上限`,
      });
    }

    // R10: Cross-district backtracking check
    if (districtSwitches > 4) {
      addViolation({
        rule_id: 'R10',
        rule_type: 'transit',
        day_index: day.day_index,
        detail: `Day ${day.day_index} 跨区域折返次数过多（${districtSwitches} 次）`,
      });
    }

    // R13: Per-day spend balance (only flag if total budget is tight)
    const remainingBudget = Math.max(0, totalBudget - packageCost);
    if (totalBudget > 0 && remainingBudget > 0 && dayCost > remainingBudget * 0.72 && days.length > 2) {
      addViolation({
        rule_id: 'R13',
        rule_type: 'budget',
        day_index: day.day_index,
        detail: `Day ${day.day_index} 单日消费占剩余预算比例过高`,
      });
    }
  }

  const totalCost = costs.totalCost;

  // R11: Total budget conservation (remaining_budget = total_budget - prebooked_flight - prebooked_hotel)
  if (totalBudget > 0 && totalCost > totalBudget) {
    addViolation({
      rule_id: 'R11',
      rule_type: 'budget',
      detail: `当前总花费 ¥${totalCost.toLocaleString()} 超出预算上限 ¥${totalBudget.toLocaleString()}（缺口 ¥${(totalCost - totalBudget).toLocaleString()}）`,
    });
  }

  // R12: Pinned/prebooked package alone exceeds budget
  if (totalBudget > 0 && packageCost > totalBudget) {
    addViolation({
      rule_id: 'R12',
      rule_type: 'budget',
      detail: `已选机酒费用（¥${packageCost.toLocaleString()}）已经超过了总预算 ¥${totalBudget.toLocaleString()}`,
    });
  }

  // R14: Minimum daily subsistence after package
  if (totalBudget > 0 && days.length > 0 && totalBudget - packageCost < days.length * travelers * 80) {
    addViolation({
      rule_id: 'R14',
      rule_type: 'budget',
      detail: `扣除机票和酒店费用后，每天剩下的预算不太够吃饭和市内交通`,
    });
  }

  // R17: Traveler headcount validity
  if (travelers < 1) {
    addViolation({
      rule_id: 'R17',
      rule_type: 'constraint',
      detail: '出行人数需至少为 1 人',
    });
  }

  // R20: Continuous hotel coverage (either selected option or prebooked hotel anchor)
  const hasHotelCoverage =
    Boolean(selected_option?.hotel_summary) ||
    Boolean(constraints_ledger.prebooked?.hotel?.enabled && constraints_ledger.prebooked.hotel.district.trim());
  if (days.length > 1 && !hasHotelCoverage) {
    addViolation({
      rule_id: 'R20',
      rule_type: 'constraint',
      detail: '多日行程缺少连续住宿保障方案',
    });
  }

  const totalRules = 20;
  const passedCount = Math.max(0, totalRules - violatedRules.size);

  return {
    passed: violations.length === 0,
    passed_count: passedCount,
    total_rules: totalRules,
    violations,
  };
}

export function spotToNode(
  spot: CatalogSpot,
  travelers: number,
  dayIndex: number,
  customStart?: string,
  customEnd?: string,
  transit = 20,
  isPinned = false
): ItineraryNode {
  return {
    node_id: `${spot.id}-d${dayIndex}-${Math.random().toString(36).slice(2, 6)}`,
    title: spot.title,
    category: spot.category,
    district: spot.district,
    start_time: customStart || spot.default_start,
    end_time: customEnd || spot.default_end,
    open_hours: spot.open_hours,
    closed_weekdays: spot.closed_weekdays,
    transit_minutes: transit,
    cost: spot.base_cost_per_person * travelers,
    dietary_tags: spot.dietary_tags,
    description: spot.description,
    is_pinned: isPinned,
  };
}

export function isSpotDietaryCompliant(spot: CatalogSpot, restrictions: string[]): boolean {
  if (!restrictions.length) return true;
  const tags = spot.dietary_tags || [];
  for (const r of restrictions) {
    if (r.includes('辣') && tags.includes('spicy')) return false;
    if (r.includes('素') && !tags.includes('vegetarian-friendly')) return false;
    if (r.includes('清真') && !tags.includes('halal-friendly')) return false;
    if (r.includes('海鲜') && tags.includes('seafood')) return false;
  }
  return true;
}

export function repairOrBlockItinerary(
  state: ItineraryState,
  catalog: DestinationCatalog,
  protectedNodeIds?: Set<string>
): {
  repairedState: ItineraryState;
  report: VerifierReport;
  blockedData?: BlockedResolutionData;
} {
  let working: ItineraryState = JSON.parse(JSON.stringify(state));
  const travelers = Math.max(1, working.constraints_ledger.travelers || 1);
  const restrictions = working.constraints_ledger.dietary_restrictions || [];

  // Up to 8 deterministic local repair rounds (respecting is_pinned strictly!)
  for (let round = 0; round < 8; round++) {
    const report = verifyItinerary(working);
    if (report.passed) {
      working.last_verifier_result = report;
      return { repairedState: working, report };
    }

    let madeChange = false;

    for (const v of report.violations) {
      // Fix R01 closed weekday on unpinned sight: swap with open sight or swap between days
      if (v.rule_id === 'R01' && v.day_index && v.node_id) {
        const day = working.days.find((d) => d.day_index === v.day_index);
        const nodeIdx = day?.nodes.findIndex((n) => n.node_id === v.node_id) ?? -1;
        if (day && nodeIdx >= 0) {
          const targetNode = day.nodes[nodeIdx];
          if (!targetNode.is_pinned) {
            // Try swapping with an unpinned sight on another day where both are open
            let swapped = false;
            for (const otherDay of working.days) {
              if (otherDay.day_index === day.day_index) continue;
              if (targetNode.closed_weekdays?.includes(otherDay.weekday_num)) continue;
              const otherIdx = otherDay.nodes.findIndex(
                (n) =>
                  n.category === 'sight' &&
                  !n.is_pinned &&
                  !(n.closed_weekdays?.includes(day.weekday_num))
              );
              if (otherIdx >= 0) {
                const otherNode = otherDay.nodes[otherIdx];
                otherDay.nodes[otherIdx] = {
                  ...targetNode,
                  start_time: otherNode.start_time,
                  end_time: otherNode.end_time,
                  is_just_updated: true,
                };
                day.nodes[nodeIdx] = {
                  ...otherNode,
                  start_time: targetNode.start_time,
                  end_time: targetNode.end_time,
                  is_just_updated: true,
                };
                swapped = true;
                madeChange = true;
                break;
              }
            }
            if (!swapped) {
              const usedTitles = new Set(
                working.days.flatMap((d) => d.nodes.map((n) => n.title))
              );
              const alt = catalog.sights.find(
                (s) =>
                  !usedTitles.has(s.title) &&
                  !(s.closed_weekdays?.includes(day.weekday_num))
              );
              if (alt) {
                day.nodes[nodeIdx] = {
                  ...spotToNode(
                    alt,
                    travelers,
                    day.day_index,
                    targetNode.start_time,
                    targetNode.end_time,
                    targetNode.transit_minutes,
                    false
                  ),
                  is_just_updated: true,
                };
                madeChange = true;
              }
            }
          }
        }
      }

      // Fix R18 dietary restriction on unpinned dining node
      if (v.rule_id === 'R18' && v.day_index && v.node_id) {
        const day = working.days.find((d) => d.day_index === v.day_index);
        const nodeIdx = day?.nodes.findIndex((n) => n.node_id === v.node_id) ?? -1;
        if (day && nodeIdx >= 0 && !day.nodes[nodeIdx].is_pinned) {
          const old = day.nodes[nodeIdx];
          const compliant = catalog.dining.find((d) =>
            isSpotDietaryCompliant(d, restrictions)
          );
          if (compliant) {
            day.nodes[nodeIdx] = {
              ...spotToNode(
                compliant,
                travelers,
                day.day_index,
                old.start_time,
                old.end_time,
                old.transit_minutes,
                false
              ),
              is_just_updated: true,
            };
            madeChange = true;
          }
        }
      }

      // Fix R07 overlap
      if (v.rule_id === 'R07' && v.day_index && v.node_id) {
        const day = working.days.find((d) => d.day_index === v.day_index);
        const nodeIdx = day?.nodes.findIndex((n) => n.node_id === v.node_id) ?? -1;
        if (day && nodeIdx > 0 && !day.nodes[nodeIdx].is_pinned) {
          const prev = day.nodes[nodeIdx - 1];
          const cur = day.nodes[nodeIdx];
          const duration = Math.max(45, toMinutes(cur.end_time) - toMinutes(cur.start_time));
          const newStart = addMinutes(prev.end_time, cur.transit_minutes);
          const newEnd = addMinutes(newStart, duration);
          cur.start_time = newStart;
          cur.end_time = newEnd;
          cur.is_just_updated = true;
          madeChange = true;
        }
      }

      // Fix R11 budget deficit by replacing highest-savings unpinned dining/sight (preferring unprotected nodes)
      if (v.rule_id === 'R11') {
        const usedTitles = new Set(working.days.flatMap((d) => d.nodes.map((n) => n.title)));
        const candidates: {
          day: DayPlan;
          idx: number;
          node: ItineraryNode;
          replacement: CatalogSpot;
          savings: number;
          isProtected: boolean;
        }[] = [];

        for (const d of working.days) {
          for (let idx = 0; idx < d.nodes.length; idx++) {
            const n = d.nodes[idx];
            if (n.is_pinned || n.cost <= 0) continue;
            const isProtected = Boolean(protectedNodeIds?.has(n.node_id));

            if (n.category === 'sight') {
              const cheaperSight = catalog.sights
                .filter(
                  (s) =>
                    s.base_cost_per_person * travelers < n.cost &&
                    !usedTitles.has(s.title) &&
                    !(s.closed_weekdays?.includes(d.weekday_num))
                )
                .sort((a, b) => a.base_cost_per_person - b.base_cost_per_person)[0];
              if (cheaperSight) {
                candidates.push({
                  day: d,
                  idx,
                  node: n,
                  replacement: cheaperSight,
                  savings: n.cost - cheaperSight.base_cost_per_person * travelers,
                  isProtected,
                });
              }
            } else if (n.category === 'dining') {
              const cheaperDining = catalog.dining
                .filter(
                  (din) =>
                    din.title !== n.title &&
                    din.base_cost_per_person * travelers < n.cost &&
                    isSpotDietaryCompliant(din, restrictions)
                )
                .sort((a, b) => a.base_cost_per_person - b.base_cost_per_person)[0];
              if (cheaperDining) {
                candidates.push({
                  day: d,
                  idx,
                  node: n,
                  replacement: cheaperDining,
                  savings: n.cost - cheaperDining.base_cost_per_person * travelers,
                  isProtected,
                });
              }
            }
          }
        }

        // Prefer unprotected nodes (so we don't revert the user's freshly chosen node), sorted by savings desc
        const unprotected = candidates.filter((c) => !c.isProtected);
        const pool = unprotected.length > 0 ? unprotected : candidates;
        pool.sort((a, b) => b.savings - a.savings);

        const best = pool[0];
        if (best) {
          const { day, idx, node, replacement } = best;
          day.nodes[idx] = {
            ...spotToNode(
              replacement,
              travelers,
              day.day_index,
              node.start_time,
              node.end_time,
              node.transit_minutes,
              false
            ),
            is_just_updated: true,
          };
          madeChange = true;
        }
      }
    }

    if (!madeChange) break;
  }

  const finalReport = verifyItinerary(working);
  working.last_verifier_result = finalReport;

  if (finalReport.passed) {
    return { repairedState: working, report: finalReport };
  }

  // Construct actionable BLOCKED resolution data
  const primary = finalReport.violations[0];
  const finalCosts = computeTripCostBreakdown(working);
  const totalCost = finalCosts.totalCost;
  const budget = working.constraints_ledger.total_budget || 0;
  const deficit = Math.max(200, totalCost - budget);

  let blockedData: BlockedResolutionData;

  if (primary.rule_id === 'R01') {
    blockedData = {
      conflict_title: '核心场馆闭馆日冲突',
      conflict_reason: `${primary.detail}。因为您指定一定要去这里，或者这天刚好赶上闭馆，您可以顺延一天出发，或改去当天正常开放的景点。`,
      rule_id: 'R01',
      resolutions: [
        {
          id: 'res-shift-day',
          label: '自动避开闭馆日顺延参观',
          description: '将闭馆日期的参观自动调整至行程中可开放日期（或顺延出发日 1 天）',
          patch_type: 'shift_closed_day',
        },
        {
          id: 'res-unpin-replace',
          label: '替换为当日开放的精选景点',
          description: '保留原定日期不变，由助手替换为同区域当天正常开放的文化景点',
          patch_type: 'unpin_conflict',
          patch_value: primary.node_id,
        },
      ],
    };
  } else if (primary.rule_id === 'R11' || primary.rule_id === 'R12' || primary.rule_id === 'R14') {
    const suggestedBudget =
      totalCost <= 2000
        ? Math.ceil((totalCost + 200) / 200) * 200
        : Math.ceil((totalCost + 400) / 500) * 500;
    const activeMode = working.selected_option?.mode || 'bundle';
    const ecoOption = getOptionsForMode(
      catalog,
      activeMode,
      working.constraints_ledger.prebooked,
      working.constraints_ledger
    )[0];
    const canDowngrade =
      working.selected_option && ecoOption && ecoOption.total_price < working.selected_option.total_price;
    blockedData = {
      conflict_title: `总预算存在约 ¥${deficit.toLocaleString()} 缺口`,
      conflict_reason: `${primary.detail}。目前的机票、酒店或已选好的必去项目占了大部分预算，剩下的钱不够安排其余几天的吃饭和游玩。`,
      rule_id: primary.rule_id,
      resolutions: [
        {
          id: 'res-raise-budget',
          label: `将总预算调整至 ¥${suggestedBudget.toLocaleString()}`,
          description: '保留您心仪的当前机酒与景点安排，顺畅完成全天校验',
          patch_type: 'increase_budget',
          patch_value: suggestedBudget,
        },
        canDowngrade
          ? {
              id: 'res-downgrade-pkg',
              label: `改选经济型方案（¥${ecoOption.total_price.toLocaleString()}）`,
              description: `切换为「${ecoOption.title}」，腾出预算用于当地美食与门票`,
              patch_type: 'downgrade_package',
              patch_value: ecoOption.id,
            }
          : {
              id: 'res-unpin-costly',
              label: '精简部分高价收费项目',
              description: '将部分高票价景点替换为城市免费公园或历史街区漫步',
              patch_type: 'unpin_conflict',
              patch_value: primary.node_id,
            },
      ],
    };
  } else if (primary.rule_id === 'R18') {
    blockedData = {
      conflict_title: '饮食忌口与锁定餐厅冲突',
      conflict_reason: `${primary.detail}，和您之前提到的饮食忌口不太合适。`,
      rule_id: 'R18',
      resolutions: [
        {
          id: 'res-replace-diet',
          label: '替换为符合忌口的本地口碑餐厅',
          description: '自动换为严格匹配您饮食要求的同区域餐厅',
          patch_type: 'unpin_conflict',
          patch_value: primary.node_id,
        },
        {
          id: 'res-relax-diet',
          label: '保留该餐厅（到店备注免辣/忌口）',
          description: '放宽此条饮食限制，提示门店单独定制清淡口味',
          patch_type: 'relax_dietary',
        },
      ],
    };
  } else {
    const suggestedBudget = Math.ceil((Math.max(totalCost, budget) + 1000) / 500) * 500;
    blockedData = {
      conflict_title: '行程时间窗或约束冲突',
      conflict_reason: `${primary.detail}，稍微调整一下时间安排或预算上限就能排开了。`,
      rule_id: primary.rule_id,
      resolutions: [
        {
          id: 'res-auto-relax',
          label: '自动优化当日时间窗与节点顺序',
          description: '允许助手微调非核心节点时间与顺序以通过全部校验',
          patch_type: 'unpin_conflict',
          patch_value: primary.node_id,
        },
        {
          id: 'res-raise-budget-fallback',
          label: `适当放宽总预算至 ¥${suggestedBudget.toLocaleString()}`,
          description: '增加调度余量并重新生成平衡行程',
          patch_type: 'increase_budget',
          patch_value: suggestedBudget,
        },
      ],
    };
  }

  return { repairedState: working, report: finalReport, blockedData };
}
