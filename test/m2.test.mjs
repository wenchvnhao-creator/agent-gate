/**
 * M2 端到端：审批闭环 + 受控执行 + 三种执行方式 + 回滚数据层。
 *
 * 覆盖 DoD 关键项：四眼原则、一次性令牌（防篡改/防重放/过期）、服务端托管凭据、
 * 失败必出回执且不自动回滚、版本管理可追溯、审计哈希链健康。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { adminGet, callTool, defaultTools, login, OWNER_ID, post, ROOT, SECRET, startGate } from './helpers.mjs'

const PRECHECK_ALWAYS_OK =
  "import json,sys;d=json.load(open(sys.argv[1]));print('hits='+str(sum(1 for x in d['items'] if ' ' in x['name'])))"

/** 让 precheck 始终 exit 0（只输出 hits=N），用于精确验证 --expect-hits 锁定。 */
function driftTools() {
  const tools = defaultTools()
  const t = tools.tools['db.execute']
  t.execution_mode = 'manual'
  t.plan.precheck = ['python3', '-c', PRECHECK_ALWAYS_OK, '{data}']
  t.plan.expect_hits = 'auto'
  return tools
}

const DML = "UPDATE users SET status='x' WHERE id = 1"

async function hold(gate, extra = {}) {
  return callTool(gate, 'db.execute', { sql: DML, data: gate.data, ...extra })
}

function toolsWith(overrides) {
  const tools = defaultTools()
  Object.assign(tools.tools['db.execute'], overrides)
  return tools
}

test('登录：错误口令 401，正确口令返回会话令牌', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const bad = await login(gate, 'bob', 'wrong')
  assert.equal(bad.status, 401)
  const ok = await login(gate, 'bob', 'bob-password-123')
  assert.equal(ok.status, 200)
  assert.ok(ok.token)
  assert.equal(ok.body.approver.id, 'ap-bob')
  const out = await post(gate, '/auth/logout', {}, ok.token)
  assert.equal(out.status, 200)
  const after = await post(gate, '/approvals/REQ-20261214-001/approve', {}, ok.token)
  assert.equal(after.status, 401)
})

test('auto 模式：批准即由服务端执行并闭环，回执与备份版本落库', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const held = await hold(gate, { ticket_id: 'JIRA-88' })
  assert.equal(held.payload.action, 'ask')
  assert.equal(held.payload.execution_mode, 'auto')

  const session = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, session.token)
  assert.equal(approved.status, 200, JSON.stringify(approved.body))
  assert.equal(approved.body.mode, 'auto')
  assert.equal(approved.body.ok, true)
  assert.equal(approved.body.execution.status, 'closed')
  assert.equal(approved.body.execution.exitCode, 0)

  const data = JSON.parse(readFileSync(gate.data, 'utf8'))
  assert.equal(data.items[0].name, 'bad_name', '受控执行必须真的改动数据')

  const rollback = await adminGet(gate, `/rollback/${held.payload.request_id}`)
  assert.equal(rollback.status, 200)
  assert.equal(rollback.body.backup_versions.length, 1)
  assert.equal(rollback.body.backup_versions[0].sha256.length, 64)
  assert.equal(rollback.body.receipt_versions.length, 1)
  assert.match(rollback.body.note, /不自动回滚/)

  const chain = await callTool(gate, 'gate_audit_verify', {})
  assert.equal(chain.payload.healthy, true)
})

test('四眼原则：Agent 责任人不能审批、不能确认、不能执行', async (t) => {
  const gate = await startGate({ tools: toolsWith({ execution_mode: 'dual' }) })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const owner = await login(gate, 'alice-owner', 'alice-password-123')
  assert.equal(owner.body.approver.id, OWNER_ID)

  const approve = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, owner.token)
  assert.equal(approve.status, 403)
  assert.match(approve.body.error, /四眼原则/)

  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.status, 200)
  const confirmByOwner = await post(gate, `/approvals/${held.payload.request_id}/confirm`, {}, owner.token)
  assert.equal(confirmByOwner.status, 403)
})

