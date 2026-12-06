/**
 * Routify2.0 后端全流程演示脚本（可直接运行：npm run demo:api）。
 *
 * 该脚本不依赖前端、不写磁盘数据库、不依赖任何外部 AI 服务：
 *   - 用 loadConfig() 构造测试配置：内存 SQLite（:memory:）、nodeEnv=test、
 *     distDir 指向一个不存在的目录（因此只暴露 API，不回退到静态页面）。
 *   - 用 openDatabase() + createApp() 在 127.0.0.1 的随机端口启动真实 Express 服务。
 *   - 用原生 fetch 依次走完：
 *       bootstrap -> POST message -> 选择方案（option_compare）
 *       -> 校验 READY 且 verifier_report.total_rules === 20
 *       -> 锁定（pin，撤销栈不变）-> 换/删一个未锁定节点 -> undo。
 *   - 每个写请求都携带唯一的 action_id 与正确的 expected_version（OCC）。
 *
 * 任何断言失败都会打印错误并以退出码 1 结束；成功时关闭 server 与 db 并以退出码 0 结束。
 */
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app';
import { loadConfig } from '../config';
import { openDatabase } from '../db';
import type { ApiErrorBody, SnapshotResponse } from '../types/api';
import type {
  EmbeddedCard,
  ItineraryCardData,
  ItineraryNode,
  OptionCompareCardData,
} from '../../src/types/routify';

// 注意：刻意不包含“10月1日”之类日期，避免 NLU 把“1日”误解析成出行天数。
// 场景说明：北京 4 天 + 经济型在当前确定性引擎下会被判定 BLOCKED（R02 营业时间规则），
// 因此演示改用“成都 4 天 + comfort 方案”（引擎中稳定 READY 20/20）。
const USER_MESSAGE = '从上海去成都，玩4天，2人，预算8000';
const PREFERRED_OPTION_ID = 'cd-pkg-comfort';
const EXPECTED_TOTAL_RULES = 20;

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`断言失败：${message}`);
  }
}

let actionSeq = 0;
function newActionId(label: string): string {
  actionSeq += 1;
  const suffix = Math.random().toString(36).slice(2, 8);
  return `demo-${label}-${Date.now()}-${actionSeq}-${suffix}`;
}

function logStep(stage: string, message: string): void {
  console.log(`\n[${stage}] ${message}`);
}

type ApiBody = SnapshotResponse & Partial<ApiErrorBody>;

interface JsonResult {
  status: number;
  body: ApiBody;
}

