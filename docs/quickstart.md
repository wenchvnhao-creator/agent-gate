# 3 分钟上手（Quickstart）

> 目标：先**零配置**看到拦截 / 审批 / 受控执行 / 回执 / 审计，再把它接到你自己的 MCP 客户端。

## 0. 前置

- **Node.js ≥ 22.5**（使用内建 `node:sqlite`；会看到 ExperimentalWarning，属正常）
- **Python 3.10+**（`receipt` CLI）
- 把三个仓库克隆到**同一父目录**：

```bash
git clone https://github.com/wenchvnhao-creator/receipt.git
git clone https://github.com/wenchvnhao-creator/guardrail-kit.git
git clone https://github.com/wenchvnhao-creator/agent-gate.git
cd agent-gate
```

## 1. 本机一键体验（推荐）

```bash
npm run demo
```

脚本会做四件事：初始化隔离演示目录 `data/demo/` → 启动网关 → 预置演示数据 → 打印访问信息：

| 角色 | 入口 | 凭据 |
|---|---|---|
| 审批人 | `http://127.0.0.1:8787`（审批人登录 Tab） | `bob / bob-password-123`（`carol / carol-password-123`；`alice-owner` 用于四眼演示） |
| 管理员 | 登录页切「管理员登录」Tab | `demo-admin-token-9876543210` |
| Agent（MCP） | `http://127.0.0.1:8787/mcp` | `Authorization: Bearer demo-agent-token-0123456789` |

预置数据：1 条**人工待审批**（`DEMO-1001`）、1 条 **AI 自动批准并闭环**（`DEMO-1002`）、1 条 DDL 拦截、1 条只读放行。

想重新开始：`npm run demo -- --reset`；换端口：`AGENT_GATE_PORT=8788 npm run demo`。

### Docker 体验（自带 Python，无需本机环境）

```bash
docker compose -f docker-compose.demo.yml up --build
```

> 构建上下文是父目录，因此仍需同级放好 `receipt` / `guardrail-kit`。

## 2. 看一遍控制台就能懂

1. **安全态势总览** `/ui/`：4 张态势卡 + 待处理队列 + 实时动态 + **沙盒演练**（点一下就能现场触发拦截 / 待审批）；
2. **审批收件箱** → 打开 `REQ-…`：看 SQL、影响预览、回滚方案、倒计时与安全自检 → 点「✓ 批准」；
3. **审计与时间线**：一笔变更的完整故事（申请 → 批准 → 执行 → 回执），哈希链校验；
4. **回滚与快照**：备份/回执版本、4 步人工回滚指引（系统**不自动回滚**）；
5. **策略与接入**：审批方式（人工 / AI 自动）、执行方式（auto/manual/dual）、TTL、白名单、Agent 令牌、MCP 配置片段。

## 3. 接入你的 MCP 客户端

管理员登录 → **策略与接入** → 新增 Agent → 复制「MCP 接入配置」，粘贴到客户端：

```json
{
  "mcpServers": {
    "agent-gate": {
      "url": "http://127.0.0.1:8787/mcp",
      "headers": { "Authorization": "Bearer <agent-token>" }
    }
  }
}
```

- **Claude Code**：写入项目 `.mcp.json` 或 `claude mcp add --transport http agent-gate http://127.0.0.1:8787/mcp --header "Authorization: Bearer <token>"`；
- **Cursor**：Settings → MCP → Add Server（同上 JSON）；
- **DSH**：在 MCP 连接配置中填同一 URL + Header。

客户端刷新后应能看到工具：`receipt_plan`、`gate_search_audit`、`gate_approval_status`、`gate_audit_verify` 以及你登记的下游工具（默认 `db.execute`、`fs.read` 是演示工具）。

### 直接用 curl 试一次 MCP

```bash
# 只读工具：直接放行
curl -s http://127.0.0.1:8787/mcp \
  -H "Authorization: Bearer demo-agent-token-0123456789" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"fs.read","arguments":{"path":"data/demo/docs/guide.md"}}}'

# 高危 DDL：被直接拦截（G1）
curl -s http://127.0.0.1:8787/mcp \
  -H "Authorization: Bearer demo-agent-token-0123456789" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"db.execute","arguments":{"sql":"DROP TABLE users"}}}'

# 带 WHERE 的 DML：生成审批单（G7）→ 去控制台批准
curl -s http://127.0.0.1:8787/mcp \
  -H "Authorization: Bearer demo-agent-token-0123456789" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"db.execute","arguments":{"sql":"UPDATE users SET status='"'"'x'"'"' WHERE id = 1","ticket_id":"T-1"}}}'
```

## 4. 接你自己的工具与数据库

默认 `config/tools.json` 里的 `db.execute` 用的是**占位适配器**（不连库，仅演示链路）。接真实数据库：

- 已验证示例（SQLite，可直接跑）：[`examples/sqlite`](../examples/sqlite) —— 见 [database-adapters.md](database-adapters.md)；
- PostgreSQL 模板：[`examples/postgres`](../examples/postgres)；
- 改 `AGENT_GATE_TOOLS_FILE` 指向你的 `tools.json`，用 `AGENT_GATE_EXEC_ENV_FILE` 注入数据库凭据（绝不放进 Agent 参数）。

## 4.5 鸿蒙 PC / 桌面客户端

- **鸿蒙 PC 浏览器 + PWA**：直接打开控制台；支持「添加到桌面」后独立窗口打开，桌面快捷键 `g/a/u/r/p/t/?`，标题显示待审批数，支持打印；
- **原生鸿蒙 PC 壳应用**：见 [`docs/harmonyos-pc.md`](harmonyos-pc.md) 与 [`harmony/`](../harmony)（ArkTS + ArkWeb，DevEco Studio 构建，可上架华为应用市场）；
- 详细步骤、HTTP/HTTPS 注意、验收清单都在 [`docs/harmonyos-pc.md`](harmonyos-pc.md)。

## 5. 从 dry-run 到 enforce

1. 管理员 → 策略与接入 → 切到 **dry-run**（命中只记审计、不拦截）；
2. 让 Agent 正常跑一周，在审计流查看「本会拦截」记录，确认没有误伤；
3. 回到策略页 → 切到 **enforce**（需二次确认，并展示近 7 天「本会拦截」统计）；或先用配置 `AGENT_GATE_POLICY_MODE=dry-run` 固定观察模式。

## 6. 停止与清理

- `Ctrl+C` 停止演示；演示数据全部在 `data/demo/`，可随时删除或 `npm run demo -- --reset`；
- 生产模式请用 `config/agents.json`、`config/approvers.json`（均已在 `.gitignore` 中，含凭据不要提交）。

## 常见问题

| 现象 | 处理 |
|---|---|
| 启动报「找不到 guardrail-kit / receipt」 | 把三个仓库放在同一父目录，或用 `GUARDRAIL_HOME` / `RECEIPT_CLI` 指定路径 |
| 端口被占用 | `AGENT_GATE_PORT=8788 npm run demo`，或停掉占用 8787 的进程 |
| `ExperimentalWarning: SQLite` | Node 22 内建 SQLite 的提示，可忽略 |
| 浏览器打开后要求登录 | 审批人用 `bob / bob-password-123`（演示）；登录页切「管理员登录」用管理令牌 |
| 想让同网段其他人访问 | 设 `AGENT_GATE_HOST=0.0.0.0`；**注意**：这会把控制台暴露到网络，请先改掉演示口令与管理令牌、并放在可信网络/反向代理后 |
| 审批人收不到通知 | Webhook 可选：设 `AGENT_GATE_WEBHOOK_URL`；未配置时控制台收件箱就是通知中心 |
