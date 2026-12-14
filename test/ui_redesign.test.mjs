/**
 * 控制台重设计（M3.1）端到端：态势总览 / 决策驾驶舱 / 事件时间线 / 接入向导 / 沙盒演练 / 双主题资源。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { callTool, createBrowser, defaultTools, post, ROOT, startGate } from './helpers.mjs'
import { join } from 'node:path'

const DML = "UPDATE users SET status='x' WHERE id = 1"

async function hold(gate, extra = {}) {
  return callTool(gate, 'db.execute', { sql: DML, data: gate.data, ...extra })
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

async function sandboxCall(gate, browser, action, csrf) {
  const cookie = [...browser.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  const res = await fetch(`${gate.url}/ui/api/sandbox`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ action, _csrf: csrf }),
  })
  return { status: res.status, body: await res.json() }
}

test('重设计外壳：未登录重定向、静态资源、统一登录页与双主题', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const browser = createBrowser(gate)

  const anon = await browser.get('/ui/')
  assert.equal(anon.status, 302)
  assert.equal(anon.location, '/ui/login')

  const login = await browser.get('/ui/login')
  assert.equal(login.status, 200)
  assert.match(login.html, /审批人登录/)
  assert.match(login.html, /管理员登录/)
  assert.match(login.html, /Agent 只出方案/)
  assert.match(login.html, /\/ui\/static\/theme\.js/)
  assert.match(login.html, /\/ui\/static\/app\.css/)

  const css = await browser.get('/ui/static/app.css')
  assert.equal(css.status, 200)
  assert.match(css.headers.get('content-type') || '', /text\/css/)
  assert.match(css.html, /\[data-theme="dark"\]/)
  assert.match(css.html, /--accent:/)

  const js = await browser.get('/ui/static/app.js')
  assert.equal(js.status, 200)
  assert.match(js.html, /data-sandbox/)
  assert.match(js.html, /ag-theme/)

  const theme = await browser.get('/ui/static/theme.js')
  assert.equal(theme.status, 200)
  assert.match(theme.html, /data-theme/)
})

test('态势总览：核心指标、待处理队列、实时动态、沙盒入口', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  await callTool(gate, 'db.execute', { sql: 'DROP TABLE users', data: gate.data })
  const held = await hold(gate)
  const browser = await loginBrowser(gate)

  const dash = await browser.get('/ui/')
  assert.equal(dash.status, 200)
  assert.match(dash.html, /安全态势总览/)
  assert.match(dash.html, /待我拍板/)
  assert.match(dash.html, /今日已拦截高危/)
  assert.match(dash.html, /今日已闭环执行/)
  assert.match(dash.html, /审计链健康/)
  assert.match(dash.html, /Enforce 保护中/)
  assert.match(dash.html, /审计链完整/)
  assert.match(dash.html, /data-sandbox="deny"/)
  assert.match(dash.html, /data-sandbox="ask"/)
  assert.match(dash.html, new RegExp(held.payload.request_id))
  assert.match(dash.html, /data-live="pending">1</)
  assert.match(dash.html, /data-live="denied">1</)
  assert.match(dash.html, /data-expires/)
  // 实时动态是人话，不是原始枚举
  assert.match(dash.html, /调用被拦截/)
  assert.match(dash.html, /申请执行/)
  assert.match(dash.html, /沙盒演练/)
  assert.match(dash.html, /<meta name="csrf" content="[^"]+">/)
})

test('审批决策驾驶舱：生命周期步骤条、自检清单与人话标题', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const browser = await loginBrowser(gate)

  const detail = await browser.get(`/ui/approvals/${held.payload.request_id}`)
  assert.equal(detail.status, 200)
  assert.match(detail.html, /申请执行/)
  assert.match(detail.html, /等待人工拍板/)
  assert.match(detail.html, /等待审批/)
  assert.match(detail.html, /备份与执行/)
  assert.match(detail.html, /回执闭环/)
  assert.match(detail.html, /安全自检/)
  assert.match(detail.html, /四眼原则通过/)
  assert.match(detail.html, /命中数已锁定/)
  assert.match(detail.html, /受控执行已就绪/)
  assert.match(detail.html, /决策/)
  assert.match(detail.html, /sql-kw/) // SQL 语法高亮
  assert.match(detail.html, /剩余有效期/)
  assert.match(detail.html, /查看完整变更方案与技术明细/)
  assert.match(detail.html, /✓ 批准/)
  assert.match(detail.html, /✗ 拒绝/)
  assert.equal(detail.html.includes('<script>alert'), false)
})

test('审计与时间线：按审批单聚合故事 + 原始表视图 + 筛选', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await loginBrowser(gate)
  const detail = await bob.get(`/ui/approvals/${held.payload.request_id}`)
  const approved = await bob.post(`/ui/approvals/${held.payload.request_id}/approve`, { _csrf: bob.csrfFrom(detail.html) })
  assert.equal(approved.status, 200)

  const audit = await bob.get('/ui/audit')
  assert.equal(audit.status, 200)
  assert.match(audit.html, /审计与时间线/)
  assert.match(audit.html, /哈希链健康/)
  assert.match(audit.html, /受控执行已闭环/)
  assert.match(audit.html, /批准了/)
  assert.match(audit.html, /class="story"/)
  assert.match(audit.html, /class="tl-item/)
  assert.match(audit.html, /原始事件/)
  assert.match(audit.html, /系统与登录活动/)
  assert.match(audit.html, /时间线/)
  assert.match(audit.html, /原始表/)
  const reqStory = new RegExp(held.payload.request_id)
  assert.match(audit.html, reqStory)

  const table = await bob.get('/ui/audit?view=table')
  assert.equal(table.status, 200)
  assert.match(table.html, /序号/)
  assert.match(table.html, /execute_succeeded/)

  const filtered = await bob.get('/ui/audit?action=execute_succeeded')
  assert.match(filtered.html, /execute_succeeded/)
  assert.equal(filtered.html.includes('approval_approved'), false)
})

test('沙盒演练：deny 只写审计；ask 生成真实待审批单（需 CSRF）', async (t) => {
  const gate = await startGate({ isolateState: true, toolsFile: join(ROOT, 'config', 'tools.json') })
  t.after(() => gate.cleanup())
  const browser = await loginBrowser(gate)
  const dash = await browser.get('/ui/')
  const csrf = metaCsrf(dash.html)
  assert.ok(csrf, '缺少 meta csrf')

  // 无 CSRF → 403
  const bad = await sandboxCall(gate, browser, 'deny', 'wrong')
  assert.equal(bad.status, 403)

  const deny = await sandboxCall(gate, browser, 'deny', csrf)
  assert.equal(deny.status, 200)
  assert.equal(deny.body.ok, true)
  assert.equal(deny.body.rule, 'G1')
  assert.match(deny.body.message, /已模拟拦截/)

  const afterDeny = await browser.get('/ui/')
  assert.match(afterDeny.html, /data-live="denied">1</)
  assert.match(afterDeny.html, /沙盒演练/)

  const ask = await sandboxCall(gate, browser, 'ask', csrf)
  assert.equal(ask.status, 200, JSON.stringify(ask.body))
  assert.equal(ask.body.ok, true)
  assert.match(ask.body.request_id, /^REQ-\d{8}-\d{3}$/)

  const afterAsk = await browser.get('/ui/')
  assert.match(afterAsk.html, /data-live="pending">1</)
  assert.match(afterAsk.html, new RegExp(ask.body.request_id))
  const inbox = await browser.get('/ui/approvals?status=pending')
  assert.match(inbox.html, new RegExp(ask.body.request_id))

  const audit = await browser.get('/ui/audit')
  assert.match(audit.html, /沙盒演练/)
})

test('沙盒接口未登录不可用', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const res = await fetch(`${gate.url}/ui/api/sandbox`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'deny' }),
    redirect: 'manual',
  })
  assert.equal(res.status, 302)
  const summary = await fetch(`${gate.url}/ui/api/summary`)
  assert.equal(summary.status, 401)
})

test('回滚快照页：人工回滚 4 步指引，仍无一键自动回滚', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const held = await hold(gate)
  const bob = await loginBrowser(gate)
  const detail = await bob.get(`/ui/approvals/${held.payload.request_id}`)
  await bob.post(`/ui/approvals/${held.payload.request_id}/approve`, { _csrf: bob.csrfFrom(detail.html) })

  const rollback = await bob.get(`/ui/rollback/${held.payload.request_id}`)
  assert.equal(rollback.status, 200)
  assert.match(rollback.html, /人工回滚指引/)
  assert.match(rollback.html, /校验备份指纹/)
  assert.match(rollback.html, /按回滚说明人工还原/)
  assert.match(rollback.html, /登记回滚留痕/)
  assert.match(rollback.html, /系统不自动回滚/)
  assert.match(rollback.html, /不自动回滚/)
  assert.doesNotMatch(rollback.html, /一键自动回滚/)
})

test('策略与接入：接入向导、MCP 配置片段（含新令牌）、内置规则速览', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const admin = createBrowser(gate)
  await admin.post('/ui/admin/login', { token: gate.adminToken })
  const page = await admin.get('/ui/policies')
  assert.equal(page.status, 200)
  assert.match(page.html, /策略与接入/)
  assert.match(page.html, /Agent 接入向导/)
  assert.match(page.html, /mcpServers/)
  assert.match(page.html, /内置防护规则/)
  assert.match(page.html, /生产库 DDL/)
  assert.match(page.html, /data-copy=/)

  const csrf = page.html.match(/name="_csrf" value="([^"]+)"/)[1]
  const created = await admin.post('/ui/agents', {
    _csrf: csrf,
    id: 'agent-onboard',
    name: 'onboard',
    owner_id: 'user:dave',
    token: '',
  })
  assert.equal(created.status, 200)
  const tokenMatch = /令牌（只显示一次，请立即保存）：([0-9a-f]+)/.exec(created.html)
  assert.ok(tokenMatch, '应回显一次性令牌')
  assert.match(created.html, new RegExp(`Bearer ${tokenMatch[1]}`), 'MCP 配置片段应包含新令牌')
  assert.match(created.html, /复制令牌/)
})

test('未登录访问策略页仍重定向到登录页；审批人会话看到「当前为管理员会话」提示', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const admin = createBrowser(gate)
  const anon = await admin.get('/ui/policies')
  assert.equal(anon.status, 302)
  assert.equal(anon.location, '/ui/login')

  const bob = await loginBrowser(gate)
  const dash = await bob.get('/ui/')
  assert.doesNotMatch(dash.html, /策略与接入/) // 审批人导航不显示管理入口
  const policy = await bob.get('/ui/policies')
  assert.equal(policy.status, 302)
  assert.match(policy.location, /\/ui\/login\?tab=admin/)
})
