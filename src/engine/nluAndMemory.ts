import {
  ConflictPromptData,
  ConstraintsLedger,
  ItineraryState,
  MemoryAtom,
} from '../types/routify';

const KNOWN_CITIES = ['北京', '京都', '成都', '上海', '杭州', '西安', '东京', '广州', '深圳', '南京', '重庆', '厦门'];

export function computeDateRange(daysCount: number, startHint?: string): [string, string] {
  // Choose deterministic anchor dates so demos like "国庆" or "周一故宫" behave predictably
  let start = new Date('2026-10-01T00:00:00');
  if (startHint === 'monday') {
    // 2026-10-05 is Monday
    start = new Date('2026-10-05T00:00:00');
  } else if (startHint === 'next_week') {
    // Next Tuesday so a 4-5 day trip hits Wed/Thu cleanly without Monday unless long
    start = new Date('2026-12-08T00:00:00'); // Tuesday
  } else if (startHint === 'weekend') {
    start = new Date('2026-12-12T00:00:00'); // Saturday
  }
  const end = new Date(start);
  end.setDate(start.getDate() + Math.max(1, daysCount) - 1);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return [fmt(start), fmt(end)];
}

export function getMissingFields(ledger: ConstraintsLedger): string[] {
  const missing: string[] = [];
  if (!ledger.origin) missing.push('origin');
  if (!ledger.destination) missing.push('destination');
  if (!ledger.date_range) missing.push('date_range');
  if (!ledger.travelers) missing.push('travelers');
  if (!ledger.total_budget) missing.push('total_budget');
  return missing;
}

export interface ParsedIntentResult {
  patch: Partial<ConstraintsLedger>;
  days_count?: number;
  intent:
    | 'new_trip'
    | 'update_constraints'
    | 'swap_node'
    | 'change_budget'
    | 'extend_days'
    | 'clarify';
  requested_day?: number;
  swap_category?: 'dining' | 'sight';
  wants_hotpot_or_spicy?: boolean;
}