test('manual 模式：批准返回一次性令牌，执行后重放被拒', async (t) => {
  const gate = await startGate({ tools: toolsWith({ execution_mode: 'manual' }) })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.body.mode, 'manual')
  assert.ok(approved.body.exec_token)

  const noToken = await post(gate, `/approvals/${held.payload.request_id}/execute`, {}, bob.token)
  assert.equal(noToken.status, 409)
  assert.match(noToken.body.execution.reason, /令牌/)

  const executed = await post(
    gate,
    `/approvals/${held.payload.request_id}/execute`,
    { exec_token: approved.body.exec_token },
    bob.token,
  )
  assert.equal(executed.status, 200, JSON.stringify(executed.body))
  assert.equal(executed.body.execution.status, 'closed')

  const replay = await post(
    gate,
    `/approvals/${held.payload.request_id}/execute`,
    { exec_token: approved.body.exec_token },
    bob.token,
  )
  assert.equal(replay.status, 409)
  assert.equal(replay.body.execution.ok, false)
  assert.match(replay.body.execution.reason, /已被使用|状态/)
})

test('dual 模式：审批 + 另一位责任人确认后才可执行', async (t) => {
  const gate = await startGate({ tools: toolsWith({ execution_mode: 'dual' }) })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  const carol = await login(gate, 'carol', 'carol-password-123')

  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.body.mode, 'dual')
  assert.equal(approved.body.exec_token, undefined, 'dual 模式批准时不发令牌')

  const sameApprover = await post(gate, `/approvals/${held.payload.request_id}/confirm`, {}, bob.token)
  assert.equal(sameApprover.status, 403)
  assert.match(sameApprover.body.error, /不是同一人/)

  const confirmed = await post(gate, `/approvals/${held.payload.request_id}/confirm`, {}, carol.token)
  assert.equal(confirmed.status, 200)
  assert.ok(confirmed.body.exec_token)

  const executed = await post(
    gate,
    `/approvals/${held.payload.request_id}/execute`,
    { exec_token: confirmed.body.exec_token },
    carol.token,
  )
  assert.equal(executed.status, 200, JSON.stringify(executed.body))
  assert.equal(executed.body.execution.status, 'closed')
})

test('防篡改：审批后改动参数，执行被拒（GATE-TAMPERED）', async (t) => {
  const gate = await startGate({ tools: toolsWith({ execution_mode: 'manual' }) })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.ok(approved.body.exec_token)

  gate.ctx.store.db
    .prepare('UPDATE approval_requests SET arguments_json = ? WHERE id = ?')
    .run(JSON.stringify({ sql: 'DROP TABLE users', data: gate.data }), held.payload.request_id)

  const executed = await post(
    gate,
    `/approvals/${held.payload.request_id}/execute`,
    { exec_token: approved.body.exec_token },
    bob.token,
  )
  assert.equal(executed.status, 409)
  assert.equal(executed.body.execution.ruleId, 'GATE-TAMPERED')
})

test('过期：审批单过期后不可批准，可一键重新申请；临近过期有提示', async (t) => {
  const gate = await startGate({ tools: toolsWith({ ttl_sec: 1 }) })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const soon = await adminGet(gate, `/approvals/${held.payload.request_id}`)
  assert.equal(soon.body.approval.expiring_soon, true)

  await new Promise((resolve) => setTimeout(resolve, 1300))
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.status, 409)
  assert.equal(approved.body.approval.status, 'expired')
  assert.match(approved.body.approval.reapply_hint, /reapply/)

  const reapplied = await post(gate, `/approvals/${held.payload.request_id}/reapply`, {}, bob.token)
  assert.equal(reapplied.status, 201, JSON.stringify(reapplied.body))
  assert.notEqual(reapplied.body.request_id, held.payload.request_id)
})

