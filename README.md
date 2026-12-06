# Routify 2.0 后端（Routify API）

Routify 2.0 的旅行规划后端：Express 4 + TypeScript，使用 Node 内置 `node:sqlite` 持久化，行程的解析、生成、20 项规则校验与试算全部由**确定性规则引擎**完成（无 LLM、无外部 AI 调用、无 API Key）。

前端（`src/`，React + Vite）已通过 `src/api/client.ts` 接入本后端：所有业务状态来自服务端 `SnapshotResponse` 快照，写操作自动携带 `action_id`/`expected_version`/`card_version`，409 冲突时直接采用响应中的最新快照。开发与部署方式见下文[前端接入](#前端接入已接入)。

- API 契约以 `server/api/routes.ts`、`server/api/schemas.ts`、`server/errors.ts` 的实现为准，完整接口文档见 **[docs/api.md](docs/api.md)**。
- 项目状态：后端测试位于 `server/tests/`（28 个用例，`npm test` 全绿），前端 API 客户端另有 8 个单测；`npm run typecheck` 同时覆盖前端与后端；`npm run verify:agent` 的 11 个验收用例全绿。

---

## 架构

```
┌────────────────────────────────────────────────────────────┐
│  浏览器 / 前端（Vite + React，src/，通过 /api 访问后端）      │
│  src/api/client.ts + src/hooks/useRoutifyApi.ts（快照驱动）   │
└───────────────────────────┬────────────────────────────────┘
                            │ HTTP + JSON（/api/*）
┌───────────────────────────▼────────────────────────────────┐
│ server/index.ts   进程入口：加载配置、打开 SQLite、监听、优雅退出 │
│ server/app.ts     Express 装配：request_id / CORS / 日志 / 错误处理 │
│ server/api/       routes.ts（路由与端点）、schemas.ts（Zod 校验）   │
│ server/domain/    draftService（事务、OCC、幂等、快照）             │
│                   sessionEngine（会话状态机、卡片、试算、撤销）      │
│ server/db/        drafts / memories / actions 仓储 + SQLite schema │
└───────────────────────────┬────────────────────────────────┘
                            │ 同一套类型与规则引擎（类型检查共同纳入）
        src/engine/*（nluAndMemory、itineraryBuilder、verifier、dryRunEngine）
        src/data/travelCatalog.ts（城市/景点/餐厅/方案目录）
        src/types/routify.ts（请求/响应共享类型）
```

请求处理链路：

1. `request_id` 中间件（接受客户端 `X-Request-Id`，否则生成 UUID）→ CORS → `express.json`（1 MB 上限）→ 访问日志。
2. `POST/GET /api/*` 路由命中后，由 `schemas.ts` 用 Zod 校验请求体；校验失败抛 `422 VALIDATION_ERROR`，不会进入业务层。
3. 写操作进入 `DraftService`，在**同一个 `BEGIN IMMEDIATE` 事务**内依次完成：`action_id` 幂等检查 → 草稿存在/激活校验 → `expected_version` OCC 校验 → 载入引擎上下文执行变更 → 持久化草稿、记忆、`action_log`。
4. 成功后统一返回 `SnapshotResponse`（当前完整状态快照）；任何 `AppError` 都会带上 `request_id`，在已定位草稿的上下文中还会附带 `snapshot`，便于前端直接刷新。

核心设计：

| 关注点 | 实现 |
| --- | --- |
| 单用户 | 所有数据归属 `ROUTIFY_USER_ID`（默认 `traveler-01`），无鉴权/多租户 |
| 一致性 | SQLite `BEGIN IMMEDIATE` 事务；嵌套调用复用外层事务，失败整体回滚 |
| 并发控制 | `draft.state.version` 乐观锁（OCC），冲突返回 409 + 最新快照 |
| 幂等 | `action_log(user_id, action_id)` 主键去重，重放返回当前快照并标记 `meta.replayed=true` |
| 卡片版本 | 卡片自带 `card_version`，卡片类写接口可选校验，过期返回 409 `CARD_STALE` |
| 试算（dry-run） | 有连带影响的节点替换先暂存为 `pending_dry_run`，确认后才提交；取消/其它写操作会作废暂存 |
| 撤销 | 每次节点/预算类编辑写入 `undo_stack`（最多 15 条），`undo` 原子回滚到快照 |
| 时区 | 进程强制 `TZ=UTC`，日历日期一律 `YYYY-MM-DD`，避免跨时区偏移一天 |
| AI | 无：`/api/health` 固定返回 `ai: false`，引擎为纯规则/目录驱动 |

数据模型（详见 [数据文件](#数据文件)）：

- `drafts`：每个草稿一行，保存 `state_json`（版本、状态、约束账本、每日行程）、`messages_json`（聊天消息 + 内嵌卡片）、`undo_stack_json`、`pending_dry_run_json`、`card_counter`。
- `memories`：用户记忆原子（默认 3 条：住宿档次、节奏、饮食忌口），规范化列存储。
- `action_log`：已处理的 `(user_id, action_id)`，用于幂等；保留 7 天 / 每用户最多 5000 条。
- `meta`：`schema_version` 与每用户 `active_draft_id`。

---

## 快速开始

前置要求：

- **Node.js ≥ 22.5.0**（`package.json` 的 `engines` 要求，`node:sqlite` 自 Node 22.5 引入；本仓库开发环境为 Node 24）。
  - 若使用 Node 22.x 启动时提示 `node:sqlite` 需要实验性开关，可设置 `NODE_OPTIONS=--experimental-sqlite`；Node ≥ 23.4 已无需该 flag。
- npm（仓库内已带 `package-lock.json`）。

```bash
# 1. 安装依赖
npm install

# 2. 复制环境变量模板（Windows 用 copy，macOS/Linux 用 cp）
copy .env.example .env

# 3. 启动后端（tsx 直接跑 TS 源码，脚本已注入 TZ=UTC）
npm run server
# => http://127.0.0.1:8787

# 4. 验证
curl http://127.0.0.1:8787/api/health
curl http://127.0.0.1:8787/api/bootstrap
```

开发时可用 `npm run dev:api`（`tsx watch` 热重载）。首次启动会自动创建 `DATA_DIR` 目录、SQLite 数据库与表结构；首次调用 `GET /api/bootstrap`（或任意需要快照的接口）时会自动生成一个空草稿和 3 条默认记忆。

开发态前端通过 `vite.config.ts` 的 `/api` 代理访问后端（默认 3000 → 8787），无需配置 CORS；仅在前后端分离部署时才需要设置 `CORS_ORIGIN`。

> 没有 `.env` 文件也能启动，所有变量都有默认值（见[环境变量](#环境变量)）。`.env` 已被 `.gitignore` 忽略，`.env.example` 保留在版本库中。

---

## 脚本

| 脚本 | 命令 | 说明 |
| --- | --- | --- |
| `npm run server` | `cross-env TZ=UTC tsx server/index.ts` | 以 TS 源码启动后端（开发用） |
| `npm run dev:api` | `cross-env TZ=UTC tsx watch server/index.ts` | 后端热重载开发模式 |
| `npm start` | `cross-env TZ=UTC node server.js` | 运行 esbuild 打包产物；**需先执行 `npm run build:server`** |
| `npm run dev` | `vite --port=3000 --host=0.0.0.0` | 前端 Vite 开发服务器（`/api` 代理到 127.0.0.1:8787） |
| `npm run build` | `vite build && npm run build:server` | 构建前端 `dist/` + 后端 `server.js` |
| `npm run build:server` | `esbuild server/index.ts --bundle --platform=node --format=esm --packages=external --outfile=server.js` | 仅打包后端；依赖保持 external，运行时仍需 `node_modules` |
| `npm run preview` | `vite preview` | 预览前端构建产物（不含后端 API） |
| `npm run test` | `cross-env TZ=UTC vitest run` | 运行 `server/tests/**/*.test.ts`（node 环境） |
| `npm run test:watch` | `cross-env TZ=UTC vitest` | 测试监听模式 |
| `npm run typecheck` | `tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.server.json` | 前端 + 后端类型检查 |
| `npm run lint` | `tsc --noEmit` | 仅根 `tsconfig.json`（已排除 `server/`，等价于前端类型检查） |
| `npm run demo:api` | `cross-env TZ=UTC tsx server/demo/fullJourney.ts` | 启动内存服务并跑完整 API 旅程演示脚本 |
| `npm run verify:agent` | `cross-env TZ=UTC tsx server/verify/agentVerify.ts` | 隔离环境黑盒验收（11 个用例，输出 `verification-report.json`；`--only`/`--base-url`/`--out` 可选） |
| `npm run clean` | `node -e "...rmSync('dist')..."` | 删除 `dist/` 与 `server.js` |

注意事项：

- `server`/`dev:api`/`start` 都显式设置 `TZ=UTC`，请勿绕过脚本直接 `node`/`tsx` 启动，否则可能违反[日期契约](#tzutc-日期契约)。
- `cross-env`、`tsx`、`esbuild` 均属于 `devDependencies`。若生产环境使用 `npm install --omit=dev` 安装依赖，`npm start` 会找不到 `cross-env`；此时可直接以 `TZ=UTC node server.js` 启动。
- `build:server` 的输出在仓库根目录 `server.js`（已被 `.gitignore` 忽略）；`npm run clean` 会一并删除。

### Agent 验收

`npm run verify:agent` 会在隔离的内存 SQLite + 随机端口上通过真实 HTTP 跑 11 个验收用例，生成 `verification-report.json`，不读写 `data/`。其他 agent 的完整任务书、用例矩阵和报告模板见 [docs/agent-verification.md](docs/agent-verification.md)。

```bash
npm run verify:agent
npm run verify:agent -- --only CORE-02,SAFE-02
npm run verify:agent -- --base-url http://127.0.0.1:8787/api
```

---

## 环境变量

加载方式：`dotenv/config` 从进程工作目录读取 `.env`；随后由 `server/config.ts` 用 Zod 校验，非法值会导致启动失败并打印具体字段。变量见 `.env.example`：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | API 监听端口（1–65535） |
| `HOST` | `127.0.0.1` | 监听地址；默认仅本机可访问，**不要随意改为 `0.0.0.0`**（无鉴权，见下节） |
| `DATA_DIR` | `./data` | 数据目录，相对进程工作目录解析；不存在时自动创建 |
| `DATABASE_PATH` | 未设置 | SQLite 文件路径，相对进程工作目录解析；未设置时为 `DATA_DIR/routify.sqlite`；特殊值 `:memory:` 表示内存库（测试用） |
| `ROUTIFY_USER_ID` | `traveler-01` | 单用户原型账号 ID（1–100 字符），所有接口隐式使用该用户 |
| `CORS_ORIGIN` | `（空）` | 允许跨域的前端 Origin，逗号分隔，如 `http://localhost:3000,http://127.0.0.1:3000`；`*` 表示允许所有 Origin（仍会回显实际 Origin） |
| `DIST_DIR` | `./dist` | 前端构建产物目录；存在 `index.html` 时由后端同源托管（可在 `.env` 中覆盖） |
| `NODE_ENV` | `development` | `production` 时日志改为单行 JSON，且错误日志不打印堆栈 |
| `TZ` | 强制 `UTC` | 由 `server/env.ts` 在进程启动时固定为 UTC（不接受覆盖），见[日期契约](#tzutc-日期契约) |

---

## 数据文件

- 默认数据库文件：`<项目根>/data/routify.sqlite`；启用 WAL 模式后同目录还会出现 `routify.sqlite-wal`、`routify.sqlite-shm`。
- 首次启动自动建库建表；`meta.schema_version` 当前为 `1`。若数据库记录的 `schema_version` 高于当前代码支持的版本，服务端会拒绝启动（本项目暂未实现自动迁移）。
- 表结构：
  - `meta(key TEXT PRIMARY KEY, value TEXT)`：`schema_version`、`active_draft_id:<user_id>`；
  - `drafts(id, user_id, created_at, updated_at, state_json, messages_json, undo_stack_json, pending_dry_run_json, pending_base_version, card_counter)`；
  - `memories(user_id, id, memory_type, scope, slot_key, label, content, value, confidence, status, valid_until, updated_at)`，主键 `(user_id, id)`；
  - `action_log(user_id, action_id, draft_id, endpoint, created_at)`，主键 `(user_id, action_id)`。
- `created_at`/`updated_at`/`action_log.created_at` 为 epoch 毫秒；`memories.updated_at`、`valid_until` 为 `YYYY-MM-DD` 字符串。
- `.gitignore` 已忽略 `data/`、`*.sqlite*`、`server.js`，不要把它们提交进版本库。
- 重置数据：
  - 全量：停止服务后删除 `data/`（或把 `DATABASE_PATH` 指向新的文件）；
  - 仅记忆：`POST /api/memories/reset` 恢复为 3 条默认记忆；
  - 草稿：`DELETE /api/drafts/:id`；删除最后一个草稿后服务会自动补一个空草稿。
- 备份：停止服务后复制 `routify.sqlite` 及其 `-wal`/`-shm` 文件（或使用 SQLite 的在线备份能力）。

---

## 单用户/无鉴权限制（重要）

本服务是**单用户原型的本地后端**，不是多租户产品：

- 无登录、无 Token、无 API Key、无会话、无权限校验；所有请求都被视为 `ROUTIFY_USER_ID`（默认 `traveler-01`）本人，共享同一份草稿与记忆。
- CORS 只是浏览器的跨域策略，**不构成鉴权**；`HOST` 默认 `127.0.0.1`，请勿将端口暴露到公网或不可信局域网。
- 无多租户隔离、无 rate limit、无请求签名、无审计日志（`action_log` 仅用于幂等，不是安全审计）。
- 未实现流式/SSE/WebSocket：所有接口均同步返回完整结果（多数为完整快照）；`message` 接口用规则式 NLU，只识别有限的城市/天数/人数/预算/忌口等表达，不能理解任意自然语言。
- 若需要多个隔离实例（例如演示环境），请为每个实例配置不同的 `DATA_DIR`/`DATABASE_PATH` 与端口。

---

## TZ=UTC 日期契约

Routify 的日历日期（出行日期、记忆有效期等）是**不带时区的 `YYYY-MM-DD` 字符串**，服务端强制以 UTC 解释：

- `server/env.ts` 在进程启动时固定执行 `process.env.TZ = 'UTC'`；所有 npm 后端脚本也通过 `cross-env TZ=UTC` 再次显式注入。不存在“保留本机时区”的逃生开关。
- 原因：引擎内部多处用 `new Date('YYYY-MM-DDT00:00:00')` 配合 `toISOString()` 处理日历日。若进程运行在 UTC 以东时区（如 Asia/Shanghai），这类计算会让日期回退一天，导致同一输入在不同机器上生成不同行程。
- `/api/health` 会返回 `timezone`（正常为 `UTC`）便于确认部署状态。
- 客户端只传日期字符串即可，不要传 ISO datetime；`date_range` 必须是 `[开始日期, 结束日期]`，开始不晚于结束，且最多 10 天（Zod 会拒绝非法值）。
- 时间点为 epoch 毫秒：`draft.updated_at`、`messages[].created_at`、`undo_stack[].created_at`、`action_log.created_at`；`memories[].updated_at` 是日期字符串。
- 自然语言未给出日期时，引擎使用**确定性锚点日期**（当前实现从 `2026-10-01` 起算），便于演示与测试复现；这属于引擎实现细节，不是 API 契约。

---

## 前端接入（已接入）

`src/` 下的 React 前端已通过 `src/api/client.ts` 接入本后端，不再使用本地引擎生成或持久化状态（`src/engine/*` 仍作为前后端共享的确定性引擎被后端引用，展示层也复用其中的成本计算与 Markdown 导出工具）。

- **数据源**：启动时 `GET /api/bootstrap`；每次写操作的成功响应（部分 409 也带 `snapshot`）直接替换前端快照。前端不写 localStorage、不本地递增版本、不维护本地撤销栈。
- **写操作**：`src/hooks/useRoutifyApi.ts` 统一生成 `action_id`，带 `expected_version = 快照.draft.state.version`；卡片操作带 `card_id`/`card_version`。
- **冲突处理**：409 `VERSION_CONFLICT` / `CARD_STALE` / `DRAFT_NOT_ACTIVE` 等直接采用响应 `snapshot` 并展示可关闭横幅；`BLOCKED_UNRESOLVED` 保持原解套卡可重选。
- **试算**：`pending_dry_run` 由服务端下发，前端渲染接受/取消并调用 `/dry-run/confirm|cancel`。
- **错误呈现**：顶部横幅显示友好文案 + 稳定错误码 + `request_id`，便于排查。

### 本地开发（两条终端）

```bash
# 终端 1：后端（默认 127.0.0.1:8787，使用 .env 的 DATA_DIR）
npm run server
# 终端 2：前端 Vite（默认 3000，/api 代理到 8787）
npm run dev
```

浏览器打开 `http://127.0.0.1:3000`。需要改代理目标时在 `.env` 设 `API_PROXY_TARGET`。

### 生产 / 同源部署

```bash
npm run build   # 生成 dist/ 与 server.js
npm start       # 后端托管 dist/index.html 与 SPA 兜底
```

浏览器打开 `http://127.0.0.1:8787`（后端在启动时检测 `dist/index.html`，构建后需重启）。

### 前后端分离部署

构建时设 `VITE_API_BASE_URL=http://<host>:<port>/api`，并在后端 `.env` 配置 `CORS_ORIGIN`（逗号分隔；`*` 允许所有）。

> 旧的 localStorage 草稿不会迁移；服务端数据库（`DATA_DIR`）才是唯一数据源。完整端点、字段与错误码见 **[docs/api.md](docs/api.md)**。

---

## 目录结构（关键文件）

```
server/
  index.ts              进程入口（配置、DB、监听、信号处理）
  app.ts                Express 装配（中间件、静态托管、错误处理）
  config.ts             环境变量解析 + AppConfig
  env.ts                TZ=UTC 强制
  errors.ts             AppError 与错误码定义
  logger.ts             结构化/文本日志
  api/routes.ts         HTTP 路由（端点列表）
  api/schemas.ts        Zod 请求校验 schema
  domain/draftService.ts 事务、OCC、幂等、快照、草稿生命周期
  domain/sessionEngine.ts 会话状态机（消息、卡片、节点编辑、试算、撤销）
  domain/cards.ts       卡片构造与同步
  db/                   node:sqlite 打开/事务、schema、仓储
  demo/fullJourney.ts   全流程演示脚本（npm run demo:api）
  tests/                Vitest 测试（集成测试起真实 HTTP 服务）
  types/api.ts          SnapshotResponse / ApiErrorBody
src/
  api/client.ts         前端 API 客户端（fetch 封装、错误映射、action_id）
  hooks/useRoutifyApi.ts 快照驱动的 React 数据层（原 useRoutifyHarness 已移除）
  engine/               与后端共享的确定性引擎
  data/travelCatalog.ts 城市、景点、餐厅、方案目录（含默认记忆）
  types/routify.ts      前后端共享类型
docs/
  api.md                API 参考（含 curl 全流程）
```

---

## 已知边界与实现细节

- 成功状态码统一为 `200`（包括创建与删除）；没有 `201/204`（CORS 预检 `OPTIONS` 返回 `204`）。
- 请求体上限 1 MB（`express.json`）；超限请求返回 `413 PAYLOAD_TOO_LARGE`（错误码见 `docs/api.md`）。
- 写接口必须带 JSON `Content-Type`；缺失时请求体不会被解析（视为缺失），会得到 `422 VALIDATION_ERROR`（而不是 `400 BAD_JSON`）。`BAD_JSON` 仅用于 `Content-Type: application/json` 但 JSON 语法错误的请求。
- `expected_version` 并非所有写接口都强制：草稿创建/激活为可选，删除草稿、重新打开卡片、重置记忆不要求；详见 [docs/api.md 的 OCC 与幂等](docs/api.md#occ-与幂等)。
- 删除/激活/重开卡片等操作不改变 `state.version`，但成功写操作仍会记录 `action_id`，可用于幂等重放。
- 数据库繁忙（`SQLITE_BUSY`）返回 `503` 并带 `Retry-After: 1`；可用同一个 `action_id` 重试。
- `action_id` 同时绑定 endpoint 与 draft：同一 ID 被跨接口/跨草稿复用时返回 `409 ACTION_ID_CONFLICT`，不会静默丢弃新写入。
- 解套方案若应用后仍无法通过自动修复，返回 `409 BLOCKED_UNRESOLVED` 并回滚本次操作，原解套卡保持 active，用户可改选其它方案，不会无限生成同构 BLOCKED 卡。
- 演示/测试的稳定路径：消息“从上海去成都，玩4天，2人，预算8000” + 选择 `cd-pkg-comfort` 可稳定得到 `READY` 且 20 项校验通过；而“北京 4 天 + 经济型方案”在当前引擎实现中会进入 `BLOCKED`（规则见卡片 `rule_id`，例如 `R02`），适合作为 `blocked_resolve` 示例，不是成功路径。
- 没有前端构建产物时，`GET /` 返回服务信息 JSON；存在 `dist/index.html` 时后端托管 SPA（服务启动时判断，构建后需重启后端才生效）。