export function parseUserTravelInput(
  rawText: string,
  currentLedger: ConstraintsLedger
): ParsedIntentResult {
  const text = rawText.trim();
  const patch: Partial<ConstraintsLedger> = {};

  // 1. Detect destination & origin ("从上海去北京", "北京4天", etc.)
  const fromMatch = text.match(/从([\u4e00-\u9fa5]{2,4})(?:出发)?(?:去|到|飞|往)([\u4e00-\u9fa5]{2,4})/);
  if (fromMatch) {
    patch.origin = fromMatch[1];
    patch.destination = fromMatch[2];
  } else {
    for (const city of KNOWN_CITIES) {
      if (text.includes(`去${city}`) || text.includes(`到${city}`) || text.includes(`${city}玩`) || text.includes(`${city}游`) || text.startsWith(city)) {
        patch.destination = city;
        break;
      }
    }
    if (!patch.destination) {
      for (const city of KNOWN_CITIES) {
        if (text.includes(city)) {
          patch.destination = city;
          break;
        }
      }
    }
    for (const city of KNOWN_CITIES) {
      if (text.includes(`从${city}`) || text.includes(`${city}出发`)) {
        patch.origin = city;
        break;
      }
    }
  }

  // 2. Detect days count
  let daysCount: number | undefined;
  const dayMatch = text.match(/(\d+)\s*[天日]/);
  const cnDayMap: Record<string, number> = { 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7 };
  if (dayMatch) {
    daysCount = Math.min(7, Math.max(1, parseInt(dayMatch[1], 10)));
  } else {
    for (const [k, v] of Object.entries(cnDayMap)) {
      if (text.includes(`${k}天`) || text.includes(`${k}日`)) {
        daysCount = v;
        break;
      }
    }
  }
  if (!daysCount && text.includes('周末')) {
    daysCount = 3;
  }

  // Date range hints
  if (daysCount) {
    let hint: string | undefined;
    if (text.includes('周一') || text.includes('星期一')) hint = 'monday';
    else if (text.includes('下周')) hint = 'next_week';
    else if (text.includes('周末')) hint = 'weekend';
    patch.date_range = computeDateRange(daysCount, hint);
  } else if (text.includes('国庆')) {
    patch.date_range = computeDateRange(4);
  }

  // 3. Detect travelers
  const numTravelersMatch = text.match(/(\d+)\s*(?:个人|人|位)/);
  if (numTravelersMatch) {
    patch.travelers = Math.min(10, Math.max(1, parseInt(numTravelersMatch[1], 10)));
  } else if (text.includes('带父母') || text.includes('一家三口') || text.includes('带爸妈')) {
    patch.travelers = 3;
  } else if (text.includes('情侣') || text.includes('两个人') || text.includes('夫妻') || text.includes('两人')) {
    patch.travelers = 2;
  } else if (text.includes('一个人') || text.includes('独行')) {
    patch.travelers = 1;
  }

  // 4. Detect budget
  const budgetMatch = text.match(
    /(?:预算(?:为|在|约|大概|是)?|花费(?:为|在)?|控制在|不超过|最多|调[高整]到|加到)\s*[¥￥]?\s*(\d{3,6})/
  );
  const underBudgetMatch = text.match(/(\d{3,6})\s*(?:元|块)?\s*(?:以下|以内|之内)/);
  const kMatch = text.match(/(?:预算|花费)?\s*(\d+(?:\.\d+)?)\s*[kK千]/);
  const wMatch = text.match(/(?:预算|花费)?\s*(\d+(?:\.\d+)?)\s*[wW万]/);
  if (budgetMatch) {
    patch.total_budget = parseInt(budgetMatch[1], 10);
  } else if (underBudgetMatch) {
    patch.total_budget = parseInt(underBudgetMatch[1], 10);
  } else if (wMatch) {
    patch.total_budget = Math.round(parseFloat(wMatch[1]) * 10000);
  } else if (kMatch) {
    patch.total_budget = Math.round(parseFloat(kMatch[1]) * 1000);
  }

  // 5. Dietary restrictions
  const dietary = [...(currentLedger.dietary_restrictions || [])];
  const addDiet = (tag: string) => {
    if (!dietary.includes(tag)) dietary.push(tag);
  };
  if (text.includes('不吃辣') || text.includes('不要辣') || text.includes('清淡') || text.includes('免辣')) {
    addDiet('不吃辣');
  }
  if (text.includes('素食') || text.includes('吃素')) {
    addDiet('素食');
  }
  if (text.includes('清真')) {
    addDiet('清真');
  }
  if (text.includes('不吃海鲜') || text.includes('海鲜过敏')) {
    addDiet('不吃海鲜');
  }
  if (dietary.length !== (currentLedger.dietary_restrictions || []).length) {
    patch.dietary_restrictions = dietary;
  }

  // 6. Hotel tier & pace
  if (text.includes('舒适') || text.includes('四星') || text.includes('五星') || text.includes('住好点') || text.includes('品质酒店') || text.includes('精品酒店')) {
    patch.hotel_tier = text.includes('五星') || text.includes('奢华') ? 'luxury' : 'comfort';
  } else if (
    text.includes('经济') ||
    text.includes('省钱') ||
    text.includes('便宜') ||
    text.includes('青旅') ||
    text.includes('穷游') ||
    text.includes('硬座') ||
    text.includes('短途') ||
    text.includes('预算紧张')
  ) {
    patch.hotel_tier = 'economy';
  }

  if (text.includes('特种兵') || text.includes('紧凑') || text.includes('多逛')) {
    patch.pace = 'compact';
  } else if (text.includes('慢节奏') || text.includes('轻松') || text.includes('带父母') || text.includes('不赶')) {
    patch.pace = 'relaxed';
  }

  // 7. Custom hard rules
  const customRules = [...(currentLedger.custom_hard_rules || [])];
  const addRule = (r: string) => {
    if (!customRules.includes(r)) customRules.push(r);
  };
  if (text.includes('住京都站')) addRule('住宿靠近京都站');
  if (text.includes('避开周三')) addRule('避开周三闭馆场馆');
  if (text.includes('故宫')) addRule('必含故宫博物院');
  if (text.includes('熊猫')) addRule('必含大熊猫基地早场');
  if (text.includes('无障碍') || text.includes('少走路')) addRule('减少长距离爬坡与步行');
  if (customRules.length !== (currentLedger.custom_hard_rules || []).length) {
    patch.custom_hard_rules = customRules;
  }

  // 8. Intent classification
  let intent: ParsedIntentResult['intent'] = 'new_trip';
  let requestedDay: number | undefined;
  const dayIdxMatch = text.match(/(?:第\s*(\d+)|Day\s*(\d+))\s*天?/i);
  if (dayIdxMatch) {
    requestedDay = parseInt(dayIdxMatch[1] || dayIdxMatch[2], 10);
  }

  if (text.includes('换') && (text.includes('餐厅') || text.includes('吃') || text.includes('美食') || text.includes('馆子'))) {
    intent = 'swap_node';
    return {
      patch,
      days_count: daysCount,
      intent,
      requested_day: requestedDay,
      swap_category: 'dining',
      wants_hotpot_or_spicy: text.includes('火锅') || text.includes('辣'),
    };
  }
  if (text.includes('换') && (text.includes('景点') || text.includes('安排') || text.includes('地方'))) {
    intent = 'swap_node';
    return {
      patch,
      days_count: daysCount,
      intent,
      requested_day: requestedDay,
      swap_category: 'sight',
    };
  }
  if (text.includes('加一天') || text.includes('多玩一天')) {
    intent = 'extend_days';
    return { patch, days_count: daysCount, intent };
  }
  if (patch.total_budget && !patch.destination && currentLedger.destination) {
    intent = 'change_budget';
    return { patch, days_count: daysCount, intent };
  }
  if (patch.destination && currentLedger.destination && patch.destination !== currentLedger.destination) {
    intent = 'new_trip';
  } else if (Object.keys(patch).length > 0 && currentLedger.destination) {
    intent = 'update_constraints';
  }

  return {
    patch,
    days_count: daysCount,
    intent,
    requested_day: requestedDay,
    wants_hotpot_or_spicy: text.includes('火锅') || text.includes('辣'),
  };
}

