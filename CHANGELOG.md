# 变更记录

本文件记录 `agent-gate` 的版本变更，版本遵循 [SemVer](https://semver.org/lang/zh-CN/)：
**MAJOR** 不兼容的协议/数据模型变更；**MINOR** 向后兼容的新能力（新页面、新执行方式等）；
**PATCH** 向后兼容的问题修复与安全补丁。

- 版本号**单一事实源**是 `package.json`（源码通过 `src/version.mjs` 读取，不重复硬编码）；
- 运行时可见：`node src/index.mjs --version`、`GET /healthz` 的 `version`、MCP `initialize` 的 `serverInfo.version`；
- 每次发布：更新本文件顶部 + `package.json` → 全量测试 → 打注释标签 `vX.Y.Z` → `npm run version:check`。
- 说明：本文件自 v0.2.0 起补录，v0.1.0 / v0.1.1 条目为按 git 提交追溯整理。

## v0.6.0（2026-12-15）· M3.4 鸿蒙 PC 端：PWA 桌面体验 + ArkTS/ArkWeb 原生壳工程

### 新增

- **控制台 PWA**（鸿蒙 PC / 桌面浏览器可用）：
  - `manifest.webmanifest`：`standalone`、主题色、192/512 图标、**快捷方式**（审批收件箱 / 审计 / 回滚）；
  - `sw.js`：版本化缓存，**只缓存静态资源**（CSS/JS/图标/manifest），页面/审批/审计/回执/`/mcp` 绝不缓存；离线导航返回纯静态提示页；
  - Favicon、`theme-color`（浅/深）、`apple-touch-icon`、图标资源（`src/assets/`）。
- **桌面端体验**：快捷键 `g` 总览 · `a` 审批 · `u` 审计 · `r` 回滚 · `p` 策略 · `t` 主题 · `?` 帮助；
  标签页/任务栏标题显示待审批数 `(N)`；`@media print` 打印样式（审批单/回滚包可打印或另存 PDF）。
- **鸿蒙 PC 原生壳工程** `harmony/`（DevEco Studio，Stage 模型，API 12+）：
  - ArkTS + ArkWeb：原生窗口工具栏（后退/前进/刷新/主页/在系统浏览器打开/设置）、首次服务器地址配置与本地持久化、
    加载态/错误兜底、仅 `ohos.permission.INTERNET` 权限、`deviceTypes: ["2in1", "tablet"]`；
  - 业务界面复用网关控制台，不在 App 内保存审批/审计数据或生产凭据；
  - 包名 `com.wenchvnhao.agentgate`，图标复用品牌资产。
- **文档**：`docs/harmonyos-pc.md`（形态对比、PWA 使用、DevEco 构建与签名、HTTP/HTTPS 注意、AppGallery 上架注意与审核风险、
  鸿蒙 PC 验收清单、已知待验证项）与 `harmony/README.md`；README / quickstart 增加鸿蒙 PC 章节。

### 说明

- 本机无 DevEco Studio / HarmonyOS SDK / 鸿蒙 PC 真机：**`harmony/` 工程未编译、未真机验证**，首次打开可能需按 SDK 版本微调构建配置；
  PWA 部分已由自动化测试覆盖（4 条）。

### 测试

- 82 → **86 条**（新增 PWA / 鸿蒙 PC 4 条）。

## v0.5.0（2026-12-15）· M3.3 发布就绪：一键演示 + 真实数据库适配器 + 文档

### 新增

- **一键演示 `npm run demo`**（`tools/demo.mjs`）：自动初始化隔离演示目录 `data/demo/`（不碰真实配置与内核 state）、
  启动网关并预置演示数据（1 条人工待审批、1 条 AI 自动批准并闭环、DDL 拦截、只读放行），
  打印控制台/审批人/管理员/MCP 端点信息；`--reset` 可重置；`AGENT_GATE_DEMO_PORT` 等环境变量可调。
- **Docker 演示**：`docker-compose.demo.yml`（`docker compose -f docker-compose.demo.yml up --build`），
  零配置体验；修复 `Dockerfile` 构建上下文路径（`agent-gate/...`）并补充 `examples`/`tools`；
  生产 compose 补齐 `approvers.json` 挂载与 `AGENT_GATE_EXEC_ENV_FILE` 透传。
- **真实数据库适配器示例（SQLite，已验证）**：`examples/sqlite/`
  （`seed.py` / `precheck.py` / `preview.py` / `backup.py` / `exec.py` / `verify.py` / `rollback.py` + `tools.json`），
  真实执行 `UPDATE`、备份整表 JSON、回读 0 残留、生成回执；新增 3 条端到端测试。
- **PostgreSQL 模板**：`examples/postgres/`（`bash` + `psql` 六脚本 + `tools.json` + `exec-env.example.json`），
  凭据经 `AGENT_GATE_EXEC_ENV_FILE` 注入 `PGDSN`。
- **文档**：`docs/quickstart.md`（3 分钟上手 / 接 Claude Code·Cursor·DSH / dry-run 校准 / FAQ）、
  `docs/database-adapters.md`（适配器契约、SQLite 走查、PostgreSQL 模板、MySQL 映射、上线检查清单）；
  `docs/screenshots/` + `docs/demo.gif`；README 增加「3 分钟体验」与文档导航。
- **发布元数据**：`package.json` 去掉 `private`，补充 `keywords` / `repository` / `homepage` / `bugs` / `files`，
  可发布到 npm；新增 `npm run demo`。
- **健壮性**：`start()` 捕获 `listen` 错误（端口占用给出明确提示）。

### 测试

- 79 → **82 条**（新增 SQLite 真实适配器端到端 3 条）。

## v0.4.0（2026-12-15）· M3.2 审批方式：人工审批 / AI 自动审批

> 补上最初方案中「可定义 AI 自动审批或人工审批」的要求：此前只实现了执行方式（auto/manual/dual），
> 审批始终由人工完成；本版新增按工具配置的**审批方式**。

### 新增

- **审批方式 `approval_mode`**（按工具配置，`human` 默认 / `ai`）：
  - `human`：审批单进入收件箱，由审批人按四眼原则批准/拒绝（行为与之前一致）；
  - `ai`：由内置 **AI 审批官**（`ai-approver`）按 `auto_approve` 条件判定，全部满足才自动批准并走与人工
    完全相同的受控执行链路；任一不满足即 **fail-closed 转人工**（不做 AI 自动拒绝）。
- **AI 自动审批条件**（`config/tools.json` 顶层 `auto_approve`）：
  `max_hits`（`observed_hits ≤ max_hits`）、`scopes`（影响范围白名单）、`rules`（触发规则白名单），
  且要求 `execution_mode = auto`（`manual`/`dual` 需要人来拿执行令牌，AI 不代持 → 转人工）；
  未配置 `auto_approve` 时一律 fail-closed 转人工。
- **留痕**：AI 审批官署名固定 `ai-approver`；`approval_approved` 事件带 `auto_approved: true` 与判定理由；
  未通过写 `ai_approval_fallback`（含逐条原因）；审批单记录 `approval_mode` / `rule_id` / `ai_reason`。
- **MCP 返回**：AI 自动批准并执行后返回 `action: "allow"`、`auto_approved: true`、执行状态与回执路径；
  转人工时返回 `ai_fallback: [原因…]` 并在 `next_step` 说明。
- **控制台**：新增「审批方式与 AI 审批官」卡片（当前条件 + 前提 + 失败策略）；工具策略表新增
  「人工审批 / AI 自动审批」选择；收件箱、详情页、时间线展示「AI 自动批准 / AI 转人工 / AI 审批官」标记与理由。
- **`GET /audit`（JSON API）支持过滤**：`action` / `agent_id` / `rule_id` / `term` / `since` / `until`。
- 数据库平滑迁移：`approval_requests` 新增 `approval_mode` / `rule_id` / `ai_reason`，`tool_policies` 新增 `approval_mode`。

### 测试

- 71 → **79 条**（新增 AI 审批端到端 8 条）。

## v0.3.0（2026-12-15）· 控制台重设计：现代极简安全台

### 新增

- **全新设计系统与浅 / 深双主题**：Linear / Cloudflare 风格（CSS Design Tokens、内联 SVG 图标、卡片 / 徽章 / 按钮 / 时间线 / 步骤条组件），
  `theme.js` 无闪烁初始化，`localStorage` 记忆，一键切换。
- **安全态势总览（新首页 `/ui/`）**：4 张态势卡（待我拍板 / 今日已拦截高危 / 今日已闭环执行 / 审计链健康）
  + 待处理队列 + 实时安全动态（人话化事件流）+「三步看懂」引导 + **沙盒演练**。
- **审批决策驾驶舱（`/ui/approvals/:id`）**：人话标题、5 步生命周期步骤条、SQL 语法高亮、影响预览
  （命中/期望、范围、工单、回滚方案）、右侧粘性决策栏（倒计时进度条、安全自检清单、批准/拒绝/确认/执行）。
- **审计与时间线（`/ui/audit`）**：按审批单聚合的「故事线」时间线、登录/系统噪音折叠、原始表视图、
  筛选胶囊、高级检索、哈希链校验卡。
- **回滚与快照（`/ui/rollback`）**：备份快照卡（sha256 一键复制）、回执版本、4 步人工回滚指引、命令模板、
  回滚留痕（仍**不自动回滚**）。
- **策略与接入（`/ui/policies`）**：Agent 接入向导（一键复制 MCP 配置片段）、新增 Agent 后回显一次性令牌与配置、
  内置防护规则速览、工具策略 TTL 显示修复。
- **统一登录入口**：`/ui/login` 用 Tab 合并审批人登录与管理员登录；审批人与管理员的导航按角色展示。
- **沙盒演练**：`POST /ui/api/sandbox`（需会话 + CSRF）——「模拟高危拦截」只写审计；「模拟待审批变更」生成真实审批单。
- **轻量轮询**：`GET /ui/api/summary` + 首页数字自动刷新，出现新待审批单时自动刷新队列。
- 交互增强：一键复制、倒计时进度条、表单二次确认（`data-confirm`）、Toast 提示、移动端自适应。

### 修复

- 工具策略表 TTL 值未显示（字段映射 `ttlSec` → `ttl_sec`）；
- 回滚页横幅文案重复；
- 审计流登录事件过多，折叠为「系统与登录活动」；
- 总览动态流过滤登录/查看回执等噪音，只保留安全动作。

### 测试

- 62 → **71 条**（新增控制台重设计端到端 9 条）。

## v0.2.0（2026-12-14）· M3：极简治理控制台

### 新增

- **治理控制台**（服务端渲染 HTML，零前端框架，挂在 `/ui/*`，与 JSON API 分离）：
  - `/ui/approvals`：审批收件箱——参数摘要、命中/期望、倒计时；临近过期与已过期弹窗；一键重新申请；
  - `/ui/approvals/:id`：审批详情——工具参数、影响预览（含真正要执行的命令）、批准/拒绝/确认/执行；
  - `/ui/audit`：证据与审计流——检索、哈希链校验、事件表；
  - `/ui/rollback` 与 `/ui/rollback/:id`：回滚与版本管理——备份/回执版本、回滚步骤与命令模板、
    二次确认下载回滚包、人工回滚留痕（**不自动回滚**）；
  - `/ui/policies`：策略与 Agent 管理——切 `dry-run ↔ enforce`（二次确认 + 近 7 天「本会拦截」统计）、
    `allow-hosts`、`protected-paths`、Agent 令牌（只显示一次）、按工具配置执行方式与 TTL。
- 控制台安全：HttpOnly + SameSite=Lax Cookie 会话；CSRF 双重提交；全量 `esc()` 转义 + CSP；
  管理员会话不能代批；审批人/管理员独立登录。
- 策略模式优先级：`AGENT_GATE_POLICY_MODE`（显式环境变量）> `guardrail-kit/state/mode.json`
  （控制台切换）> 默认 `enforce`。
- 审批方案写入「真正要执行的命令」（`receipt plan -- 下游 argv`）；审批详情展示工具参数。
- 版本管理：`src/version.mjs` 读取 `package.json`；`--version`；`/healthz.version`；`npm run version:check`。

### 修复

- `manual` / `dual` 模式下「执行变更」表单 `action` 为空的问题（参数名 `executeAction` → `action`）；
- `receipt plan` 日志目录按网关隔离，消除并发时共享日志覆写导致的偶发「预检未报告命中数」；
- CLI 入口守卫改用 `pathToFileURL` 比较，修复路径含中文/空格时 `node src/index.mjs` 静默不启动；
- 收件箱页透传 `flash` 消息；
- 新增 `AGENT_GATE_WORKDIR`（默认 agent-gate 根目录）：修复默认 `config/tools.json` 中相对路径适配器
  （`adapters/*.py`）在 receipt 工作目录下解析失败的问题，`receipt plan/run` 与 allow 转发统一以该目录为 `--cwd`；
- `config/approvers.json` 加入 `.gitignore`（含口令，不得入库）。

### 测试

- 46 → **62 条**（M3 端到端 11 + 版本一致性/CLI 4 + 默认配置相对路径回归 1）。

## v0.1.1（2026-12-14）· M2：审批闭环与受控执行（含 M2.1 审计补丁）

### 新增

- **审批状态机**：`pending → approved / rejected / expired → executed`；
- **四眼原则**：审批人、确认人、执行人都不得是 Agent 的 `owner_id`；
- **审批人身份**：简单账号 + 口令（scrypt + 每账号独立盐）+ 会话；
- **一次性执行令牌**：绑定 `request_id` + `command_sha256` + TTL，防重放/篡改/过期；
- **受控执行**：服务端调用 `receipt run --execute --json`，生产凭据只来自 `AGENT_GATE_EXEC_ENV_FILE`；
- **执行方式三选一**（按工具配置，默认 `auto`）：`auto` 批准即执行 / `manual` 手动触发 / `dual` 审批 + 双人确认；
- **TTL 按工具可配置**；过期不可批准、一键重新申请（不自动延期）、临近过期提示字段；
- **回滚数据层**：备份版本 + 回执版本 + 回滚包；**不自动回滚**；回滚留痕接口；
- **通用 Webhook** 通知（失败只记审计，不阻塞主流程）；
- **命令指纹**覆盖工具/参数/下游 argv/预检/预览/备份/回读/备份路径/回滚/范围，审批与执行两次比对。

### 修复（M2.1）

- `expect_hits: auto` 时锁定审批方案的 `observed_hits` 传 `--expect-hits`，审批后数据漂移即拒绝（TOCTOU）；
- 受控执行后调用 `receipt show --html` 生成单文件 HTML 回执并记入 `receipt_versions.html_path`；
- 非法 JSON 请求体返回 400（原为 500）；
- 补充托管凭据确实注入子进程的测试。

### 测试

- 28 → **46 条**（M2 端到端 12 + 补丁 5 + 单元 11）。

## v0.1.0（2026-12-14）· M1：MCP 安全网关 MVP

### 新增

- 新建独立仓库 `agent-gate`（Node 22 ESM + 内建 `node:sqlite`，零第三方依赖）；
- **Agent Token 鉴权**（入库只存 sha256）、绑定 `owner_id`、停用即失效；
- **策略复用** guardrail-kit 规则与状态；网关默认 `enforce`，内核/规则故障 fail-closed；
- **三路路由**：`allow` 转发下游（argv 逐元素、不过 shell）+ 审计；`deny` 拦截 + 可行动理由；
  `ask` → `receipt plan --json` 影响预览 → `pending` 审批单（绑定 `command_sha256` + TTL）；
- **中心审计**：SQLite 只追加（数据库层触发器禁 UPDATE/DELETE）+ `prev_hash`/`hash` 哈希链 + 检索与校验；
- 网关原生只读工具：`receipt_plan`、`gate_search_audit`、`gate_approval_status`、`gate_audit_verify`；
- 反向用例：未知工具、缺 plan、plan 不可提交、跨 Agent 越权、参数越界、dry-run、内核故障；
- `Dockerfile` + `docker-compose.yml`。

### 测试

- **28 条**（端到端 18 + 单元 10）。
