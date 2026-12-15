<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/brand/wordmark-light.svg" />
    <img alt="agent-gate" src="docs/brand/wordmark-dark.svg" width="100%" />
  </picture>
</p>

# agent-gate

> **MCP 安全网关**：让 Agent 只能「准备证据」，由人「扣扳机」，一切留痕。

[English](#english) | 中文 · [![CI](https://github.com/wenchvnhao-creator/agent-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/wenchvnhao-creator/agent-gate/actions/workflows/ci.yml)

`agent-gate` 是 [receipt](https://github.com/wenchvnhao-creator/receipt)（执行闸门 + 回执）与
[guardrail-kit](https://github.com/wenchvnhao-creator/guardrail-kit)（策略判定）之上的**平台层**：
它把两个零依赖内核编排成一个可远程接入的 MCP 网关——**鉴权 → 策略 → 路由（放行 / 拦截 / 挂起审批）→ 中心审计**。

> 核心主张：**Agent prepares, human executes, receipt proves.**

```bash
git clone https://github.com/wenchvnhao-creator/receipt.git
git clone https://github.com/wenchvnhao-creator/guardrail-kit.git
git clone https://github.com/wenchvnhao-creator/agent-gate.git
cd agent-gate && npm run demo    # 打开 http://127.0.0.1:8787（bob / bob-password-123）
```

![agent-gate 演示](docs/demo.gif)

> 演示自动预置：1 条人工待审批、1 条 **AI 自动批准并闭环**、DDL 拦截、只读放行；
> 详细步骤见 [docs/quickstart.md](docs/quickstart.md)，接真实数据库见 [docs/database-adapters.md](docs/database-adapters.md)。

---

## 一、它解决什么

| 问题 | agent-gate 的做法 |
|---|---|
| Agent 拿到数据库密码就能直连生产 | Agent 只持有**网关令牌**；生产凭据由服务端托管，Agent 零接触 |
| 高危命令靠人自觉不执行 | 策略引擎（guardrail-kit）**物理拦截**：`deny` 直接拒，`ask` 挂起等人工批准 |
| 审批只是「填个名字」 | 审批单绑定 `command_sha256` + 15 分钟 TTL，审批的是**可审查的影响预览**（`receipt plan`） |
| 出了事说不清谁干的 | 每次调用写**只追加 + 哈希链**的中心审计库，可检索、可校验、fail-closed |
| 误伤正常干活 | 规则内置误报反例；网关默认 `enforce`，需要校准时显式切 `dry-run` |

---

## 二、审批闭环与受控执行（M2）

```text
Agent ──ask──▶ 挂起 + receipt plan 影响预览 + 审批单 REQ-xxx（绑定 command_sha256 + TTL）
                     │
        ┌────────────┴────────────┐
        │ 审批人登录（账号+口令）    │  四眼原则：审批人 ≠ Agent 责任人
        └────────────┬────────────┘
                     ▼
        execution_mode 三选一（按工具配置，默认 auto）
          auto   批准即由服务端执行
          manual 批准返回一次性令牌，执行人调 /execute 才跑
          dual   审批 + 另一位责任人确认后才发令牌
                     │
                     ▼
        服务端 receipt run --execute --json（凭据只在服务端）
          预检(hits=N 二次复核) → 备份(非空+sha256) → 执行 → 回读(exit 0)
                     │
                     ▼
        回执 + 备份版本 + 回执版本入库；失败也出回执，**不自动回滚**
```

### 审批方式：人工审批 / AI 自动审批（按工具配置）

`approval_mode`（`human` 默认 / `ai`）决定 `ask` 级调用由谁批准：

| 审批方式 | 行为 |
|---|---|
| **`human`（人工审批，默认）** | 审批单进入收件箱，由审批人按四眼原则批准/拒绝；批准后按 `execution_mode`（auto/manual/dual）落地 |
| **`ai`（AI 自动审批）** | 由内置 **AI 审批官**（`ai-approver`）按 `auto_approve` 条件判定：**全部满足才自动批准**并走与人工完全相同的受控执行链路；任一不满足即 **fail-closed 转人工**（不做 AI 自动拒绝） |

AI 自动审批条件（`config/tools.json` 顶层 `auto_approve`，缺省 = 不启用 → 一律转人工）：

```json
{ "auto_approve": { "max_hits": 5, "scopes": ["record-only"], "rules": ["G7"] } }
```

- 条件：`observed_hits ≤ max_hits` **且** `scope ∈ scopes` **且** 触发规则 `∈ rules` **且** `execution_mode = auto`
  （`manual` / `dual` 需要人来拿执行令牌，AI 不代持 → 自动转人工）；
- 署名与留痕：AI 审批官固定署名 `ai-approver`；`approval_approved` 事件带 `auto_approved: true` 与判定理由；
  未通过时写 `ai_approval_fallback`（含逐条原因）；控制台详情页、收件箱、审计时间线都会标注「AI 自动批准 / AI 转人工」；
- 行为可预测、可审计（确定性策略）；后续可替换为外部 LLM 审批器，接口与审计不变。

**审批面接口**

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/auth/login` | 审批人账号 + 口令 → 会话令牌 |
| GET | `/approvals` `/approvals/:id` | 列表/详情（含 `expires_in_sec`、`expiring_soon`、`expired`、`reapply_hint`） |
| POST | `/approvals/:id/approve` | 批准（四眼原则校验；auto 立即执行，manual 发令牌，dual 待确认） |
| POST | `/approvals/:id/reject` | 拒绝 |
| POST | `/approvals/:id/confirm` | dual 模式的第二位责任人确认（确认后发令牌） |
| POST | `/approvals/:id/execute` | 携带 `exec_token` 执行（一次性、防重放、防篡改、过期作废） |
| POST | `/approvals/:id/reapply` | 过期后一键重新申请（不自动延期） |
| GET | `/rollback/:id` | 回滚包：备份版本、回执版本、回滚步骤与命令模板 |
| POST | `/rollback/:id/ack` | 人工回滚后留痕（系统不自动回滚） |

**安全链（任一不满足即 fail-closed）**：状态必须 `approved` → 重新计算命令指纹并与审批单比对 →
**锁定执行时的命中数**（`expect_hits: auto` 时取审批方案里的 `observed_hits`，数据漂移即拒绝）→
一次性令牌（存在/未用/未过期/指纹匹配）→ 生产凭据只来自 `AGENT_GATE_EXEC_ENV_FILE`，绝不回传 Agent →
执行后生成单文件 HTML 回执并记入版本管理。

## 三、治理控制台（M3 + 重设计）

现代极简安全台（Linear / Cloudflare 风格，**浅色 / 深色双主题**），服务端渲染 HTML、**不引入前端框架**，
挂在 `/ui/*`，与 JSON API 分离；所有交互（倒计时、主题切换、复制、沙盒演练、轻量轮询）由原生 JS 完成：

```text
浏览器 → /ui/login（统一登录：审批人账号+口令 / 管理员令牌 两个 Tab）
   ├─ /ui/                 安全态势总览：待拍板/已拦截/已闭环/审计链健康 4 张态势卡
   │                        + 待处理队列 + 实时安全动态（人话）+「三步看懂」+ 沙盒演练
   ├─ /ui/approvals        审批收件箱：参数摘要、命中/期望、倒计时；临近过期/已过期弹窗 + 一键重新申请
   ├─ /ui/approvals/:id    审批决策驾驶舱：人话标题 + 5 步生命周期条 + SQL 高亮 + 影响预览
   │                        + 右侧粘性决策栏（倒计时进度条 + 安全自检清单 + 批准/拒绝/确认/执行）
   ├─ /ui/audit            审计与时间线：按审批单聚合「故事线」+ 登录噪音折叠 + 原始表视图 + 哈希链校验
   ├─ /ui/rollback         回滚与快照：备份/回执版本、4 步人工回滚指引、命令模板、留痕（不自动回滚）
   └─ /ui/policies         策略与接入：模式切换（切 enforce 二次确认 + 7 天「本会拦截」统计）、
                           Agent 接入向导（一键复制 MCP 配置）、allow-hosts、protected-paths、
                           Agent 令牌（只显示一次）、**审批方式与 AI 审批官**（条件说明 + 按工具配置
                           人工/AI 审批、执行方式与 TTL）、内置规则速览
```

**控制台安全**：
- 审批人会话用 **HttpOnly + SameSite=Lax Cookie**；管理会话用独立 Cookie（管理令牌不落浏览器存储）；
- 所有 POST 动作校验 **CSRF 双重提交令牌**（`_csrf` 隐藏字段 === Cookie），缺失/错误一律 403；
- 所有动态内容 `esc()` 转义；CSP `default-src 'self'; style-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'`；
- 管理员会话**不能审批**（审批动作必须用审批人会话，四眼原则照旧）；
- 回滚包下载需 `?confirm=yes` 二次确认；回滚留痕写入只追加审计；
- `/ui/api/summary`（轮询摘要）与 `/ui/api/sandbox`（沙盒演练）均要求会话 + CSRF。

**鸿蒙 PC / 桌面客户端**：控制台已提供 PWA 能力（`manifest.webmanifest` + Service Worker 只缓存静态资源、192/512 图标、
快捷方式、标题待审批计数、桌面快捷键 `g/a/u/r/p/t/?`、打印样式）；同时提供 **ArkTS + ArkWeb 原生鸿蒙 PC 壳工程**
[`harmony/`](harmony)（DevEco Studio 构建，可上架华为应用市场）。详见 [docs/harmonyos-pc.md](docs/harmonyos-pc.md)。

> 策略模式优先级：`AGENT_GATE_POLICY_MODE`（显式环境变量）> `guardrail-kit/state/mode.json`（控制台切换）> 默认 `enforce`。
> 用环境变量固定模式时，控制台会拒绝切换并提示。

## 四、三条路由

```text
Agent ──POST /mcp──▶ 鉴权(Agent Token) ──▶ 策略(guardrail-kit) ──▶ 路由
                                                                   ├─ allow → 转发下游工具 + 审计
                                                                   ├─ deny  → 拦截 + 可行动理由 + 审计
                                                                   └─ ask   → receipt plan 生成影响预览
                                                                              → 落 pending 审批单(REQ-xxx)
                                                                              → 返回审批单号与 plan 路径
```

**Fail-Closed 铁律**：策略内核加载失败、规则抛错、审计写入失败 → 一律拒绝（`GATE-FAULT` / `GATE-PLAN-FAULT` / `-32603`）。

---

## 五、快速开始

### 方式 A：一键演示（推荐先看效果）

```bash
cd agent-gate
npm run demo            # 首次自动初始化 data/demo 并预置演示数据
# 浏览器打开 http://127.0.0.1:8787
# 审批人 bob / bob-password-123  ·  管理员令牌 demo-admin-token-9876543210
# MCP 端点 http://127.0.0.1:8787/mcp  ·  Bearer demo-agent-token-0123456789
npm run demo -- --reset # 清空演示数据重新开始
```

Docker 零配置演示（镜像内自带 Python；构建上下文是父目录，需要同级放好 receipt / guardrail-kit）：

```bash
docker compose -f docker-compose.demo.yml up --build
```

### 方式 B：正式启动

```bash
cd agent-gate
cp config/agents.example.json config/agents.json          # 填入真实随机令牌
cp config/approvers.example.json config/approvers.json    # 审批人账号（口令请改强）
export AGENT_GATE_ADMIN_TOKEN="$(openssl rand -hex 32)"
node src/index.mjs
```

健康检查：

```bash
node src/index.mjs --version          # agent-gate 0.5.0
curl -s localhost:8787/healthz | jq
# {"ok":true,"version":"0.5.0","policy_ready":true,"rules_version":"k1.0.0","tools":["db.execute","fs.read"]}
```

MCP 客户端（Claude Code / Cursor / DSH）配置（控制台「策略与接入」可一键复制）：

```json
{ "mcpServers": { "gate": { "url": "http://127.0.0.1:8787/mcp",
    "headers": { "Authorization": "Bearer <agent-token>" } } } }
```

生产 Docker：

```bash
cp .env.example .env && echo "AGENT_GATE_ADMIN_TOKEN=$(openssl rand -hex 32)" > .env
docker compose up --build
```

### 文档导航

| 文档 | 内容 |
|---|---|
| [docs/quickstart.md](docs/quickstart.md) | 3 分钟上手：演示 → 控制台 → 接入 Claude Code / Cursor / DSH → dry-run 校准 → 常见问题 |
| [docs/database-adapters.md](docs/database-adapters.md) | 接真实数据库：适配器契约（预检/预览/备份/回读/执行/回滚）、SQLite 已验证示例、PostgreSQL 模板、MySQL 映射、上线检查清单 |
| [docs/harmonyos-pc.md](docs/harmonyos-pc.md) | 鸿蒙 PC 端：浏览器/PWA 使用、原生 ArkTS+ArkWeb 壳工程构建与上架、验收清单 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更记录 |

---

## 六、暴露的工具

**网关原生（只读）**

| 工具 | 作用 |
|---|---|
| `receipt_plan` | 只读预检 + 预览 → Markdown 变更方案（不写事实源、不改数据） |
| `gate_search_audit` | 检索中心审计（按 Agent / 动作 / 规则 / 关键词 / 时间） |
| `gate_approval_status` | 查自己的审批单状态（跨 Agent 越权被拒） |
| `gate_audit_verify` | 校验中心审计哈希链，返回事件数、链尾摘要与问题列表 |

**下游工具**（`config/tools.json` 显式登记，未登记一律 `GATE-UNKNOWN-TOOL`）

| 工具 | 说明 |
|---|---|
| `db.execute` | 执行一条 SQL；带 WHERE 的 DML 触发 `ask` → 生成审批单 |
| `fs.read` | 只读文件（`allow` 直接转发） |

真实数据库示例（`examples/`，通过 `AGENT_GATE_TOOLS_FILE` 加载）：

| 配置 | 工具 | 说明 |
|---|---|---|
| `examples/sqlite/tools.json` | `sqlite.execute` | **已验证**：真实 SQLite 预检/备份/执行/回读 + 回滚脚本 + 端到端测试 |
| `examples/postgres/tools.json` | `postgres.execute` | PostgreSQL 模板（`psql`；凭据经 `AGENT_GATE_EXEC_ENV_FILE` 注入 `PGDSN`） |

---

## 七、配置

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `AGENT_GATE_HOST` / `AGENT_GATE_PORT` | `127.0.0.1` / `8787` | 监听地址（容器内用 `0.0.0.0`） |
| `AGENT_GATE_DB` | `./data/agent-gate.sqlite` | 中心审计库（SQLite，WAL） |
| `AGENT_GATE_ADMIN_TOKEN` | 空 | 管理面令牌；**不设置则 `/approvals`、`/audit` 一律 403** |
| `AGENT_GATE_TOOLS_FILE` | `./config/tools.json` | 下游工具注册表；顶层 `auto_approve` 配置 AI 自动审批条件，工具级 `approval_mode` 选 `human`/`ai` |
| `AGENT_GATE_DEMO_DIR` | `./data/demo` | `npm run demo` 的隔离演示目录 |
| `AGENT_GATE_WORKDIR` | agent-gate 根目录 | 下游工具与预检/备份/回读命令的工作目录（相对路径的基准） |
| `AGENT_GATE_AGENTS_FILE` | `./config/agents.json` | Agent 名单（令牌入库只存 sha256） |
| `AGENT_GATE_POLICY_MODE` | 空 | `enforce` / `dry-run`；留空时跟随 `guardrail-kit/state/mode.json`（控制台切换），文件缺失默认 `enforce` |
| `AGENT_GATE_APPROVERS_FILE` | `./config/approvers.json` | 审批人名单（口令 scrypt + 盐，只存散列） |
| `AGENT_GATE_SESSION_TTL_SEC` | `3600` | 审批人会话有效期 |
| `AGENT_GATE_WEBHOOK_URL` | 空 | 通用 Webhook（审批/执行事件；失败只记审计，不阻塞） |
| `AGENT_GATE_EXEC_ENV_FILE` | 空 | 服务端托管的生产凭据（JSON），只进 receipt 子进程环境 |
| `AGENT_GATE_APPROVAL_TTL_SEC` | `900` | 审批单有效期 |
| `GUARDRAIL_HOME` | `../guardrail-kit` | 策略内核位置 |
| `RECEIPT_CLI` / `RECEIPT_PYTHON` / `RECEIPT_CWD` | `../receipt/cli.py` / `python3` / `../receipt` | 执行闸门位置 |

---

## 八、审计与安全

- `audit_events` 表在**数据库层**用 `BEFORE UPDATE/DELETE` 触发器直接 `ABORT`——只追加不靠应用自觉；
- 每行带 `prev_hash` / `hash`（`seq` 由库分配，不参与哈希），`gate_audit_verify` 与 `GET /audit` 可校验链完整性；
- 令牌只存 `sha256`；停用 Agent 立即失效；审批人口令用 scrypt + 每账号独立盐；
- 一次性执行令牌绑定 `request_id` + `command_sha256` + TTL：重放、篡改、过期一律拒绝；
- 下游 argv **逐元素传递、绝不经过 shell**；`{placeholder}` 每个替换成一个 argv 元素；
- 请求体上限 1 MB；管理面与数据面令牌分离。

---

## 九、版本管理

### 当前版本

| 组件 | 版本 | 标签 | 说明 |
|---|---|---|---|
| **agent-gate** | **v0.6.0** | `v0.6.0` | 本仓库：MCP 网关 + 审批闭环（人工/AI 审批）+ 受控执行 + 治理控制台 + 一键演示/真实 DB 适配器 + 鸿蒙 PC 端（PWA + ArkTS 壳工程） |
| receipt | v1.0.1 | `v1.0.1` | 执行闸门与回执（依赖其 `run` / `plan` / `show --json` 契约与 `--html`） |
| guardrail-kit | v0.1.8 | `v0.1.8` | 策略判定（依赖其规则表与 `setAuditSink`，需 ≥ v0.1.7） |

**里程碑与版本对照**：M1 → `v0.1.0`；M2 + M2.1 → `v0.1.1`；M3 → `v0.2.0`；M3.1 控制台重设计 → `v0.3.0`；M3.2 审批方式（AI/人工）→ `v0.4.0`；M3.3 发布就绪 → `v0.5.0`；M3.4 鸿蒙 PC 端（PWA + 原生壳工程）→ `v0.6.0`；M4 起 → `v0.7.0+`。

### 规则

- 遵循 **SemVer**（详见 `CHANGELOG.md` 顶部）：MAJOR 不兼容的协议/数据模型变更；MINOR 向后兼容的新能力；PATCH 修复与安全补丁；
- **单一事实源是 `package.json`**：源码经 `src/version.mjs` 读取，不在代码里重复硬编码；
- 运行时可见：`node src/index.mjs --version`、`GET /healthz` 的 `version`、MCP `initialize` 的 `serverInfo.version`；
- 每个版本对应一个**注释标签** `vX.Y.Z` 与 `CHANGELOG.md` 顶部条目；
- 内核依赖：升级 `receipt`（`--json` 契约）或 `guardrail-kit`（`setAuditSink` / 规则表）前先跑全量测试；
- 发布前跑 `npm run version:check`：校验 `package.json`、`CHANGELOG.md`、git 标签三者一致。

### 发布流程

1. 更新 `package.json` 的 `version` 与 `CHANGELOG.md` 顶部条目；
2. 跑全量测试与发布自检（`release_check.py`）；
3. 提交并打标签：`git tag -a vX.Y.Z -m "vX.Y.Z：..."`；
4. `npm run version:check` 校验一致性。

## 十、测试

```bash
node --test test/*.test.mjs     # 86 条：M1 18 + M2 18 + M3 11 + 控制台重设计 9 + AI 审批 8 + SQLite 适配器 3 + PWA/鸿蒙 PC 4 + 版本/CLI 4 + 单元 11
npm run version:check           # 版本一致性：package.json / CHANGELOG.md / git 标签
```

M1 覆盖：无 Token 401 / DDL deny / 带 WHERE DML 生成审批单与 plan.md / allow 转发 /
误伤反例（`grep "delete from"` 放行）/ 未知工具 / 缺 plan / plan 不可提交 / 跨 Agent 越权 /
参数越界 / dry-run / 策略内核故障 fail-closed / 管理面鉴权 / 审计哈希链健康。

M2 覆盖：登录与登出 / auto 批准即执行并闭环 / 四眼原则（责任人审批·确认·执行均被拒）/
manual 一次性令牌与重放被拒 / dual 双人确认 / 审批后篡改参数被拒（GATE-TAMPERED）/
过期不可批准 + 一键重新申请 + 临近过期提示 / 拒绝后不可再批 / 回读失败未闭环且不自动回滚 +
回滚留痕 / 零凭据外泄 + 凭据确实注入子进程 / Webhook 事件与失败不阻塞 / 审批单详情字段 /
**数据漂移防护（observed_hits 锁定）** / **HTML 回执落盘** / 非法 JSON 返回 400。

M3 覆盖：未登录重定向与登录/登出 / 收件箱与详情（临近过期弹窗、已过期弹窗 + 一键重新申请）/
浏览器闭环（批准 → 执行 → 审计流哈希链 → HTML 回执 → 回滚页 → 留痕）/ manual 令牌与重放被拒 /
dual 双人确认 / 四眼原则（责任人不能审批、管理员不能代批）/ CSRF 缺失与错误 403 /
XSS 转义 / 切 enforce 二次确认与「本会拦截」统计 / 白名单·保护目录·Agent 令牌·工具策略管理 /
JSON API 未受影响。

控制台重设计覆盖：统一登录与双主题静态资源 / 态势总览（4 态势卡 + 待处理队列 + 人话动态 + 沙盒入口）/
决策驾驶舱（生命周期步骤条、安全自检、SQL 高亮、人话标题）/ 审计故事时间线与原始表视图 /
沙盒演练（deny 只写审计、ask 生成真实待审批单、无 CSRF 403、未登录不可用）/ 回滚 4 步指引 /
策略接入向导（MCP 配置片段含新令牌）/ 审批人导航不显示管理入口与权限跳转。

AI 审批覆盖：条件满足自动批准并受控执行闭环 / 命中数超限转人工（人工仍可批准）/
manual 执行方式转人工 / 范围或规则不匹配转人工 / 未配置 auto_approve fail-closed 转人工 /
默认人工审批不受影响 / 控制台切换审批方式并标注 AI 审批官 / 沙盒演练在 AI 模式下自动闭环。

真实 SQLite 适配器覆盖：预检 `hits=N` → 批准 → 备份 JSON → 执行 → 回读 0 残留 → HTML 回执 /
人工回滚脚本还原数据 / 审批后数据漂移被拒（命中数锁定）/ 预检 SQL 写错 fail-closed 不建审批单。

PWA / 鸿蒙 PC 覆盖：manifest 字段/图标可访问/快捷方式 / Service Worker 版本化缓存且只缓存静态资源与离线提示页 /
HTML 的 manifest·theme-color·apple-touch-icon 接入 / 快捷键·SW 注册·打印样式·图标资源。

---

## 十一、边界

- 审批人是**简单账号 + 口令**（M4 换 OIDC/SAML）；无 RBAC，审批人可见全部待审批单；
- AI 审批官是**确定性策略**（`auto_approve` 条件），不是外部 LLM；不自动拒绝，只做「条件满足自动批准 / 否则转人工」；
- 控制台为服务端渲染（总览 + 审批 + 审计 + 回滚 + 策略 5 个视图），无前端框架、无 WebSocket 推送（8s 轻量轮询）、无移动端专门适配；
- Docker 构建上下文为父目录，需要同级的 `receipt` / `guardrail-kit`（三仓并列克隆）；`examples/postgres` 为模板、本机未连真实 PG 验证（SQLite 示例已跑通并测试）；
- 鸿蒙 PC 原生壳工程 `harmony/` 按 API 12+ 编写，**提交时本机无 DevEco/HarmonyOS SDK/真机，未编译与真机验证**；PWA 能力已自动化测试；鸿蒙 PC 验收清单见 docs/harmonyos-pc.md；
- 单进程、单库、无多租户；中心审计为 SQLite MVP，存储接口已抽离，可换 PostgreSQL；
- **不自动回滚**：只提供回滚页、回滚包与版本管理，回滚由人工执行并留痕；
- `manual` 模式的执行令牌**只在批准页显示一次**，离开页面后需重新申请（不落库明文）。

---

<a id="english"></a>

## English (brief)

`agent-gate` is the platform layer on top of **receipt** (execution gate + receipts) and **guardrail-kit** (policy).
It is an MCP security gateway: authenticate agents by token, evaluate every tool call against the policy engine,
then route to **allow** (forward + audit), **deny** (block with an actionable reason) or **ask** (generate a
read-only impact preview with `receipt plan`, create a pending approval bound to a command digest + TTL).
Everything lands in an append-only, hash-chained audit store; any fault in policy or audit fails **closed**.

## License

Apache-2.0 — see [LICENSE](LICENSE).
