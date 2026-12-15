/**
 * M3.2 审批方式（human / ai）端到端：
 *   · AI 自动审批：满足 auto_approve 条件 → 自动批准 + 走与人工相同的受控执行链路；
 *   · 任一条件不满足 → fail-closed 转人工（不自动拒绝），人工仍可正常审批；
 *   · 默认人工审批行为不变；控制台可切换审批方式并展示 AI 判定与条件。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'

import { adminGet, callTool, createBrowser, defaultTools, login, post, ROOT, startGate } from './helpers.mjs'

const DML = "UPDATE users SET status='x' WHERE id = 1"

async function hold(gate, extra = {}) {
  return callTool(gate, 'db.execute', { sql: DML, data: gate.data, ...extra })
}

function aiTools({ tool = {}, autoApprove } = {}) {
  const tools = defaultTools()
  tools.tools['db.execute'].approval_mode = 'ai'
  Object.assign(tools.tools['db.execute'], tool)
  if (autoApprove !== undefined) tools.auto_approve = autoApprove
  return tools
}

async function loginBrowser(gate, username = 'bob', password = 'bob-password-123') {
  const browser = createBrowser(gate)
  const res = await browser.post('/ui/login', { username, password })
  assert.equal(res.status, 303)
  return browser
}

function metaCsrf(html) {
  const m = /<meta name="csrf" content="([^"]*)">/.exec(html)
  return m ? m[1] : ''
}

test('AI 自动审批：满足条件 → 自动批准并受控执行闭环，全程审计可查', async (t) => {
  const gate = await startGate({ isolateState: true, tools: aiTools() })
  t.after(() => gate.cleanup())

  const res = await hold(gate, { ticket_id: 'AI-1' })
  assert.equal(res.payload.action, 'allow')
  assert.equal(res.payload.auto_approved, true)
  assert.equal(res.payload.approval_mode, 'ai')
  assert.equal(res.payload.approver, 'ai-approver')
  assert.equal(res.payload.executed, true)
  assert.equal(res.payload.ok, true)
  assert.equal(res.payload.status, 'closed')
  assert.equal(res.payload.exit_code, 0)
  assert.match(res.payload.request_id, /^REQ-\d{8}-\d{3}$/)
  assert.match(res.payload.next_step, /AI 审批官已自动批准/)
  assert.ok(res.payload.html_receipt_path.endsWith('.html'))

  const row = await adminGet(gate, `/approvals/${res.payload.request_id}`)
  assert.equal(row.body.approval.status, 'executed')
  assert.equal(row.body.approval.approver_id, 'ai-approver')
  assert.equal(row.body.approval.approval_mode, 'ai')
  assert.equal(row.body.approval.rule_id, 'G7')
  assert.match(row.body.approval.ai_reason, /自动批准：命中 1 行 ≤ 5/)

  const audit = await adminGet(gate, '/audit?limit=50')
  const events = audit.body.events
  const approved = events.find((e) => e.action === 'approval_approved')
  assert.ok(approved, '应有 approval_approved 事件')
  assert.equal(approved.actor_id, 'ai-approver')
  const payload = JSON.parse(approved.payload_json)
  assert.equal(payload.auto_approved, true)
  assert.match(payload.ai_reason, /自动批准/)
  assert.ok(events.some((e) => e.action === 'execute_succeeded'))
  assert.equal(audit.body.chain.problems.length, 0)

  const verify = await callTool(gate, 'gate_audit_verify', {})
  assert.equal(verify.payload.healthy, true)
})

test('AI 自动审批：命中数超过上限 → 转人工审批（不自动拒绝），人工仍可批准执行', async (t) => {
  const gate = await startGate({
    isolateState: true,
    tools: aiTools({ autoApprove: { max_hits: 0, scopes: ['record-only'], rules: ['G7'] } }),
  })
  t.after(() => gate.cleanup())

  const res = await hold(gate)
  assert.equal(res.payload.action, 'ask')
  assert.equal(res.payload.approval_mode, 'ai')
  assert.ok(Array.isArray(res.payload.ai_fallback))
  assert.ok(res.payload.ai_fallback.some((x) => x.includes('超过 AI 自动审批上限')))
  assert.match(res.payload.next_step, /转人工审批/)
  const id = res.payload.request_id

  const row = await adminGet(gate, `/approvals/${id}`)
  assert.equal(row.body.approval.status, 'pending')
  assert.match(row.body.approval.ai_reason, /转人工：/)
  assert.match(row.body.approval.ai_reason, /超过 AI 自动审批上限/)

  const audit = await adminGet(gate, '/audit?action=ai_approval_fallback')
  assert.equal(audit.body.events.length, 1)
  assert.equal(audit.body.events[0].actor_id, 'ai-approver')

  // 转人工后，审批人照常批准并闭环
  const bob = await login(gate, 'bob', 'bob-password-123')
  const approved = await post(gate, `/approvals/${id}/approve`, {}, bob.token)
  assert.equal(approved.status, 200)
  assert.equal(approved.body.ok, true)
  assert.equal(approved.body.execution.status, 'closed')
})

test('AI 自动审批：执行方式为 manual → 转人工（AI 不代持执行令牌）', async (t) => {
  const gate = await startGate({ isolateState: true, tools: aiTools({ tool: { execution_mode: 'manual' } }) })
  t.after(() => gate.cleanup())
  const res = await hold(gate)
  assert.equal(res.payload.action, 'ask')
  assert.ok(res.payload.ai_fallback.some((x) => x.includes('仅支持 auto')))
  const row = await adminGet(gate, `/approvals/${res.payload.request_id}`)
  assert.equal(row.body.approval.status, 'pending')
})

test('AI 自动审批：影响范围或触发规则不匹配 → 转人工', async (t) => {
  const gate = await startGate({
    isolateState: true,
    tools: aiTools({ autoApprove: { max_hits: 5, scopes: ['prod-write'], rules: ['G1'] } }),
  })
  t.after(() => gate.cleanup())
  const res = await hold(gate)
  assert.equal(res.payload.action, 'ask')
  assert.ok(res.payload.ai_fallback.some((x) => x.includes('不在 AI 允许范围')))
  assert.ok(res.payload.ai_fallback.some((x) => x.includes('不在 AI 允许规则')))
})

test('AI 自动审批：未配置 auto_approve → fail-closed 转人工', async (t) => {
  const tools = defaultTools()
  tools.tools['db.execute'].approval_mode = 'ai'
  delete tools.auto_approve
  const gate = await startGate({ isolateState: true, tools })
  t.after(() => gate.cleanup())
  const res = await hold(gate)
  assert.equal(res.payload.action, 'ask')
  assert.ok(res.payload.ai_fallback.some((x) => x.includes('未配置 AI 自动审批条件')))
  const row = await adminGet(gate, `/approvals/${res.payload.request_id}`)
  assert.equal(row.body.approval.status, 'pending')
})

test('默认人工审批：即使配置了 auto_approve 且工具为 human，也不触发 AI 审批', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const res = await hold(gate)
  assert.equal(res.payload.action, 'ask')
  assert.equal(res.payload.approval_mode, 'human')
  assert.equal(res.payload.ai_fallback, undefined)
  const row = await adminGet(gate, `/approvals/${res.payload.request_id}`)
  assert.equal(row.body.approval.approval_mode, 'human')
  assert.equal(row.body.approval.ai_reason, '')
  const audit = await adminGet(gate, '/audit?action=ai_approval_fallback')
  assert.equal(audit.body.events.length, 0)
})

test('控制台可定义审批方式：切为 AI 后自动批准，详情/列表/时间线均标注 AI 审批官', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())

  const admin = createBrowser(gate)
  await admin.post('/ui/admin/login', { token: gate.adminToken })
  const policies = await admin.get('/ui/policies')
  assert.equal(policies.status, 200)
  assert.match(policies.html, /审批方式与 AI 审批官/)
  assert.match(policies.html, /auto_approve/)
  assert.match(policies.html, /name="approval_mode"/)
  assert.match(policies.html, /AI 自动审批/)
  assert.match(policies.html, /observed_hits ≤ <b>5<\/b> 行/)
  const csrf = admin.csrfFrom(policies.html)

  // 非法审批方式 → 400
  const bad = await admin.post('/ui/tools/db.execute', { _csrf: csrf, approval_mode: 'robot', execution_mode: 'auto', ttl_sec: 900 })
  assert.equal(bad.status, 400)

  // 切为 AI 自动审批（执行方式 auto）
  const updated = await admin.post('/ui/tools/db.execute', {
    _csrf: csrf,
    approval_mode: 'ai',
    execution_mode: 'auto',
    ttl_sec: 900,
  })
  assert.equal(updated.status, 303)

  const res = await hold(gate)
  assert.equal(res.payload.auto_approved, true)
  assert.equal(res.payload.executed, true)

  // 详情页标注 AI 自动批准与理由
  const bob = await loginBrowser(gate)
  const detail = await bob.get(`/ui/approvals/${res.payload.request_id}`)
  assert.equal(detail.status, 200)
  assert.match(detail.html, /AI 自动批准/)
  assert.match(detail.html, /AI 审批官/)
  assert.match(detail.html, /审批方式：AI 自动审批/)
  assert.match(detail.html, /审批方式 AI 自动/)
  assert.match(detail.html, /自动批准：命中 1 行 ≤ 5/)

  // 列表与时间线
  const inbox = await bob.get('/ui/approvals')
  assert.match(inbox.html, /AI 自动批准/)
  const audit = await bob.get('/ui/audit')
  assert.match(audit.html, /AI 审批官 自动批准了/)
  assert.match(audit.html, /ai-approver/)
})

test('沙盒演练：AI 审批模式下「模拟待审批变更」会自动批准并闭环', async (t) => {
  const gate = await startGate({ isolateState: true, toolsFile: join(ROOT, 'config', 'tools.json') })
  t.after(() => gate.cleanup())

  const admin = createBrowser(gate)
  await admin.post('/ui/admin/login', { token: gate.adminToken })
  const policies = await admin.get('/ui/policies')
  const adminCsrf = admin.csrfFrom(policies.html)
  const updated = await admin.post('/ui/tools/db.execute', {
    _csrf: adminCsrf,
    approval_mode: 'ai',
    execution_mode: 'auto',
    ttl_sec: 900,
  })
  assert.equal(updated.status, 303)

  const bob = await loginBrowser(gate)
  const dash = await bob.get('/ui/')
  const csrf = metaCsrf(dash.html)
  const cookie = [...bob.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  const sandboxRes = await fetch(`${gate.url}/ui/api/sandbox`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ action: 'ask', _csrf: csrf }),
  })
  const body = await sandboxRes.json()
  assert.equal(sandboxRes.status, 200)
  assert.equal(body.action, 'auto_approved')
  assert.equal(body.auto_approved, true)
  assert.equal(body.execution.ok, true)
  assert.match(body.message, /AI 审批官已自动批准/)

  const row = await adminGet(gate, `/approvals/${body.request_id}`)
  assert.equal(row.body.approval.status, 'executed')
  assert.equal(row.body.approval.approver_id, 'ai-approver')
})
