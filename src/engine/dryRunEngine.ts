import { DestinationCatalog } from '../data/travelCatalog';
import {
  ItineraryState,
  PendingDryRunPreview,
  VerifierReport,
} from '../types/routify';
import {
  computeTripCostBreakdown,
  repairOrBlockItinerary,
  verifyItinerary,
} from './verifier';

export type DryRunEvaluationResult =
  | {
      kind: 'direct';
      nextState: ItineraryState;
      report: VerifierReport;
    }
  | {
      kind: 'dry_run';
      preview: PendingDryRunPreview;
    };

interface CollateralReplacement {
  dayIndex: number;
  oldTitle: string;
  newTitle: string;
  saved: number;
}

export function evaluateNodeEditDryRun(params: {
  beforeState: ItineraryState;
  draftState: ItineraryState;
  catalog: DestinationCatalog;
  cardId: string;
  targetDayIndex: number;
  targetNodeIdx: number;
  anchorNodeId: string;
  protectedNodeId: string;
  requestedTitle: string;
}): DryRunEvaluationResult {
  const {
    beforeState,
    draftState,
    catalog,
    cardId,
    targetDayIndex,
    targetNodeIdx,
    anchorNodeId,
    protectedNodeId,
    requestedTitle,
  } = params;

  const initialReport = verifyItinerary(draftState);
  const preRepairCosts = computeTripCostBreakdown(draftState);
  const totalBudget = draftState.constraints_ledger.total_budget || 0;
  const preRepairOverflow =
    totalBudget > 0 && preRepairCosts.totalCost > totalBudget
      ? preRepairCosts.totalCost - totalBudget
      : 0;

  if (initialReport.passed && preRepairOverflow === 0) {
    return {
      kind: 'direct',
      nextState: {
        ...draftState,
        last_verifier_result: initialReport,
      },
      report: initialReport,
    };
  }

  const { repairedState, report: finalReport, blockedData } = repairOrBlockItinerary(
    draftState,
    catalog,
    new Set([protectedNodeId])
  );

  const collateralReplacements: CollateralReplacement[] = [];
  let hasCrossDayShift = false;
  let targetWasReverted = false;

  for (let dIdx = 0; dIdx < repairedState.days.length; dIdx++) {
    const afterDay = repairedState.days[dIdx];
    const beforeDay = beforeState.days.find((d) => d.day_index === afterDay.day_index);
    if (!beforeDay) continue;

    for (let nIdx = 0; nIdx < afterDay.nodes.length; nIdx++) {
      const afterNode = afterDay.nodes[nIdx];
      const beforeNode = beforeDay.nodes[nIdx];
      if (!beforeNode) continue;

      const isUserTarget =
        afterDay.day_index === targetDayIndex && nIdx === targetNodeIdx;

      if (isUserTarget) {
        if (afterNode.title !== requestedTitle) {
          targetWasReverted = true;
        }
        continue;
      }

      if (beforeNode.title !== afterNode.title) {
        collateralReplacements.push({
          dayIndex: afterDay.day_index,
          oldTitle: beforeNode.title,
          newTitle: afterNode.title,
          saved: Math.max(0, beforeNode.cost - afterNode.cost),
        });
      } else if (
        afterDay.day_index !== targetDayIndex &&
        (beforeNode.start_time !== afterNode.start_time ||
          beforeNode.end_time !== afterNode.end_time)
      ) {
        hasCrossDayShift = true;
      }
    }
  }

  const hasBudgetIssue =
    preRepairOverflow > 0 ||
    initialReport.violations.some((v) => v.rule_type === 'budget');

  const needsDryRunConfirmation =
    hasBudgetIssue ||
    collateralReplacements.length > 0 ||
    hasCrossDayShift ||
    targetWasReverted ||
    Boolean(blockedData);

  if (!needsDryRunConfirmation && finalReport.passed) {
    return {
      kind: 'direct',
      nextState: repairedState,
      report: finalReport,
    };
  }

  const postRepairCosts = computeTripCostBreakdown(repairedState);
  const postRemaining = totalBudget - postRepairCosts.totalCost;

  let impactSummary = '';

  if (blockedData) {
    if (preRepairOverflow > 0) {
      impactSummary = `换成「${requestedTitle}」后总预算将超出 ¥${preRepairOverflow.toLocaleString()}，且其余未锁定安排已无足够降级空间；继续提交将进入方案协商，是否仍要调整？`;
    } else {
      impactSummary = `调整为「${requestedTitle}」后触发规则限制（${blockedData.conflict_title}），继续提交将进入方案协商，是否仍要调整？`;
    }
  } else {
    const leadClause =
      preRepairOverflow > 0
        ? `换成「${requestedTitle}」后总预算将超出 ¥${preRepairOverflow.toLocaleString()}`
        : `更换为「${requestedTitle}」后将触发行程联动调整`;

    const replacementClauses = collateralReplacements
      .slice(0, 2)
      .map(
        (c) =>
          `需同步将 Day ${c.dayIndex}「${c.oldTitle}」换为「${c.newTitle}」${
            c.saved > 0 ? `（省 ¥${c.saved.toLocaleString()}）` : ''
          }`
      );

    const clauses: string[] = [leadClause, ...replacementClauses];

    if (replacementClauses.length === 0 && hasCrossDayShift) {
      clauses.push('需同步微调相邻日期的时间窗口以通过全部 20 项校验');
    }

    if (totalBudget > 0) {
      if (postRemaining >= 0) {
        clauses.push(`调整后总预算剩余 ¥${postRemaining.toLocaleString()}`);
      } else {
        clauses.push(`调整后总预算仍超出 ¥${Math.abs(postRemaining).toLocaleString()}`);
      }
    }

    impactSummary = `${clauses.join('，')}，是否接受？`;
  }

  const commitSummary =
    collateralReplacements.length > 0
      ? collateralReplacements.length === 1
        ? `已将 Day ${targetDayIndex} 换成「${requestedTitle}」，并调整了 Day ${collateralReplacements[0].dayIndex} 的安排`
        : `已将 Day ${targetDayIndex} 换成「${requestedTitle}」，并连带调整了其余日期的安排`
      : `已为你调整 Day ${targetDayIndex} 安排`;

  return {
    kind: 'dry_run',
    preview: {
      preview_id: `dry-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      card_id: cardId,
      day_index: targetDayIndex,
      node_id: anchorNodeId,
      requested_title: requestedTitle,
      impact_summary: impactSummary,
      commit_summary: commitSummary,
      proposed_state: repairedState,
      proposed_report: finalReport,
      blocked_data: blockedData,
    },
  };
}
