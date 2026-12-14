/**
 * M3 端到端：治理控制台（服务端渲染 HTML + Cookie 会话 + CSRF）。
 *
 * 覆盖验收标准：
 *   · 浏览器走完完整闭环：登录 → 收件箱 → 详情看影响预览 → 批准 → 审计流看事件与哈希链 → 打开 HTML 回执；
 *   · 回滚页列出备份/回执版本与回滚步骤，且不提供一键自动回滚；
 *   · 临近过期与已过期均有弹窗提示（过期可一键重新申请）；
 *   · 切 enforce 前展示近 7 天「本会拦截」统计并需二次确认；
 *   · 四眼原则、CSRF、XSS 转义、管理面隔离、Agent/工具策略管理。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  adminGet,
  callTool,
  createBrowser,
  defaultTools,
  login,
  post,
  startGate,
} from './helpers.mjs'

const DML = "UPDATE users SET status='x' WHERE id = 1"
const XSS_SQL = "UPDATE users SET name='<script>alert(1)</script>' WHERE id = 1"

async function hold(gate, extra = {}) {
  return callTool(gate, 'db.execute', { sql: DML, data: gate.data, ...extra })
}

function toolsWith(overrides) {
  const tools = defaultTools()
  Object.assign(tools.tools['db.execute'], overrides)
  return tools
}

async function loginBrowser(gate, username, password) {
  const browser = createBrowser(gate)
  const res = await browser.post('/ui/login', { username, password })
  assert.equal(res.status, 303, `登录应重定向，实际 ${res.status}`)
  assert.equal(res.location, '/ui/approvals')
  return browser
}

function flashFrom(location) {
  const url = new URL(location, 'http://localhost')
  return { msg: url.searchParams.get('msg') || '', tone: url.searchParams.get('tone') || '' }
}

test('未登录访问控制台被重定向到登录页；登录失败 401；登录成功拿到 Cookie', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const browser = createBrowser(gate)

  const anon = await browser.get('/ui/approvals')
  assert.equal(anon.status, 302)
  assert.equal(anon.location, '/ui/login')

  const loginPage = await browser.get('/ui/login')
  assert.equal(loginPage.status, 200)
  assert.match(loginPage.html, /审批人登录/)

  const bad = await browser.post('/ui/login', { username: 'bob', password: 'wrong' })
  assert.equal(bad.status, 401)
  assert.match(bad.html, /账号或口令错误/)

  const ok = await browser.post('/ui/login', { username: 'bob', password: 'bob-password-123' })
  assert.equal(ok.status, 303)
  assert.ok(browser.jar.get('gate_session'))
  const inbox = await browser.get('/ui/approvals')
  assert.equal(inbox.status, 200)
  assert.match(inbox.html, /审批收件箱/)
})

test('收件箱与详情：临近过期弹窗、已过期弹窗 + 一键重新申请', async (t) => {
  const gate = await startGate({ isolateState: true, tools: toolsWith({ ttl_sec: 120 }) })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const browser = await loginBrowser(gate, 'bob', 'bob-password-123')

  const inbox = await browser.get('/ui/approvals')
  assert.equal(inbox.status, 200)
  assert.match(inbox.html, new RegExp(held.payload.request_id))
  assert.match(inbox.html, /过期提示/)
  assert.match(inbox.html, /即将过期/)
  assert.match(inbox.html, /data-expires/)

  const detail = await browser.get(`/ui/approvals/${held.payload.request_id}`)
  assert.equal(detail.status, 200)
  assert.match(detail.html, /即将过期/)
  assert.match(detail.html, /影响预览/)
  assert.match(detail.html, /批准/)
  assert.match(detail.html, /拒绝/)

  // 过期场景
  const gate2 = await startGate({ isolateState: true, tools: toolsWith({ ttl_sec: 1 }) })
  t.after(() => gate2.cleanup())
  const held2 = await hold(gate2)
  await new Promise((resolve) => setTimeout(resolve, 1300))
  const browser2 = await loginBrowser(gate2, 'bob', 'bob-password-123')
  const expiredInbox = await browser2.get('/ui/approvals')
  assert.match(expiredInbox.html, /已过期/)
  assert.match(expiredInbox.html, /一键重新申请/)
  const csrf = browser2.csrfFrom(expiredInbox.html)
  const reapplied = await browser2.post(`/ui/approvals/${held2.payload.request_id}/reapply`, { _csrf: csrf })
  assert.equal(reapplied.status, 303)
  const flash = flashFrom(reapplied.location)
  assert.match(flash.msg, /已重新申请/)
  const newId = reapplied.location.split('/')[3].split('?')[0]
  assert.notEqual(newId, held2.payload.request_id)
})

test('完整闭环：浏览器内 批准 → 受控执行 → 审计流 → HTML 回执 → 回滚页 → 留痕', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const browser = await loginBrowser(gate, 'bob', 'bob-password-123')

  const detail = await browser.get(`/ui/approvals/${held.payload.request_id}`)
  const csrf = browser.csrfFrom(detail.html)
  assert.ok(csrf, '详情页必须带 CSRF 隐藏字段')

  const approved = await browser.post(`/ui/approvals/${held.payload.request_id}/approve`, { _csrf: csrf })
  assert.equal(approved.status, 200, approved.html.slice(0, 300))
  assert.match(approved.html, /执行闭环/)
  assert.match(approved.html, /closed/)
  assert.match(approved.html, /打开 HTML 回执/)

  const htmlMatch = /href="(\/ui\/receipts\/[^"]+)"/.exec(approved.html)
  assert.ok(htmlMatch, '应给出 HTML 回执链接')
  const receipt = await browser.get(htmlMatch[1])
  assert.equal(receipt.status, 200)
  assert.match(receipt.html, /<!DOCTYPE html>/)

  const audit = await browser.get('/ui/audit')
  assert.equal(audit.status, 200)
  assert.match(audit.html, /哈希链健康/)
  assert.match(audit.html, /execute_succeeded/)
  assert.match(audit.html, /approval_approved/)

  const auditSearch = await browser.get('/ui/audit?action=execute_succeeded')
  assert.match(auditSearch.html, /execute_succeeded/)

  const rollbackList = await browser.get('/ui/rollback')
  assert.equal(rollbackList.status, 200)
  assert.match(rollbackList.html, new RegExp(held.payload.request_id))
  assert.match(rollbackList.html, /不自动回滚/)

  const rollback = await browser.get(`/ui/rollback/${held.payload.request_id}`)
  assert.equal(rollback.status, 200)
  assert.match(rollback.html, /备份版本/)
  assert.match(rollback.html, /回执版本/)
  assert.match(rollback.html, /回滚命令模板/)
  assert.match(rollback.html, /不自动回滚/)
  assert.doesNotMatch(rollback.html, /一键自动回滚/)

  // 下载回滚包需二次确认
  const noConfirm = await browser.get(`/ui/rollback/${held.payload.request_id}/package`)
  assert.equal(noConfirm.status, 302)
  const pkgRes = await browser.get(`/ui/rollback/${held.payload.request_id}/package?confirm=yes`)
  assert.equal(pkgRes.status, 200)
  assert.match(pkgRes.headers.get('content-disposition') || '', /attachment/)
  const pkg = JSON.parse(pkgRes.html)
  assert.equal(pkg.backup_versions.length, 1)
  assert.match(pkg.note, /不自动回滚/)

  const ack = await browser.post(`/ui/rollback/${held.payload.request_id}/ack`, {
    _csrf: csrf,
    note: '已人工回滚',
    backup_path: pkg.rollback.backup_path,
  })
  assert.equal(ack.status, 303)
  const audit2 = await browser.get('/ui/audit?action=rollback_ack')
  assert.match(audit2.html, /rollback_ack/)
})

test('manual 模式：批准页显示一次性令牌与执行按钮；重放被拒', async (t) => {
  const gate = await startGate({ isolateState: true, tools: toolsWith({ execution_mode: 'manual' }) })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const browser = await loginBrowser(gate, 'bob', 'bob-password-123')
  const detail = await browser.get(`/ui/approvals/${held.payload.request_id}`)
  const csrf = browser.csrfFrom(detail.html)

  const approved = await browser.post(`/ui/approvals/${held.payload.request_id}/approve`, { _csrf: csrf })
  assert.equal(approved.status, 200)
  assert.match(approved.html, /执行令牌只显示这一次/)
  assert.match(approved.html, new RegExp(`action="/ui/approvals/${held.payload.request_id}/execute"`))
  const tokenMatch = /name="exec_token" value="([0-9a-f]+)"/.exec(approved.html)
  assert.ok(tokenMatch, '批准页必须带一次性执行令牌')

  const executed = await browser.post(`/ui/approvals/${held.payload.request_id}/execute`, {
    _csrf: csrf,
    exec_token: tokenMatch[1],
  })
  assert.equal(executed.status, 200)
  assert.match(executed.html, /执行闭环/)

  const replay = await browser.post(`/ui/approvals/${held.payload.request_id}/execute`, {
    _csrf: csrf,
    exec_token: tokenMatch[1],
  })
  assert.equal(replay.status, 409)
  assert.match(replay.html, /不可执行|重放|已被使用/)
})

test('dual 模式：审批人批准后，另一位责任人确认并执行', async (t) => {
  const gate = await startGate({ isolateState: true, tools: toolsWith({ execution_mode: 'dual' }) })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await loginBrowser(gate, 'bob', 'bob-password-123')
  const bobDetail = await bob.get(`/ui/approvals/${held.payload.request_id}`)
  const bobCsrf = bob.csrfFrom(bobDetail.html)

  const approved = await bob.post(`/ui/approvals/${held.payload.request_id}/approve`, { _csrf: bobCsrf })
  assert.equal(approved.status, 303)
  assert.match(flashFrom(approved.location).msg, /等待第二位责任人确认/)

  const carol = await loginBrowser(gate, 'carol', 'carol-password-123')
  const carolDetail = await carol.get(`/ui/approvals/${held.payload.request_id}`)
  const carolCsrf = carol.csrfFrom(carolDetail.html)
  assert.match(carolDetail.html, /我已确认/)

  const confirmed = await carol.post(`/ui/approvals/${held.payload.request_id}/confirm`, { _csrf: carolCsrf })
  assert.equal(confirmed.status, 200)
  assert.match(confirmed.html, new RegExp(`action="/ui/approvals/${held.payload.request_id}/execute"`))
  const tokenMatch = /name="exec_token" value="([0-9a-f]+)"/.exec(confirmed.html)
  assert.ok(tokenMatch)
  const executed = await carol.post(`/ui/approvals/${held.payload.request_id}/execute`, {
    _csrf: carolCsrf,
    exec_token: tokenMatch[1],
  })
  assert.equal(executed.status, 200)
  assert.match(executed.html, /执行闭环/)

  // 审批人自己不能确认
  const gate2 = await startGate({ isolateState: true, tools: toolsWith({ execution_mode: 'dual' }) })
  t.after(() => gate2.cleanup())
  const held2 = await hold(gate2)
  const bob2 = await loginBrowser(gate2, 'bob', 'bob-password-123')
  const d2 = await bob2.get(`/ui/approvals/${held2.payload.request_id}`)
  await bob2.post(`/ui/approvals/${held2.payload.request_id}/approve`, { _csrf: bob2.csrfFrom(d2.html) })
  const d3 = await bob2.get(`/ui/approvals/${held2.payload.request_id}`)
  assert.match(d3.html, /确认人与审批人不是同一人/)
  const self = await bob2.post(`/ui/approvals/${held2.payload.request_id}/confirm`, { _csrf: bob2.csrfFrom(d3.html) })
  assert.equal(self.status, 403)
})

test('四眼原则：Agent 责任人打开详情看到提示且不能审批；管理员会话不能代批', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const held = await hold(gate)

  const owner = await loginBrowser(gate, 'alice-owner', 'alice-password-123')
  const detail = await owner.get(`/ui/approvals/${held.payload.request_id}`)
  assert.equal(detail.status, 200)
  assert.match(detail.html, /你是该 Agent 的责任人/)
  assert.doesNotMatch(detail.html, /✓ 批准/)
  const attempt = await owner.post(`/ui/approvals/${held.payload.request_id}/approve`, {
    _csrf: owner.csrfFrom(detail.html),
  })
  assert.equal(attempt.status, 403)
  assert.match(attempt.html, /四眼原则/)

  // 管理员登录只能看策略/管理；审批动作需要审批人会话
  const admin = createBrowser(gate)
  const adminLogin = await admin.post('/ui/admin/login', { token: gate.adminToken })
  assert.equal(adminLogin.status, 303)
  const adminInbox = await admin.get('/ui/approvals')
  assert.equal(adminInbox.status, 200)
  assert.match(adminInbox.html, /当前为管理员会话/)
  const adminApprove = await admin.post(`/ui/approvals/${held.payload.request_id}/approve`, {
    _csrf: admin.csrfFrom(adminInbox.html),
  })
  assert.equal(adminApprove.status, 403)
})

test('CSRF：缺少或错误的 _csrf 一律 403', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const browser = await loginBrowser(gate, 'bob', 'bob-password-123')
  const detail = await browser.get(`/ui/approvals/${held.payload.request_id}`)
  assert.ok(browser.csrfFrom(detail.html))

  const missing = await browser.post(`/ui/approvals/${held.payload.request_id}/approve`, {})
  assert.equal(missing.status, 403)
  const wrong = await browser.post(`/ui/approvals/${held.payload.request_id}/approve`, { _csrf: 'nope' })
  assert.equal(wrong.status, 403)
  const row = await adminGet(gate, `/approvals/${held.payload.request_id}`)
  assert.equal(row.body.approval.status, 'pending')
})

test('XSS：含 <script> 的参数在收件箱与详情页被转义', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const held = await callTool(gate, 'db.execute', { sql: XSS_SQL, data: gate.data })
  assert.equal(held.payload.action, 'ask')
  const browser = await loginBrowser(gate, 'bob', 'bob-password-123')
  for (const path of ['/ui/approvals', `/ui/approvals/${held.payload.request_id}`]) {
    const page = await browser.get(path)
    assert.equal(page.status, 200)
    assert.ok(!page.html.includes('<script>alert(1)</script>'), `${path} 不得包含未转义脚本`)
    assert.ok(page.html.includes('&lt;script&gt;'), `${path} 应转义脚本标签`)
  }
})

test('策略页：切 enforce 前展示近 7 天「本会拦截」统计并要求二次确认', async (t) => {
  const gate = await startGate({ isolateState: true, stateMode: 'dry-run', policyMode: '' })
  t.after(() => gate.cleanup())
  // dry-run 下：DDL 本会 deny、DML 本会 ask，但都放行并记录
  await callTool(gate, 'db.execute', { sql: 'DROP TABLE users', data: gate.data })
  await hold(gate)
  const stats = gate.ctx.store.dryRunStats(new Date(Date.now() - 7 * 86400000).toISOString())
  assert.equal(stats.deny, 1)
  assert.equal(stats.ask, 1)

  const admin = createBrowser(gate)
  assert.equal((await admin.get('/ui/policies')).status, 302, '未登录管理员应被重定向')
  const loginRes = await admin.post('/ui/admin/login', { token: 'wrong' })
  assert.equal(loginRes.status, 401)
  assert.equal((await admin.post('/ui/admin/login', { token: gate.adminToken })).status, 303)

  const policies = await admin.get('/ui/policies')
  assert.equal(policies.status, 200)
  assert.match(policies.html, /dry-run/)
  assert.match(policies.html, /本会拦截/)
  assert.match(policies.html, /deny <b>1<\/b> 次/)
  assert.match(policies.html, /ask <b>1<\/b> 次/)
  const csrf = admin.csrfFrom(policies.html)

  const confirmPage = await admin.get('/ui/policies/mode?to=enforce')
  assert.equal(confirmPage.status, 200)
  assert.match(confirmPage.html, /确认切换策略模式/)
  assert.match(confirmPage.html, /本会拦截（deny）/)

  // 未带 confirm=1 不允许切
  const noConfirm = await admin.post('/ui/policies/mode', { _csrf: csrf, mode: 'enforce' })
  assert.equal(noConfirm.status, 400)
  const state = JSON.parse(readFileSync(join(gate.ctx.cfg.guardrailHome, 'state', 'mode.json'), 'utf8'))
  assert.equal(state.mode, 'dry-run')

  const switched = await admin.post('/ui/policies/mode', { _csrf: csrf, mode: 'enforce', confirm: '1' })
  assert.equal(switched.status, 303)
  const state2 = JSON.parse(readFileSync(join(gate.ctx.cfg.guardrailHome, 'state', 'mode.json'), 'utf8'))
  assert.equal(state2.mode, 'enforce')
  const audit = await admin.get('/ui/audit?action=policy_mode_changed')
  assert.match(audit.html, /policy_mode_changed/)
})

test('策略页：维护出网白名单、保护目录、Agent 令牌与工具策略', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const admin = createBrowser(gate)
  await admin.post('/ui/admin/login', { token: gate.adminToken })
  const page = await admin.get('/ui/policies')
  const csrf = admin.csrfFrom(page.html)

  // 白名单
  const hosts = await admin.post('/ui/policies/lists', { _csrf: csrf, kind: 'hosts', allow_hosts: 'api.example.com\n# 注释\ncdn.example.com\n' })
  assert.equal(hosts.status, 303)
  const hostsFile = readFileSync(join(gate.ctx.cfg.guardrailHome, 'state', 'allow-hosts.txt'), 'utf8')
  assert.match(hostsFile, /api\.example\.com/)
  assert.match(hostsFile, /cdn\.example\.com/)
  assert.doesNotMatch(hostsFile, /注释/)

  // 保护目录
  const paths = await admin.post('/ui/policies/lists', {
    _csrf: csrf,
    kind: 'paths',
    protect: 'data/business\nassets/legacy',
    allow: 'data/business/inbox',
  })
  assert.equal(paths.status, 303)
  const pathsJson = JSON.parse(readFileSync(join(gate.ctx.cfg.guardrailHome, 'state', 'protected-paths.json'), 'utf8'))
  assert.deepEqual(pathsJson.protect, ['data/business', 'assets/legacy'])
  assert.deepEqual(pathsJson.allow, ['data/business/inbox'])

  // 新增 Agent：令牌只显示一次，且新令牌立即可用
  const created = await admin.post('/ui/agents', {
    _csrf: csrf,
    id: 'agent-new',
    name: 'new-agent',
    owner_id: 'user:dave',
    token: '',
  })
  assert.equal(created.status, 200)
  assert.match(created.html, /令牌（只显示一次/)
  const tokenMatch = /令牌（只显示一次，请立即保存）：([0-9a-f]+)/.exec(created.html)
  assert.ok(tokenMatch, '应回显一次性令牌')
  const mcpRes = await fetch(`${gate.url}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenMatch[1]}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  assert.equal(mcpRes.status, 200, '新 Agent 令牌应立即可用')

  // 停用 Agent → 令牌失效
  const toggled = await admin.post('/ui/agents/agent-new/toggle', { _csrf: csrf })
  assert.equal(toggled.status, 303)
  const mcpAfter = await fetch(`${gate.url}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenMatch[1]}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  assert.equal(mcpAfter.status, 401)

  // 工具策略：切换执行方式与 TTL（影响后续审批单）
  const toolPolicy = await admin.post('/ui/tools/db.execute', { _csrf: csrf, execution_mode: 'manual', ttl_sec: 600 })
  assert.equal(toolPolicy.status, 303)
  const held = await hold(gate)
  assert.equal(held.payload.execution_mode, 'manual')
  const row = await adminGet(gate, `/approvals/${held.payload.request_id}`)
  assert.equal(row.body.approval.ttl_sec, 600)
  assert.equal(row.body.approval.expires_in_sec <= 600 && row.body.approval.expires_in_sec > 500, true)
})

test('API 未被控制台影响：Bearer 调用 /approvals 仍返回 JSON', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await login(gate, 'bob', 'bob-password-123')
  const res = await fetch(`${gate.url}/approvals?status=pending`, {
    headers: { authorization: `Bearer ${bob.token}` },
  })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.approvals.length, 1)
  assert.equal(body.approvals[0].id, held.payload.request_id)
})
