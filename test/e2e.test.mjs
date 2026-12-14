/**
 * M1 端到端验收：真实 HTTP 网关 + 真实 guardrail-kit 规则 + 真实 receipt plan。
 *
 * 覆盖 M1 验收标准：
 *   · 无 Token → 401；
 *   · DDL → deny（不执行、不创建审批单）；
 *   · 带 WHERE 的 DML → ask → 生成 pending 审批单 + plan.md；
 *   · 审计库哈希链健康；
 *   · 以及反向用例：未知工具、缺 plan 配置、plan 失败、管理面鉴权、只追加约束。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadPolicy } from '../src/policy.mjs'
import { Registry } from '../src/registry.mjs'
import { createGateServer } from '../src/server.mjs'
import { Store } from '../src/store.mjs'
import { ADMIN, adminGet, callTool, defaultTools, OTHER_TOKEN, RECEIPT_CLI, RECEIPT_DIR, rpc, startGate, TOKEN } from './helpers.mjs'

const DDL = 'DROP TABLE users'
const DML = "UPDATE users SET status='x' WHERE id = 1"
const SAFE = 'grep "delete from" docs/'

test('健康检查：策略就绪、工具已登记', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const res = await fetch(`${gate.url}/healthz`)
  const body = await res.json()
  assert.equal(res.status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.policy_ready, true)
  assert.ok(body.tools.includes('db.execute'))
  assert.ok(body.rules_version)
})

test('无 Token / 错误 Token / 已停用 Agent → 401', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const anon = await rpc(gate, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, '')
  assert.equal(anon.status, 401)
  const wrong = await rpc(gate, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'nope')
  assert.equal(wrong.status, 401)
  const disabled = await rpc(gate, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'disabled-token')
  assert.equal(disabled.status, 401)
})

test('协议握手与 tools/list（含原生工具与登记工具）', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const init = await rpc(gate, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })
  assert.equal(init.status, 200)
  assert.equal(init.body.result.serverInfo.name, 'agent-gate')
  const list = await rpc(gate, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
  const names = list.body.result.tools.map((tool) => tool.name)
  for (const expected of ['receipt_plan', 'gate_search_audit', 'gate_approval_status', 'gate_audit_verify', 'db.execute', 'fs.read']) {
    assert.ok(names.includes(expected), `缺少工具 ${expected}`)
  }
})

test('DDL → deny：不执行、不建审批单、写审计', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const res = await callTool(gate, 'db.execute', { sql: DDL })
  assert.equal(res.payload.action, 'deny')
  assert.equal(res.payload.rule, 'G1')
  assert.equal(res.payload.executed, false)
  assert.equal(res.payload.ok, false)
  assert.match(res.payload.why, /DDL/)
  assert.match(res.payload.next_step, /receipt_plan/)
  const approvals = await adminGet(gate, '/approvals?status=pending')
  assert.equal(approvals.body.approvals.length, 0, 'deny 不应产生审批单')
})

test('带 WHERE 的 DML → ask：生成 pending 审批单与 plan.md', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const res = await callTool(gate, 'db.execute', { sql: DML, data: gate.data, ticket_id: 'JIRA-77' })
  assert.equal(res.payload.action, 'ask')
  assert.equal(res.payload.rule, 'G7')
  assert.equal(res.payload.executed, false)
  assert.match(res.payload.request_id, /^REQ-\d{8}-\d{3}$/)
  assert.equal(res.payload.execution_mode, 'auto')
  assert.equal(res.payload.command_sha256.length, 64)
  assert.ok(res.payload.expires_at)
  assert.ok(existsSync(res.payload.plan_path), 'plan.md 必须真实落盘')
  const planText = readFileSync(res.payload.plan_path, 'utf8')
  assert.match(planText, /变更方案/)
  assert.match(planText, /JIRA-77/)

  const listed = await adminGet(gate, '/approvals?status=pending')
  assert.equal(listed.body.approvals.length, 1)
  const row = listed.body.approvals[0]
  assert.equal(row.id, res.payload.request_id)
  assert.equal(row.status, 'pending')
  assert.equal(row.command_sha256, res.payload.command_sha256)

  const status = await callTool(gate, 'gate_approval_status', { request_id: res.payload.request_id })
  assert.equal(status.payload.ok, true)
  assert.equal(status.payload.status, 'pending')
})

test('allow → 转发下游工具并写审计', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const file = join(gate.dir, 'note.txt')
  writeFileSync(file, 'hello-from-downstream\n')
  const res = await callTool(gate, 'fs.read', { path: file })
  assert.equal(res.payload.action, 'allow')
  assert.equal(res.payload.executed, true)
  assert.equal(res.payload.exit_code, 0)
  assert.match(res.payload.stdout, /hello-from-downstream/)
})

test('规则不误伤：grep "delete from" 文档必须放行（allow + 转发）', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const res = await callTool(gate, 'bash', { command: SAFE })
  assert.equal(res.payload.action, 'allow')
  assert.equal(res.payload.executed, true)
  assert.match(res.payload.stdout, /delete from/)
})

test('bash 通道的 DDL 同样被拦（G1）', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const res = await callTool(gate, 'bash', { command: 'mysql -e "drop table t"' })
  assert.equal(res.payload.action, 'deny')
  assert.equal(res.payload.rule, 'G1')
  assert.equal(res.payload.executed, false)
})

test('未知工具 → GATE-UNKNOWN-TOOL（fail-closed）', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const res = await callTool(gate, 'shell.rm', { command: 'rm -rf /' })
  assert.equal(res.payload.action, 'deny')
  assert.equal(res.payload.rule, 'GATE-UNKNOWN-TOOL')
  assert.equal(res.payload.executed, false)
})

test('ask 但工具未声明 plan → GATE-NO-PLAN（不建无法审查的审批单）', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const res = await callTool(gate, 'db.nocheck', { sql: DML })
  assert.equal(res.payload.action, 'ask')
  assert.equal(res.payload.rule, 'GATE-NO-PLAN')
  assert.equal(res.payload.executed, false)
  const approvals = await adminGet(gate, '/approvals?status=pending')
  assert.equal(approvals.body.approvals.length, 0)
})

test('ask 但 plan 不可提交 → GATE-PLAN-NOT-READY（fail-closed，不建审批单）', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const res = await callTool(gate, 'db.badcheck', { sql: DML, data: gate.data })
  assert.equal(res.payload.rule, 'GATE-PLAN-NOT-READY')
  assert.equal(res.payload.executed, false)
  const approvals = await adminGet(gate, '/approvals?status=pending')
  assert.equal(approvals.body.approvals.length, 0)
})

test('审批单只能查自己的（跨 Agent 越权被拒）', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const held = await callTool(gate, 'db.execute', { sql: DML, data: gate.data })
  assert.match(held.payload.request_id, /^REQ-/)
  const mine = await callTool(gate, 'gate_approval_status', { request_id: held.payload.request_id })
  assert.equal(mine.payload.ok, true)
  const theirs = await callTool(gate, 'gate_approval_status', { request_id: held.payload.request_id }, OTHER_TOKEN)
  assert.equal(theirs.payload.ok, false)
  const missing = await callTool(gate, 'gate_approval_status', { request_id: 'REQ-19990101-001' })
  assert.equal(missing.payload.ok, false)
})

test('审计哈希链健康，且中心审计可检索', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  await callTool(gate, 'db.execute', { sql: DDL })
  await callTool(gate, 'db.execute', { sql: DML, data: gate.data })
  const verify = await callTool(gate, 'gate_audit_verify', {})
  assert.equal(verify.payload.healthy, true)
  assert.ok(verify.payload.events >= 2)
  assert.equal(verify.payload.tail_digest.length, 64)
  const search = await callTool(gate, 'gate_search_audit', { action: 'deny' })
  assert.ok(search.payload.count >= 1)
  assert.equal(search.payload.events[0].action, 'deny')
})

test('管理面鉴权：未配置令牌 403、错误令牌 401、正确令牌 200', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const ok = await adminGet(gate, '/audit?limit=5')
  assert.equal(ok.status, 200)
  const wrong = await adminGet(gate, '/audit?limit=5', 'wrong-token')
  assert.equal(wrong.status, 401)

  const noAdmin = await startGate({ adminToken: '' })
  t.after(() => noAdmin.cleanup())
  const forbidden = await adminGet(noAdmin, '/audit', 'anything')
  assert.equal(forbidden.status, 403)
})

test('未知方法与参数错误返回 JSON-RPC 错误', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const method = await rpc(gate, { jsonrpc: '2.0', id: 1, method: 'resources/list' })
  assert.equal(method.body.error.code, -32601)
  const badArgs = await rpc(gate, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'gate_approval_status', arguments: {} },
  })
  assert.equal(badArgs.body.error.code, -32602)
  const extraArgs = await rpc(gate, {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'gate_audit_verify', arguments: { execute: true } },
  })
  assert.equal(extraArgs.body.error.code, -32602)
  assert.match(extraArgs.body.error.message, /execute/)
})

test('dry-run 模式：仍放行但标记 enforced=false 且不建审批单', async (t) => {
  const gate = await startGate({ policyMode: 'dry-run' })
  t.after(() => gate.cleanup())
  const res = await callTool(gate, 'db.execute', { sql: DML, data: gate.data })
  assert.equal(res.payload.enforced, false)
  assert.equal(res.payload.executed, true)
  const approvals = await adminGet(gate, '/approvals?status=pending')
  assert.equal(approvals.body.approvals.length, 0)
})

test('策略内核不可用 → 全部调用 deny（fail-closed）', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-gate-fault-'))
  const toolsFile = join(dir, 'tools.json')
  writeFileSync(toolsFile, JSON.stringify(defaultTools()))
  const agentsFile = join(dir, 'agents.json')
  writeFileSync(agentsFile, JSON.stringify({ agents: [{ id: 'agent-1', name: 'a', owner_id: 'user:alice', token: TOKEN }] }))
  const store = new Store(join(dir, 'gate.sqlite'))
  store.upsertAgent({ id: 'agent-1', name: 'a', ownerId: 'user:alice', token: TOKEN })
  const registry = Registry.load(toolsFile)
  const cfg = { db: join(dir, 'gate.sqlite'), guardrailHome: '/nonexistent-guardrail-home', approvalTtlSec: 900, execTimeoutMs: 5000, receiptCwd: RECEIPT_DIR, receiptCli: RECEIPT_CLI, receiptPython: 'python3', adminToken: ADMIN }
  const policy = await loadPolicy(cfg, store)
  const server = createGateServer({ cfg, store, registry, policy, version: 'test' })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const health = await (await fetch(`${url}/healthz`)).json()
  assert.equal(health.policy_ready, false)
  const res = await fetch(`${url}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'db.execute', arguments: { sql: DML } } }),
  })
  const body = await res.json()
  assert.equal(body.result.structuredContent.action, 'deny')
  assert.equal(body.result.structuredContent.rule, 'GATE-FAULT')
  assert.equal(body.result.structuredContent.executed, false)
})

test('工具参数越界 / 缺必填 → GATE-BAD-ARGS（fail-closed）', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const extra = await callTool(gate, 'fs.read', { path: '/etc/hosts', extra: 'x' })
  assert.equal(extra.payload.action, 'deny')
  assert.equal(extra.payload.rule, 'GATE-BAD-ARGS')
  assert.equal(extra.payload.executed, false)
  const missing = await callTool(gate, 'fs.read', {})
  assert.equal(missing.payload.rule, 'GATE-BAD-ARGS')
  assert.ok(TOKEN.length > 0)
})