async function requestJson(
  baseUrl: string,
  method: string,
  apiPath: string,
  body?: unknown
): Promise<JsonResult> {
  const response = await fetch(`${baseUrl}${apiPath}`, {
    method,
    headers:
      body === undefined
        ? { accept: 'application/json' }
        : { accept: 'application/json', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as ApiBody) : null;
  return { status: response.status, body: parsed as ApiBody };
}

async function requestOk(
  baseUrl: string,
  method: string,
  apiPath: string,
  body?: unknown
): Promise<SnapshotResponse> {
  const result = await requestJson(baseUrl, method, apiPath, body);
  if (result.status !== 200) {
    throw new Error(
      `请求 ${method} ${apiPath} 失败（HTTP ${result.status}）：${JSON.stringify(result.body)}`
    );
  }
  return result.body;
}

function stateVersion(snapshot: SnapshotResponse): number {
  return snapshot.draft.state.version;
}

function undoDepth(snapshot: SnapshotResponse): number {
  return (snapshot.draft.undo_stack ?? []).length;
}

/** 与 server/tests/helpers.ts 中 latestActiveCard 语义一致：最新的、且仍处于 active 的指定类型卡片。 */
function latestActiveCard(
  snapshot: SnapshotResponse,
  type: EmbeddedCard['card_type']
): EmbeddedCard | undefined {
  for (let index = snapshot.draft.messages.length - 1; index >= 0; index -= 1) {
    const card = snapshot.draft.messages[index].card;
    if (card?.card_type === type) {
      return card.status === 'active' ? card : undefined;
    }
  }
  return undefined;
}

function requireOptionCompareCard(snapshot: SnapshotResponse): {
  card: EmbeddedCard;
  data: OptionCompareCardData;
} {
  const card = latestActiveCard(snapshot, 'option_compare');
  assert(card !== undefined && card.option_compare !== undefined, '应存在激活的 option_compare 卡片');
  return { card, data: card.option_compare };
}

function requireItineraryCard(snapshot: SnapshotResponse): {
  card: EmbeddedCard;
  data: ItineraryCardData;
} {
  const card = latestActiveCard(snapshot, 'itinerary');
  assert(card !== undefined && card.itinerary !== undefined, '应存在激活的 itinerary 卡片');
  return { card, data: card.itinerary };
}

interface NodeRef {
  dayIndex: number;
  node: ItineraryNode;
}

/** 列出所有未锁定、且不是交通锚点（flight 默认锁定）的节点。 */
function listEditableNodes(snapshot: SnapshotResponse): NodeRef[] {
  const refs: NodeRef[] = [];
  for (const day of snapshot.draft.state.days) {
    for (const node of day.nodes) {
      if (node.is_pinned) continue;
      if (node.category === 'flight') continue;
      refs.push({ dayIndex: day.day_index, node });
    }
  }
  return refs;
}

function pickEditableNode(
  snapshot: SnapshotResponse,
  preferredCategory?: ItineraryNode['category']
): NodeRef {
  const nodes = listEditableNodes(snapshot);
  const preferred = preferredCategory
    ? nodes.filter((ref) => ref.node.category === preferredCategory)
    : [];
  const picked = preferred[0] ?? nodes[0];
  if (!picked) {
    throw new Error('当前行程没有可用于编辑的未锁定节点');
  }
  return picked;
}

function nodesOfDay(snapshot: SnapshotResponse, dayIndex: number): ItineraryNode[] {
  const day = snapshot.draft.state.days.find((item) => item.day_index === dayIndex);
  return day ? day.nodes : [];
}

function findNode(
  snapshot: SnapshotResponse,
  dayIndex: number,
  nodeId: string
): ItineraryNode | undefined {
  return nodesOfDay(snapshot, dayIndex).find((node) => node.node_id === nodeId);
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

// ---------------------------------------------------------------------------
// 全流程
// ---------------------------------------------------------------------------

async function runJourney(baseUrl: string): Promise<string[]> {
  const summary: string[] = [];

  // 1) bootstrap：幂等地创建/取回当前激活草稿。
  const bootstrap = await requestOk(baseUrl, 'GET', '/api/bootstrap');
  const draftId = bootstrap.active_draft_id;
  assert(Boolean(draftId), 'bootstrap 应返回 active_draft_id');
  assert(bootstrap.draft.id === draftId, 'bootstrap 返回的草稿应为当前激活草稿');
  const draftPath = `/api/drafts/${draftId}`;
  logStep(
    '1/8 bootstrap',
    `draft=${draftId} status=${bootstrap.draft.state.status} version=${stateVersion(
      bootstrap
    )} user=${bootstrap.user_id}`
  );
  summary.push(
    `1. GET /api/bootstrap -> draft=${draftId}, status=${bootstrap.draft.state.status}, version=${stateVersion(
      bootstrap
    )}`
  );

  // 2) POST message：一句自然语言 -> 解析约束 -> 生成 option_compare 方案比选卡。
  const message = await requestOk(baseUrl, 'POST', `${draftPath}/messages`, {
    action_id: newActionId('message'),
    expected_version: stateVersion(bootstrap),
    text: USER_MESSAGE,
  });
  assert(
    message.draft.state.status === 'SELECTING',
    `发送需求后应进入 SELECTING，实际为 ${message.draft.state.status}`
  );
  assert(
    message.draft.state.version === stateVersion(bootstrap) + 1,
    'POST message 应使 version +1'
  );
  const option = requireOptionCompareCard(message);
  assert(option.data.options.length > 0, 'option_compare 卡片至少应包含一个方案');
  const chosenOption =
    option.data.options.find((candidate) => candidate.id === PREFERRED_OPTION_ID) ??
    option.data.options.find((candidate) => candidate.hotel_tier === 'comfort') ??
    option.data.options[0];
  logStep(
    '2/8 POST message',
    `text="${USER_MESSAGE}" -> status=SELECTING version=${stateVersion(
      message
    )} 方案数=${option.data.options.length} options=[${option.data.options
      .map((candidate) => candidate.id)
      .join(', ')}]`
  );
  summary.push(
    `2. POST ${draftPath}/messages -> status=SELECTING, version=${stateVersion(
      message
    )}, option_compare 卡 ${option.card.card_id}（${option.data.options.length} 个方案）`
  );

  // 3) POST option-compare：锁定交通+住宿方案，引擎编排并校验行程 -> READY。
  const selected = await requestOk(
    baseUrl,
    'POST',
    `${draftPath}/cards/option-compare`,
    {
      action_id: newActionId('select-option'),
      expected_version: stateVersion(message),
      card_id: option.card.card_id,
      card_version: option.card.card_version,
      option_id: chosenOption.id,
    }
  );
  assert(
    selected.draft.state.status === 'READY',
    `选择方案后应进入 READY，实际为 ${selected.draft.state.status}`
  );
  assert(
    selected.draft.state.selected_option?.id === chosenOption.id,
    `state.selected_option 应为 ${chosenOption.id}`
  );
  const readyItinerary = requireItineraryCard(selected);
  const report = readyItinerary.data.verifier_report;
  const undoAfterReady = undoDepth(selected);
  logStep(
    '3/8 POST option-compare',
    `option=${chosenOption.id} (${chosenOption.title}) -> status=READY version=${stateVersion(
      selected
    )} draft.undo_stack=${undoAfterReady}`
  );
  summary.push(
    `3. POST ${draftPath}/cards/option-compare -> 选择 ${chosenOption.id}，status=READY, version=${stateVersion(
      selected
    )}`
  );

  // 4) 校验 READY 行程的 verifier_report（固定 20 条规则）。
  assert(
    report.total_rules === EXPECTED_TOTAL_RULES,
    `verifier_report.total_rules 应为 ${EXPECTED_TOTAL_RULES}，实际为 ${report.total_rules}`
  );
  assert(report.passed === true, 'READY 行程的 verifier_report.passed 应为 true');
  assert(
    readyItinerary.data.days.length === 4,
    `“玩4天”应生成 4 天行程，实际为 ${readyItinerary.data.days.length} 天`
  );
  logStep(
    '4/8 verifier',
    `passed=${report.passed} ${report.passed_count}/${report.total_rules} violations=${report.violations.length} days=${readyItinerary.data.days.length} date_range=${readyItinerary.data.days[0].date}~${readyItinerary.data.days[readyItinerary.data.days.length - 1].date} total_cost=¥${readyItinerary.data.total_cost}/¥${readyItinerary.data.total_budget}`
  );
  summary.push(
    `4. verifier_report: passed=${report.passed}, ${report.passed_count}/${report.total_rules} 条规则，行程 ${readyItinerary.data.days.length} 天`
  );

  // 5) 锁定（pin）一个未锁定节点：version +1，但撤销栈必须保持不变。
  const itineraryCardId = readyItinerary.card.card_id;
  const pinTarget = pickEditableNode(selected, 'sight');
  const pinned = await requestOk(baseUrl, 'POST', `${draftPath}/nodes/pin`, {
    action_id: newActionId('pin'),
    expected_version: stateVersion(selected),
    card_id: itineraryCardId,
    day_index: pinTarget.dayIndex,
    node_id: pinTarget.node.node_id,
  });
  assert(
    pinned.draft.state.version === stateVersion(selected) + 1,
    'pin 应使 version +1'
  );
  assert(
    undoDepth(pinned) === undoAfterReady,
    `pin 不应改变撤销栈（操作前 ${undoAfterReady}，操作后 ${undoDepth(pinned)}）`
  );
  const pinnedNode = findNode(pinned, pinTarget.dayIndex, pinTarget.node.node_id);
  assert(pinnedNode !== undefined && pinnedNode.is_pinned === true, 'pin 后节点应标记为已锁定');
  // pin 后行程卡与 state 应保持同步。
  assert(
    sameJson(requireItineraryCard(pinned).data.days, pinned.draft.state.days),
    'pin 后 itinerary 卡片应与 state.days 同步'
  );
  logStep(
    '5/8 POST nodes/pin',
    `Day ${pinTarget.dayIndex}「${pinTarget.node.title}」-> is_pinned=true version=${stateVersion(
      pinned
    )} draft.undo_stack=${undoDepth(pinned)}（与操作前一致，撤销栈不变）`
  );
  summary.push(
    `5. POST ${draftPath}/nodes/pin -> Day ${pinTarget.dayIndex}「${pinTarget.node.title}」已锁定，version=${stateVersion(
      pinned
    )}，undo_stack=${undoDepth(pinned)}（未变化）`
  );

  // 6) 编辑另一个未锁定节点：优先 swap（不传 candidate_id），失败/需 dry-run 时自动兜底处理。
  const editCardId = requireItineraryCard(pinned).card.card_id;
  const editTarget = pickEditableNode(pinned, 'dining');
  assert(
    editTarget.node.node_id !== pinTarget.node.node_id,
    '编辑目标必须是另一个未锁定节点'
  );
  const undoBeforeEdit = undoDepth(pinned);
  const swapBody = {
    action_id: newActionId('swap'),
    expected_version: stateVersion(pinned),
    card_id: editCardId,
    day_index: editTarget.dayIndex,
    node_id: editTarget.node.node_id,
    // 故意不传 candidate_id，由后端自动挑选候选。
  };
  const swapResult = await requestJson(baseUrl, 'POST', `${draftPath}/nodes/swap`, swapBody);

  let edited: SnapshotResponse;
  let editLabel: string;
  let editMode: 'swap' | 'remove';
  if (swapResult.status === 200) {
    edited = swapResult.body;
    editMode = 'swap';
    if (edited.pending_dry_run) {
      // swap 触发了 dry-run 预览：按后端约定显式确认后才真正落盘（确认本身会产生一条撤销记录）。
      const previewId = edited.pending_dry_run.preview_id;
      edited = await requestOk(baseUrl, 'POST', `${draftPath}/dry-run/confirm`, {
        action_id: newActionId('confirm-dry-run'),
        expected_version: stateVersion(edited),
        preview_id: previewId,
      });
      editLabel = `swap（经 dry-run ${previewId} 确认后生效）`;
    } else {
      editLabel = 'swap（直接生效）';
    }
  } else {
    // 某些节点可能没有可替换候选，此时回退到 remove（同样只产生一条撤销记录）。
    const errorCode = swapResult.body?.error?.code ?? 'UNKNOWN';
    edited = await requestOk(baseUrl, 'POST', `${draftPath}/nodes/remove`, {
      action_id: newActionId('remove'),
      expected_version: stateVersion(pinned),
      card_id: editCardId,
      day_index: editTarget.dayIndex,
      node_id: editTarget.node.node_id,
    });
    editMode = 'remove';
    editLabel = `swap 不可用（${errorCode}），已回退 remove`;
  }

  assert(
    stateVersion(edited) === stateVersion(pinned) + 1,
    '编辑操作应使 version +1'
  );
  assert(
    undoDepth(edited) === undoBeforeEdit + 1,
    `编辑操作应新增一条撤销记录（操作前 ${undoBeforeEdit}，操作后 ${undoDepth(edited)}）`
  );
  const editedNodes = nodesOfDay(edited, editTarget.dayIndex);
  const oldNodeGone = !editedNodes.some((node) => node.node_id === editTarget.node.node_id);
  assert(oldNodeGone, '编辑后原节点不应再出现在当天行程中');
  if (editMode === 'swap') {
    assert(
      editedNodes.length === nodesOfDay(pinned, editTarget.dayIndex).length,
      'swap 应保持当天节点数量不变'
    );
    assert(
      !editedNodes.some((node) => node.title === editTarget.node.title),
      'swap 后原节点标题不应再出现'
    );
  } else {
    assert(
      editedNodes.length === nodesOfDay(pinned, editTarget.dayIndex).length - 1,
      'remove 应使当天节点数量减一'
    );
  }
  assert(
    sameJson(requireItineraryCard(edited).data.days, edited.draft.state.days),
    '编辑后 itinerary 卡片应与 state.days 同步'
  );
  logStep(
    '6/8 POST nodes/edit',
    `Day ${editTarget.dayIndex}「${editTarget.node.title}」（${editTarget.node.category}）-> ${editLabel}，version=${stateVersion(
      edited
    )} draft.undo_stack=${undoDepth(edited)}`
  );
  summary.push(
    `6. POST ${draftPath}/nodes/${editMode} -> Day ${editTarget.dayIndex}「${editTarget.node.title}」已调整，version=${stateVersion(
      edited
    )}，undo_stack=${undoDepth(edited)}`
  );

  // 7) undo：回到编辑前（即 pin 之后）的状态，撤销栈回到编辑前深度。
  const undone = await requestOk(baseUrl, 'POST', `${draftPath}/undo`, {
    action_id: newActionId('undo'),
    expected_version: stateVersion(edited),
  });
  assert(
    undone.draft.state.version === stateVersion(edited) + 1,
    'undo 应使 version +1'
  );
  assert(
    undoDepth(undone) === undoBeforeEdit,
    `undo 应移除一条撤销记录（期望 ${undoBeforeEdit}，实际 ${undoDepth(undone)}）`
  );
  assert(
    sameJson(undone.draft.state.days, pinned.draft.state.days),
    'undo 后行程应恢复到编辑前（pin 之后）的状态'
  );
  assert(
    sameJson(requireItineraryCard(undone).data.days, undone.draft.state.days),
    'undo 后 itinerary 卡片应与 state.days 同步'
  );
  logStep(
    '7/8 POST undo',
    `恢复 Day ${editTarget.dayIndex} 编辑前状态 -> version=${stateVersion(
      undone
    )} draft.undo_stack=${undoDepth(undone)}`
  );
  summary.push(
    `7. POST ${draftPath}/undo -> 已恢复到编辑前状态，version=${stateVersion(
      undone
    )}，undo_stack=${undoDepth(undone)}`
  );

  // 8) 收尾校验：草稿仍 READY，且所有流程都未触碰后端既有契约。
  assert(undone.draft.state.status === 'READY', 'undo 后草稿应仍为 READY');
  logStep(
    '8/8 result',
    `最终 status=READY version=${stateVersion(undone)} 撤销栈深度=${undoDepth(
      undone
    )}，全流程通过`
  );
  summary.push(
    `8. 最终 status=READY, version=${stateVersion(undone)}, undo_stack=${undoDepth(
      undone
    )}`
  );

  return summary;
}

// ---------------------------------------------------------------------------
// 启动 / 关闭 / 退出码
// ---------------------------------------------------------------------------

async function closeServer(server: Server): Promise<void> {
  const closed = new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  // 断开 fetch 的 keep-alive 空闲连接，避免 close() 回调被挂起。
  server.closeAllConnections();
  await closed;
}

async function main(): Promise<void> {
  const config = loadConfig({
    databasePath: ':memory:',
    nodeEnv: 'test',
    isProduction: false,
    dataDir: path.join(os.tmpdir(), 'routify-demo-data'),
    // 指向不存在的目录：createApp 不会注册静态资源/SPA 回退，只会暴露 /api。
    distDir: path.join(os.tmpdir(), `routify-demo-dist-${process.pid}-${Date.now()}`),
  });

  console.log('Routify2.0 后端全流程演示（server/demo/fullJourney.ts）');
  console.log(
    `- 配置: nodeEnv=${config.nodeEnv} databasePath=${config.databasePath} distDir=${config.distDir}（不存在）`
  );

  const db = openDatabase(config.databasePath);
  let server: Server | undefined;
  try {
    const app = createApp({ db, config });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    console.log(`- 服务已启动: ${baseUrl}（随机端口）`);

    const summary = await runJourney(baseUrl);

    console.log('\n================ 步骤摘要 ================');
    for (const line of summary) console.log(line);
    console.log('==========================================');
    console.log('\n✅ 全流程演示通过：bootstrap -> message -> option-compare -> READY -> pin -> 编辑 -> undo');
  } finally {
    if (server) {
      await closeServer(server);
    }
    db.close();
    console.log('- server 与 db 已关闭');
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\n❌ 全流程演示失败：${message}`);
  if (error instanceof Error && error.stack) {
    console.error(error.stack);
  }
  process.exitCode = 1;
});
