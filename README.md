# agent-gate

> **MCP 安全网关**：让 Agent 只能「准备证据」，由人「扣扳机」，一切留痕。

[English](#english) | 中文

`agent-gate` 是 [receipt](https://github.com/wenchvnhao-creator/receipt)（执行闸门 + 回执）与
[guardrail-kit](https://github.com/wenchvnhao-creator/guardrail-kit)（策略判定）之上的**平台层**：
它把两个零依赖内核编排成一个可远程接入的 MCP 网关——**鉴权 → 策略 → 路由（放行 / 拦截 / 挂起审批）→ 中心审计**。

> 核心主张：**Agent prepares, human executes, receipt proves.**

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

## 三、三条路由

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

## 四、快速开始

```bash
cd agent-gate
cp config/agents.example.json config/agents.json   # 填入真实随机令牌
export AGENT_GATE_ADMIN_TOKEN="$(openssl rand -hex 32)"
node src/index.mjs
```

健康检查与接入：

```bash
curl -s localhost:8787/healthz | jq
# {"ok":true,"policy_ready":true,"rules_version":"k1.0.0","tools":["db.execute","fs.read"]}
```

MCP 客户端（Claude Code / Cursor / DSH）配置：

```json
{ "mcpServers": { "gate": { "url": "http://127.0.0.1:8787/mcp",
    "headers": { "Authorization": "Bearer <agent-token>" } } } }
```

Docker：

```bash
cp .env.example .env && echo "AGENT_GATE_ADMIN_TOKEN=$(openssl rand -hex 32)" > .env
docker compose up --build
```

---

## 五、暴露的工具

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

---

## 六、配置

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `AGENT_GATE_HOST` / `AGENT_GATE_PORT` | `127.0.0.1` / `8787` | 监听地址（容器内用 `0.0.0.0`） |
| `AGENT_GATE_DB` | `./data/agent-gate.sqlite` | 中心审计库（SQLite，WAL） |
| `AGENT_GATE_ADMIN_TOKEN` | 空 | 管理面令牌；**不设置则 `/approvals`、`/audit` 一律 403** |
| `AGENT_GATE_TOOLS_FILE` | `./config/tools.json` | 下游工具注册表 |
| `AGENT_GATE_AGENTS_FILE` | `./config/agents.json` | Agent 名单（令牌入库只存 sha256） |
| `AGENT_GATE_POLICY_MODE` | `enforce` | `enforce` / `dry-run`（dry-run 只记审计、仍放行） |
| `AGENT_GATE_APPROVERS_FILE` | `./config/approvers.json` | 审批人名单（口令 scrypt + 盐，只存散列） |
| `AGENT_GATE_SESSION_TTL_SEC` | `3600` | 审批人会话有效期 |
| `AGENT_GATE_WEBHOOK_URL` | 空 | 通用 Webhook（审批/执行事件；失败只记审计，不阻塞） |
| `AGENT_GATE_EXEC_ENV_FILE` | 空 | 服务端托管的生产凭据（JSON），只进 receipt 子进程环境 |
| `AGENT_GATE_APPROVAL_TTL_SEC` | `900` | 审批单有效期 |
| `GUARDRAIL_HOME` | `../guardrail-kit` | 策略内核位置 |
| `RECEIPT_CLI` / `RECEIPT_PYTHON` / `RECEIPT_CWD` | `../receipt/cli.py` / `python3` / `../receipt` | 执行闸门位置 |

---

## 七、审计与安全

- `audit_events` 表在**数据库层**用 `BEFORE UPDATE/DELETE` 触发器直接 `ABORT`——只追加不靠应用自觉；
- 每行带 `prev_hash` / `hash`（`seq` 由库分配，不参与哈希），`gate_audit_verify` 与 `GET /audit` 可校验链完整性；
- 令牌只存 `sha256`；停用 Agent 立即失效；审批人口令用 scrypt + 每账号独立盐；
- 一次性执行令牌绑定 `request_id` + `command_sha256` + TTL：重放、篡改、过期一律拒绝；
- 下游 argv **逐元素传递、绝不经过 shell**；`{placeholder}` 每个替换成一个 argv 元素；
- 请求体上限 1 MB；管理面与数据面令牌分离。

---

## 八、测试

```bash
node --test test/*.test.mjs     # 46 条：M1 端到端 18 + M2 端到端 17 + 单元 11
```

M1 覆盖：无 Token 401 / DDL deny / 带 WHERE DML 生成审批单与 plan.md / allow 转发 /
误伤反例（`grep "delete from"` 放行）/ 未知工具 / 缺 plan / plan 不可提交 / 跨 Agent 越权 /
参数越界 / dry-run / 策略内核故障 fail-closed / 管理面鉴权 / 审计哈希链健康。

M2 覆盖：登录与登出 / auto 批准即执行并闭环 / 四眼原则（责任人审批·确认·执行均被拒）/
manual 一次性令牌与重放被拒 / dual 双人确认 / 审批后篡改参数被拒（GATE-TAMPERED）/
过期不可批准 + 一键重新申请 + 临近过期提示 / 拒绝后不可再批 / 回读失败未闭环且不自动回滚 +
回滚留痕 / 零凭据外泄 + 凭据确实注入子进程 / Webhook 事件与失败不阻塞 / 审批单详情字段 /
**数据漂移防护（observed_hits 锁定）** / **HTML 回执落盘** / 非法 JSON 返回 400。

---

## 九、边界

- 审批人是**简单账号 + 口令**（M4 换 OIDC/SAML）；无 RBAC，审批人可见全部待审批单；
- 无 Web 控制台（M3）：当前审批通过 HTTP API 完成，回滚包以 JSON 提供；
- 单进程、单库、无多租户；中心审计为 SQLite MVP，存储接口已抽离，可换 PostgreSQL；
- **不自动回滚**：只提供回滚包、版本管理与留痕接口。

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