export function recallAndDetectConflicts(
  ledger: ConstraintsLedger,
  memories: MemoryAtom[],
  resolvedConflicts: string[]
): ConflictPromptData | null {
  const activeMemories = memories.filter(
    (m) =>
      m.status === 'active' &&
      (m.scope === 'global' || (ledger.destination && m.scope === `dest:${ledger.destination}`))
  );

  // 1. Hotel tier conflict: memory prefers economy, user asked for comfort/luxury (skip if hotel already prebooked)
  const hotelMem = activeMemories.find((m) => m.slot_key === 'hotel_tier');
  if (
    !ledger.prebooked?.hotel?.enabled &&
    hotelMem &&
    hotelMem.value === 'economy' &&
    (ledger.hotel_tier === 'comfort' || ledger.hotel_tier === 'luxury') &&
    !resolvedConflicts.includes('conflict-hotel-tier')
  ) {
    return {
      conflict_id: 'conflict-hotel-tier',
      slot_key: 'hotel_tier',
      summary: '检测到与您过往住宿偏好的差异，确认一下本次出行倾向：',
      memory_content: hotelMem.content,
      current_request: ledger.hotel_tier === 'luxury' ? '本次倾向高端品质酒店' : '本次倾向舒适/精品酒店',
      options: [
        {
          id: 'opt-keep-comfort',
          label: '本次住舒适型（¥550+/晚）',
          apply_patch: { hotel_tier: ledger.hotel_tier },
          memory_action: 'keep_new',
        },
        {
          id: 'opt-keep-eco',
          label: '按习惯选经济型（≤¥450/晚）',
          apply_patch: { hotel_tier: 'economy' },
          memory_action: 'keep_memory',
        },
      ],
    };
  }

  // 2. Pace conflict: memory prefers relaxed, user asked for compact
  const paceMem = activeMemories.find((m) => m.slot_key === 'pace');
  if (
    paceMem &&
    paceMem.value === 'relaxed' &&
    ledger.pace === 'compact' &&
    !resolvedConflicts.includes('conflict-pace')
  ) {
    return {
      conflict_id: 'conflict-pace',
      slot_key: 'pace',
      summary: '注意到您平时偏好舒缓不赶早的节奏，这次是否按紧凑打卡安排？',
      memory_content: paceMem.content,
      current_request: '本次希望紧凑打卡更多景点',
      options: [
        {
          id: 'opt-compact',
          label: '本次紧凑充实安排',
          apply_patch: { pace: 'compact' },
          memory_action: 'keep_new',
        },
        {
          id: 'opt-relaxed',
          label: '维持每日 2–3 点慢节奏',
          apply_patch: { pace: 'relaxed' },
          memory_action: 'keep_memory',
        },
      ],
    };
  }

  return null;
}

export function consolidateMemoryFromState(
  state: ItineraryState,
  memories: MemoryAtom[]
): MemoryAtom[] {
  const next = [...memories];
  const ledger = state.constraints_ledger;
  const now = new Date().toISOString().slice(0, 10);

  if (ledger.dietary_restrictions.length > 0) {
    const idx = next.findIndex((m) => m.slot_key === 'dietary');
    const dietText = `餐饮严格遵守：${ledger.dietary_restrictions.join('、')}`;
    if (idx >= 0) {
      next[idx] = {
        ...next[idx],
        content: dietText,
        value: ledger.dietary_restrictions[0],
        confidence: Math.min(0.98, next[idx].confidence + 0.04),
        updated_at: now,
      };
    } else {
      next.push({
        id: `mem-diet-${Date.now()}`,
        user_id: 'traveler-01',
        memory_type: 'semantic',
        scope: 'global',
        slot_key: 'dietary',
        label: '饮食忌口记忆',
        content: dietText,
        value: ledger.dietary_restrictions[0],
        confidence: 0.92,
        status: 'active',
        updated_at: now,
      });
    }
  }

  if (state.selected_option) {
    const tier = state.selected_option.hotel_tier;
    const idx = next.findIndex((m) => m.slot_key === 'hotel_tier');
    if (idx >= 0 && ledger.destination) {
      // Narrow scope for new choice without clobbering global unless confirmed
      const scopedId = `mem-dest-hotel-${ledger.destination}`;
      const existingScoped = next.findIndex((m) => m.id === scopedId);
      const atom: MemoryAtom = {
        id: scopedId,
        user_id: 'traveler-01',
        memory_type: 'episodic',
        scope: `dest:${ledger.destination}`,
        slot_key: 'hotel_tier',
        label: `${ledger.destination}住宿选择`,
        content: `前往${ledger.destination}时选择了「${state.selected_option.hotel_summary}」`,
        value: tier,
        confidence: 0.9,
        status: 'active',
        updated_at: now,
      };
      if (existingScoped >= 0) next[existingScoped] = atom;
      else next.push(atom);
    }
  }

  return next;
}