test('拒绝：pending → rejected 后不可再批准', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  const rejected = await post(gate, `/approvals/${held.payload.request_id}/reject`, {}, bob.token)
  assert.equal(rejected.status, 200)
  assert.equal(rejected.body.approval.status, 'rejected')
  const approve = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approve.status, 409)
})

test('失败路径：回读失败 → 未闭环、有回执、不自动回滚', async (t) => {
  const tools = defaultTools()
  tools.tools['db.execute'].plan.verify = ['python3', '-c', 'import sys;sys.exit(1)']
  const gate = await startGate({ tools })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.status, 409)
  assert.equal(approved.body.ok, false)
  assert.equal(approved.body.execution.status, 'executed')
  assert.match(approved.body.execution.rollback.note, /不自动回滚/)

  const rollback = await adminGet(gate, `/rollback/${held.payload.request_id}`)
  assert.equal(rollback.body.receipt_versions.length, 1)
  assert.equal(rollback.body.receipt_versions[0].exit_code, 3)

  const ack = await post(gate, `/rollback/${held.payload.request_id}/ack`, { note: '已人工回滚', backup_path: rollback.body.rollback.backup_path }, bob.token)
  assert.equal(ack.status, 200)
  const audit = await adminGet(gate, '/audit?limit=20')
  assert.ok(audit.body.events.some((e) => e.action === 'rollback_ack'))
})

test('零凭据外泄：Agent 通道与审计里都不出现服务端托管的密码', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  const mcpText = JSON.stringify(held.raw)
  const audit = await adminGet(gate, '/audit?limit=100')
  const auditText = JSON.stringify(audit.body)
  assert.ok(!mcpText.includes(SECRET))
  assert.ok(!auditText.includes(SECRET))
})

test('Webhook：收到审批与执行事件；通知失败不阻塞主流程', async (t) => {
  const received = []
  const hook = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += String(chunk)
    })
    req.on('end', () => {
      received.push(JSON.parse(body || '{}'))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
  })
  await new Promise((resolve) => hook.listen(0, '127.0.0.1', resolve))
  const hookUrl = `http://127.0.0.1:${hook.address().port}`
  t.after(() => new Promise((resolve) => hook.close(resolve)))

  const gate = await startGate({ webhookUrl: hookUrl })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)

  const events = received.map((item) => item.event)
  assert.ok(events.includes('approval_pending'))
  assert.ok(events.includes('approval_approved'))
  assert.ok(events.includes('execution_succeeded'))

  const broken = await startGate({ webhookUrl: 'http://127.0.0.1:1/none' })
  t.after(() => broken.cleanup())
  const held2 = await hold(broken)
  const bob2 = await login(broken, 'bob', 'bob-password-123')
  const approved = await post(broken, `/approvals/${held2.payload.request_id}/approve`, {}, bob2.token)
  assert.equal(approved.status, 200, '通知失败不能阻塞审批与执行')
  const audit = await adminGet(broken, '/audit?limit=50')
  assert.ok(audit.body.events.some((e) => e.action === 'notify_failed'))
})

test('审批单详情：包含执行方式、TTL 与过期提示字段', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  const detail = await fetch(`${gate.url}/approvals/${held.payload.request_id}`, {
    headers: { authorization: `Bearer ${bob.token}` },
  })
  const body = await detail.json()
  assert.equal(detail.status, 200)
  assert.equal(body.approval.execution_mode, 'auto')
  assert.equal(body.approval.ttl_sec, 900)
  assert.equal(typeof body.approval.expires_in_sec, 'number')
  assert.equal(body.approval.expired, false)
})


