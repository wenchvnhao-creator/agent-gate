/**
 * 真实数据库适配器示例（examples/sqlite）端到端：
 * 预检（hits=N）→ 备份（JSON）→ 受控执行 → 回读（0 残留）→ 回执 → 人工回滚脚本 → 数据漂移防护。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { adminGet, callTool, defaultTools, login, post, ROOT, startGate } from './helpers.mjs'

const TOOLS = join(ROOT, 'examples', 'sqlite', 'tools.json')
const SQLITE = join(ROOT, 'examples', 'sqlite')
const COUNT_SQL = "SELECT COUNT(*) FROM users WHERE status='pending'"

function runPy(script, args) {
  const res = spawnSync('python3', [join(SQLITE, script), ...args], { encoding: 'utf8' })
  assert.equal(res.status, 0, `${script} 失败：${res.stderr || res.stdout}`)
  return res.stdout
}

function makeDb(dir, name = 'app.db') {
  const dbPath = join(dir, name)
  runPy('seed.py', [dbPath])
  return dbPath
}

function count(dbPath, sql) {
  const db = new DatabaseSync(dbPath)
  try {
    return Number(db.prepare(sql).get().n)
  } finally {
    db.close()
  }
}

function sqliteArgs(dbPath, extra = {}) {
  return {
    db: dbPath,
    table: 'users',
    sql: "UPDATE users SET status='migrated' WHERE status='pending'",
    count_sql: COUNT_SQL,
    verify_sql: COUNT_SQL,
    ticket_id: 'SQL-1001',
    ...extra,
  }
}

test('真实 SQLite 适配器：ask → 批准 → 预检/备份/执行/回读闭环 → 回执与回滚脚本可用', async (t) => {
  const gate = await startGate({ isolateState: true, toolsFile: TOOLS })
  t.after(() => gate.cleanup())
  const dbPath = makeDb(gate.dir)

  const held = await callTool(gate, 'sqlite.execute', sqliteArgs(dbPath))
  assert.equal(held.payload.action, 'ask')
  assert.equal(held.payload.rule, 'G7')
  assert.equal(held.payload.plan.observed_hits, 3, '预检应数出 3 行 pending')
  assert.equal(held.payload.execution_mode, 'auto')
  assert.equal(held.payload.approval_mode, 'human')
  const id = held.payload.request_id

  // 方案里包含预览样例行（preview.py 输出）
  const planMd = await import('node:fs').then((fs) => fs.readFileSync(held.payload.plan_path, 'utf8'))
  assert.match(planMd, /alice/)
  assert.match(planMd, /命中：3/)

  // 批准 → 服务端受控执行
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${id}/approve`, {}, bob.token)
  assert.equal(approved.status, 200, JSON.stringify(approved.body).slice(0, 400))
  assert.equal(approved.body.ok, true)
  assert.equal(approved.body.execution.status, 'closed')
  assert.equal(approved.body.execution.exitCode, 0)

  // 数据真的被改了
  assert.equal(count(dbPath, "SELECT COUNT(*) AS n FROM users WHERE status='pending'"), 0)
  assert.equal(count(dbPath, "SELECT COUNT(*) AS n FROM users WHERE status='migrated'"), 3)

  // 备份文件存在且是完整表快照（4 行）
  const pkg = await adminGet(gate, `/rollback/${id}`)
  assert.equal(pkg.status, 200)
  const backup = pkg.body.backup_versions[0]
  assert.ok(existsSync(backup.path), '备份文件应存在')
  const backupJson = JSON.parse((await import('node:fs')).readFileSync(backup.path, 'utf8'))
  assert.equal(backupJson.table, 'users')
  assert.equal(backupJson.rows.length, 4)

  // HTML 回执已生成
  assert.equal(pkg.body.receipt_versions[0].html_path.endsWith('.html'), true)
  assert.ok(existsSync(pkg.body.receipt_versions[0].html_path))

  // 人工回滚脚本还原数据（系统不会自动调用它）
  runPy('rollback.py', [dbPath, 'users', backup.path])
  assert.equal(count(dbPath, "SELECT COUNT(*) AS n FROM users WHERE status='pending'"), 3)
  assert.equal(count(dbPath, "SELECT COUNT(*) AS n FROM users WHERE status='migrated'"), 0)

  // 审计链健康
  const chain = await callTool(gate, 'gate_audit_verify', {})
  assert.equal(chain.payload.healthy, true)
})

test('真实 SQLite 适配器：审批后数据漂移 → 执行被拒（命中数已锁定），数据零变更', async (t) => {
  const gate = await startGate({ isolateState: true, toolsFile: TOOLS })
  t.after(() => gate.cleanup())
  const dbPath = makeDb(gate.dir, 'drift.db')

  const held = await callTool(gate, 'sqlite.execute', sqliteArgs(dbPath))
  assert.equal(held.payload.action, 'ask')
  assert.equal(held.payload.plan.observed_hits, 3)

  // 审批前数据漂移：多出一条 pending
  const db = new DatabaseSync(dbPath)
  db.exec("INSERT INTO users (id, name, status) VALUES (5, 'erin', 'pending')")
  db.close()

  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.status, 409)
  assert.equal(approved.body.ok, false)
  const msg = approved.body.execution.message || ''
  assert.match(msg, /命中数与期望不符|命中/)

  // 数据未被改动，且审批单记录失败原因
  assert.equal(count(dbPath, "SELECT COUNT(*) AS n FROM users WHERE status='pending'"), 4)
  assert.equal(count(dbPath, "SELECT COUNT(*) AS n FROM users WHERE status='migrated'"), 0)
  const row = await adminGet(gate, `/approvals/${held.payload.request_id}`)
  assert.equal(row.body.approval.status, 'executed')
  assert.ok(row.body.approval.exec_error.length > 0)
})

test('真实 SQLite 适配器：预检 SQL 写错 → GATE-PLAN-NOT-READY（fail-closed，不建审批单）', async (t) => {
  const gate = await startGate({ isolateState: true, toolsFile: TOOLS })
  t.after(() => gate.cleanup())
  const dbPath = makeDb(gate.dir, 'bad.db')

  const res = await callTool(gate, 'sqlite.execute', sqliteArgs(dbPath, { count_sql: 'SELECT COUNT(*) FROM no_such_table' }))
  assert.equal(res.payload.executed, false)
  assert.equal(res.payload.ok, false)
  const list = await adminGet(gate, '/approvals?status=pending')
  assert.equal(list.body.approvals.length, 0)
})
