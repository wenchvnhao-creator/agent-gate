# 接真实数据库：适配器契约与模板

`agent-gate` 不直接连数据库：**受控执行的四道门槛由适配器脚本完成**（与 `receipt` 的契约一致）。
你只需要为每个工具准备 3–6 个小脚本，然后在 `tools.json` 里登记。

## 1. 适配器契约（六件事）

| 脚本 | 作用 | 契约 / 要求 | 运行时机 |
|---|---|---|---|
| `precheck` | 只读预检，估算影响行数 | **必须输出一行 `hits=<整数>`**；退出 0 | `receipt plan`（生成审批单）与 `receipt run`（执行前再次校验，且与审批时锁定的命中数比对） |
| `preview` | 只读预览，给审批人看样例行 | 退出 0，输出人类可读文本（写进方案与回执） | `receipt plan` |
| `backup` | 导出将被修改的数据 | 把备份写到网关传入的 `{__backup_to}` 路径；**文件必须存在且非空**；退出 0 | `receipt run`（执行前，失败即中止，不会执行任何变更） |
| `verify` | 执行后回读 | 退出 0 = 回读一致；非 0 = 未闭环（仍出回执，**不自动回滚**） | `receipt run`（执行后） |
| `exec` | 真正执行变更 | 退出 0 = 成功；非 0 = 失败 | `receipt run`（四道门槛通过后） |
| `rollback` | 人工回滚 | **系统永不自动调用**；由人在维护窗口执行，并在控制台登记留痕 | 人工 |

关键约束：

- `precheck` 的 `count_sql` 必须与被执行的变更**语义一致**（例如 `UPDATE ... WHERE status='pending'` ↔ `SELECT COUNT(*) ... WHERE status='pending'`）；
- 网关会在审批时记录 `observed_hits`，执行前再次预检并锁定同一数值——**审批后数据漂移会被拒绝**（防 TOCTOU）；
- 数据库凭据只放在 **`AGENT_GATE_EXEC_ENV_FILE`**（服务端 JSON 环境文件，只注入 receipt 子进程），**不要**写进 `tools.json`，也绝不进 Agent 参数；
- 适配器命令以 `AGENT_GATE_WORKDIR`（默认 agent-gate 根目录）为工作目录，可写相对路径；
- 失败即 fail-closed：预检/备份失败不会进入执行；回读失败会标记「未闭环」。

## 2. 已验证示例：SQLite（可直接跑）

[`examples/sqlite`](../examples/sqlite) 是一套**真实连 SQLite 文件**的完整适配器，并有端到端测试（`test/sqlite_adapter.test.mjs`）：
真实执行 `UPDATE`、备份整表 JSON、回读、生成回执、并用 `rollback.py` 人工还原。

### 跑一遍

```bash
# 1) 造一个演示库（users 4 行，其中 pending 3 行）
python3 examples/sqlite/seed.py data/demo-sqlite/app.db

# 2) 用 SQLite 工具配置启动网关（演示数据目录与默认 demo 分开）
AGENT_GATE_DB=data/demo-sqlite/gate.sqlite \
AGENT_GATE_TOOLS_FILE=examples/sqlite/tools.json \
AGENT_GATE_AGENTS_FILE=data/demo/agents.json \
AGENT_GATE_APPROVERS_FILE=data/demo/approvers.json \
AGENT_GATE_ADMIN_TOKEN=demo-admin-token-9876543210 \
node src/index.mjs
```

> 如果没先跑过 `npm run demo`，把 `data/demo/agents.json`、`data/demo/approvers.json` 改用 `config/agents.example.json` 等模板自行准备。

### 通过 MCP 触发一次受控变更

```bash
curl -s http://127.0.0.1:8787/mcp \
  -H "Authorization: Bearer demo-agent-token-0123456789" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0", "id": 1, "method": "tools/call",
    "params": { "name": "sqlite.execute", "arguments": {
      "db": "data/demo-sqlite/app.db",
      "table": "users",
      "sql": "UPDATE users SET status='"'"'migrated'"'"' WHERE status='"'"'pending'"'"'",
      "count_sql": "SELECT COUNT(*) FROM users WHERE status='"'"'pending'"'"'",
      "verify_sql": "SELECT COUNT(*) FROM users WHERE status='"'"'pending'"'"'",
      "ticket_id": "SQL-1001"
    } }
  }'
```