test('数据漂移防护：执行时锁定审批方案的 observed_hits，命中数变化即拒绝', async (t) => {
  const gate = await startGate({ tools: driftTools() })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  assert.equal(held.payload.plan.observed_hits, 1)

  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.ok(approved.body.exec_token)

  // 审批后数据漂移：多出一条待改记录 → 预检 hits 从 1 变成 2
  const current = JSON.parse(readFileSync(gate.data, 'utf8'))
  current.items.push({ id: 2, name: 'another bad name' })
  writeFileSync(gate.data, JSON.stringify(current))

  const executed = await post(
    gate,
    `/approvals/${held.payload.request_id}/execute`,
    { exec_token: approved.body.exec_token },
    bob.token,
  )
  assert.equal(executed.status, 409)
  assert.equal(executed.body.execution.ok, false)
  assert.match(executed.body.execution.message, /命中数与期望不符/)
  const after = JSON.parse(readFileSync(gate.data, 'utf8'))
  assert.equal(after.items.filter((x) => x.name.includes(' ')).length, 2, '漂移后不得执行任何变更')
})

test('审批方案缺少 observed_hits → GATE-NO-EXPECT-HITS（fail-closed）', async (t) => {
  const tools = defaultTools()
  tools.tools['db.execute'].plan.expect_hits = 'auto'
  const gate = await startGate({ tools })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  gate.ctx.store.db
    .prepare('UPDATE approval_requests SET plan_json = ? WHERE id = ?')
    .run('{}', held.payload.request_id)
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.status, 409)
  assert.equal(approved.body.execution.ruleId, 'GATE-NO-EXPECT-HITS')
})

test('受控执行生成 HTML 回执并记入版本管理', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.status, 200)
  const html = approved.body.execution.htmlReceiptPath
  assert.ok(html && html.endsWith('.html'))
  assert.equal(existsSync(html), true, 'HTML 回执文件必须真实存在')
  assert.match(readFileSync(html, 'utf8'), /<!DOCTYPE html>/)

  const rollback = await adminGet(gate, `/rollback/${held.payload.request_id}`)
  assert.equal(rollback.body.receipt_versions[0].html_path, html)
})

test('服务端托管凭据确实注入 receipt 子进程，但不出现在 Agent 返回中', async (t) => {
  const tools = defaultTools()
  tools.tools['db.execute'].inputSchema.properties.probe = { type: 'string' }
  tools.tools['db.execute'].plan.verify = [
    'python3', '-c',
    "import os,sys;open(sys.argv[1],'w').write(os.environ.get('RECEIPT_TEST_DB_PASSWORD',''))",
    '{probe}',
  ]
  const gate = await startGate({ tools })
  t.after(() => gate.cleanup())
  const probe = join(gate.dir, 'probe.txt')
  const held = await hold(gate, { probe })
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.status, 200, JSON.stringify(approved.body))
  assert.equal(readFileSync(probe, 'utf8'), SECRET, 'receipt 子进程必须拿到托管凭据')
  assert.ok(!JSON.stringify(approved.body).includes(SECRET), '响应中不得回显凭据')
})

test('非法 JSON 请求体返回 400 而不是 500', async (t) => {
  const gate = await startGate()
  t.after(() => gate.cleanup())
  const res = await fetch(`${gate.url}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{not-json',
  })
  assert.equal(res.status, 400)
  const body = await res.json()
  assert.match(body.error, /合法 JSON/)
})


test('默认 config/tools.json：相对路径适配器可完成审批与受控执行（AGENT_GATE_WORKDIR）', async (t) => {
  const gate = await startGate({ toolsFile: join(ROOT, 'config', 'tools.json') })
  t.after(() => gate.cleanup())
  const held = await callTool(gate, 'db.execute', {
    sql: "UPDATE users SET status='demo' WHERE id = 1",
    ticket_id: 'DEMO-1',
  })
  assert.equal(held.payload.action, 'ask')
  assert.equal(held.payload.execution_mode, 'auto')
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${held.payload.request_id}/approve`, {}, bob.token)
  assert.equal(approved.status, 200, JSON.stringify(approved.body).slice(0, 300))
  assert.equal(approved.body.execution.ok, true)
  assert.equal(approved.body.execution.status, 'closed')
  assert.equal(approved.body.execution.exitCode, 0)
})