预期：返回 `action: "ask"`、`plan.observed_hits: 3`、审批单号与 plan 路径；
去控制台用 `bob` 批准 → 服务端按 `precheck → backup → exec → verify` 执行 → HTTP 200 `closed`，并生成回执。
之后数据里 `pending` 为 0、`migrated` 为 3；备份 JSON 在 `data/demo-sqlite/backups/REQ-*.bak`。

### 人工回滚（系统不会自动做）

```bash
python3 examples/sqlite/rollback.py data/demo-sqlite/app.db users <备份文件路径>
# 然后在控制台 回滚与快照 页点击「记录回滚留痕」
```

### 数据漂移演示（可选）

审批单生成后，往库里再插一条 `pending` 行，再点批准：执行前预检会得到 4 ≠ 锁定的 3，执行被拒、数据零变更，审批单记为未闭环。

## 3. PostgreSQL 模板

[`examples/postgres`](../examples/postgres) 使用 `psql` 实现同一套契约（`bash` 脚本）。**模板未在本机连接真实 PG 验证**（环境无 psql），请先在测试库验证。

准备凭据文件（**不要提交**）：

```json
// config/exec-env.json  →  AGENT_GATE_EXEC_ENV_FILE=config/exec-env.json
{ "PGDSN": "postgresql://gateway_user:change-me@db.example.internal:5432/appdb?sslmode=require" }
```

启动：

```bash
AGENT_GATE_EXEC_ENV_FILE=config/exec-env.json \
AGENT_GATE_TOOLS_FILE=examples/postgres/tools.json \
AGENT_GATE_ADMIN_TOKEN=... node src/index.mjs
```

工具 `postgres.execute` 的参数：`table`、`sql`、`count_sql`、`sample_sql`、`verify_sql`、`ticket_id`。
脚本映射：

| 步骤 | 脚本 | 关键命令 |
|---|---|---|
| 预检 | `precheck.sh` | `psql "$PGDSN" -Atc "<count_sql>"` → 输出 `hits=N` |
| 预览 | `preview.sh` | `psql "$PGDSN" -c "<sample_sql>"` |
| 备份 | `backup.sh` | `\copy (SELECT * FROM <table>) TO '<target>' WITH (FORMAT csv, HEADER true)` |
| 回读 | `verify.sh` | count 必须为 0 |
| 执行 | `exec.sh` | `psql --single-transaction -c "<sql>"` |
| 回滚（人工） | `rollback.sh` | `TRUNCATE` + `\copy ... FROM`（单事务） |

注意事项：`psql` 客户端需安装；网关使用的数据库账号至少需要 `SELECT`（预检/预览/备份）、`UPDATE/DELETE`（执行）。
回滚脚本需要 `DELETE/INSERT`（通过 `TRUNCATE` + `\copy` 还原）。

## 4. MySQL 对应关系

同契约思路，把 psql 命令替换为：

| 步骤 | MySQL 命令 |
|---|---|
| 预检 | `mysql -N -B -e "<count_sql>"` → 解析数字输出 `hits=N` |
| 预览 | `mysql -t -e "<sample_sql>"` |
| 备份 | `mysqldump --no-create-info --where="<where>" <db> <table>` 或 `SELECT ... INTO OUTFILE` |
| 回读 | `mysql -N -B -e "<verify_sql>"`，期望 0 |
| 执行 | `mysql -e "<sql>"` |
| 回滚（人工） | `TRUNCATE` + `LOAD DATA INFILE`/`mysql < backup.sql` |

## 5. 上线前检查清单

- [ ] `precheck` 的 count SQL 与 `sql` 的 WHERE 条件一致（别把 0 行误判成安全）；
- [ ] `backup` 范围覆盖所有可能被改的行（整表或同 WHERE 导出），且文件非空；
- [ ] `verify` 能真正发现「该改的没改完/多改了」；
- [ ] 凭据只在 `AGENT_GATE_EXEC_ENV_FILE`，Agent 参数与 `tools.json` 中零凭据；
- [ ] 先在测试库 / `dry-run` 观察，再切 `enforce`；
- [ ] `rollback` 脚本演练过一次：闸门能拦住，但回滚必须真的能用；
- [ ] 知道**审批后数据漂移**会被拒绝（这是特性，不是故障）。
