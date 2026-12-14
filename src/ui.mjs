/**
 * 治理控制台路由（M3）：服务端渲染 HTML + Cookie 会话 + CSRF 双重提交。
 *
 * 与 JSON API 分离：控制台全部挂在 /ui/* 下，API 路径（/approvals、/audit、/rollback 等）保持不变。
 * 所有状态变更动作复用 M2 的 approve/confirm/execute/reject/reapply 核心逻辑，不另写一套。
 */
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import * as views from './console.mjs'
import { esc } from './console.mjs'
import { randomToken } from './hash.mjs'
import { buildRollbackPackage } from './rollback.mjs'
import { readGuardrailState, writeAllowHosts, writeMode, writeProtectedPaths } from './state_admin.mjs'
import { resolveToolPolicy } from './approval.mjs'

const COOKIE_SESSION = 'gate_session'
const COOKIE_ADMIN = 'gate_admin'
const COOKIE_CSRF = 'gate_csrf'
const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

function parseCookies(req) {
  const out = {}
  const header = req.headers.cookie || ''
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key) {
      try {
        out[key] = decodeURIComponent(value)
      } catch {
        out[key] = value
      }
    }
  }
  return out
}

function appendCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie')
  if (!prev) res.setHeader('Set-Cookie', [cookie])
  else res.setHeader('Set-Cookie', Array.isArray(prev) ? [...prev, cookie] : [prev, cookie])
}

function setCookie(res, name, value, { maxAge, httpOnly = true } = {}) {
  let cookie = `${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax`
  if (httpOnly) cookie += '; HttpOnly'
  if (maxAge !== undefined) cookie += `; Max-Age=${maxAge}`
  appendCookie(res, cookie)
}

function clearCookie(res, name) {
  appendCookie(res, `${name}=; Path=/; SameSite=Lax; HttpOnly; Max-Age=0`)
}

function sendHtml(res, status, html) {
  const body = Buffer.from(html, 'utf8')
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': body.length,
    'content-security-policy': CSP,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  })
  res.end(body)
}

function redirect(res, location, status = 303) {
  res.writeHead(status, { location, 'content-security-policy': CSP })
  res.end()
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function readForm(req, maxBytes) {
  const raw = await readBody(req, maxBytes)
  const params = new URLSearchParams(raw)
  const out = {}
  for (const [key, value] of params) out[key] = value
  return out
}

export function createUiHandler(ctx, actions) {
  const { cfg, store, registry } = ctx
  const { audit, decorate, approve, confirm, execute, reapply, reject } = actions
  const receiptsDir = join(dirname(cfg.db), 'receipts')

  function sessionOf(req) {
    const cookies = parseCookies(req)
    let approver = null
    if (cookies[COOKIE_SESSION]) {
      const row = store.sessionByToken(cookies[COOKIE_SESSION])
      if (row) {
        const item = store.approverById(row.approver_id)
        if (item && item.status === 'active') approver = item
      }
    }
    const admin = Boolean(cfg.adminToken) && cookies[COOKIE_ADMIN] === cfg.adminToken
    const view = approver
      ? { display: `审批人 · ${approver.display_name || approver.username}`, id: approver.id }
      : admin
        ? { display: '管理员', id: 'admin' }
        : null
    return { approver, admin, view, cookies }
  }

  function ensureCsrf(req, res) {
    const { cookies } = sessionOf(req)
    if (cookies[COOKIE_CSRF]) return cookies[COOKIE_CSRF]
    const token = randomToken(16)
    setCookie(res, COOKIE_CSRF, token, { httpOnly: true })
    return token
  }

  function csrfOk(req, form) {
    const { cookies } = sessionOf(req)
    return Boolean(cookies[COOKIE_CSRF]) && form._csrf === cookies[COOKIE_CSRF]
  }

  function toView(row) {
    const decorated = decorate(row)
    let plan = {}
    let args = {}
    try {
      plan = JSON.parse(row.plan_json || '{}')
    } catch {
      plan = {}
    }
    try {
      args = JSON.parse(row.arguments_json || '{}')
    } catch {
      args = {}
    }
    return { ...decorated, plan, args }
  }

  function planMarkdown(row) {
    if (!row.plan_path || !existsSync(row.plan_path)) return ''
    try {
      const text = readFileSync(row.plan_path, 'utf8')
      return text.length > 20000 ? `${text.slice(0, 20000)}\n…（已截断）` : text
    } catch {
      return ''
    }
  }

  function normaliseTone(tone) {
    return ['ok', 'err', 'warn', 'info'].includes(tone) ? tone : 'info'
  }

  function flashFrom(url) {
    const msg = url.searchParams.get('msg') || ''
    if (!msg) return ''
    return { text: msg, tone: normaliseTone(url.searchParams.get('tone') || 'info') }
  }

  function authRedirect(res) {
    return redirect(res, '/ui/login', 302)
  }

  function forbidden(res, message = '需要审批人会话或管理员会话') {
    const csrf = randomToken(8)
    return sendHtml(res, 403, views.pageError({ status: 403, message }))
  }

  function effectiveState() {
    const state = readGuardrailState(cfg)
    if (cfg.policyMode) return { ...state, mode: cfg.policyMode, envOverride: true }
    return { ...state, envOverride: false }
  }

  function policiesPage(res, { user, flash = '', status = 200 } = {}) {
    const csrf = user.csrf
    const state = effectiveState()
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
    const stats = store.dryRunStats(since)
    const agents = store.listAgents()
    const tools = registry.names().map((name) => ({ tool: name, ...resolveToolPolicy(store, registry, name) }))
    const html = views.pagePolicies({
      state,
      stats,
      agents,
      tools,
      user: user.view,
      csrf,
      flash: flash || '',
    })
    return sendHtml(res, status, html)
  }

  async function handle(req, res, url) {
    const path = url.pathname
    const method = req.method
    const session = sessionOf(req)

    // ── 静态资源 ────────────────────────────────────────────
    if (method === 'GET' && path === '/ui/static/app.css') {
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'content-security-policy': CSP })
      return res.end(views.APP_CSS)
    }
    if (method === 'GET' && path === '/ui/static/app.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'content-security-policy': CSP })
      return res.end(views.APP_JS)
    }

    // ── 登录 ────────────────────────────────────────────────
    if (path === '/' && method === 'GET') return redirect(res, '/ui/approvals', 302)

    if (path === '/ui/login') {
      if (method === 'GET') return sendHtml(res, 200, views.pageLogin({}))
      if (method === 'POST') {
        const form = await readForm(req, cfg.maxBodyBytes)
        const approver = store.verifyApprover(String(form.username || ''), String(form.password || ''))
        if (!approver) {
          audit('login_failed_ui', { payload: { username: String(form.username || '') } })
          return sendHtml(res, 401, views.pageLogin({ error: '账号或口令错误' }))
        }
        const sess = store.createSession(approver.id, cfg.sessionTtlSec)
        setCookie(res, COOKIE_SESSION, sess.token, { maxAge: cfg.sessionTtlSec })
        audit('login', { actorId: approver.id, payload: { username: approver.username, via: 'console' } })
        return redirect(res, '/ui/approvals')
      }
    }

    if (path === '/ui/admin/login') {
      if (method === 'GET') return sendHtml(res, 200, views.pageAdminLogin({}))
      if (method === 'POST') {
        const form = await readForm(req, cfg.maxBodyBytes)
        if (!cfg.adminToken || String(form.token || '') !== cfg.adminToken) {
          audit('admin_login_failed_ui', { payload: {} })
          return sendHtml(res, 401, views.pageAdminLogin({ error: '管理令牌无效' }))
        }
        setCookie(res, COOKIE_ADMIN, cfg.adminToken, { maxAge: cfg.sessionTtlSec * 2 })
        audit('admin_login', { actorId: 'admin', payload: { via: 'console' } })
        return redirect(res, '/ui/policies')
      }
    }

    if (path === '/ui/logout' && method === 'POST') {
      const form = await readForm(req, cfg.maxBodyBytes)
      if (!csrfOk(req, form)) return sendHtml(res, 403, views.pageError({ status: 403, message: 'CSRF 校验失败' }))
      clearCookie(res, COOKIE_SESSION)
      clearCookie(res, COOKIE_ADMIN)
      clearCookie(res, COOKIE_CSRF)
      return redirect(res, '/ui/login')
    }

    // ── 以下页面需要会话 ────────────────────────────────────
    if (!session.approver && !session.admin) return authRedirect(res)
    const csrf = ensureCsrf(req, res)
    const user = { view: session.view, csrf, req }

    // ── 审批收件箱 ──────────────────────────────────────────
    if (path === '/ui/approvals' && method === 'GET') {
      const status = url.searchParams.get('status') || ''
      const approvals = store.listApprovals(status, 100).map(toView)
      return sendHtml(
        res,
        200,
        views.pageApprovals({
          approvals,
          user: session.view,
          csrf,
          canAdmin: session.admin && !session.approver,
          flash: flashFrom(url),
        }),
      )
    }

    const approvalMatch = /^\/ui\/approvals\/([A-Za-z0-9-]+)(?:\/(approve|reject|confirm|execute|reapply))?$/.exec(path)
    if (approvalMatch) {
      const id = approvalMatch[1]
      const action = approvalMatch[2] || ''
      const row = store.getApproval(id)
      if (!row) return sendHtml(res, 404, views.pageError({ status: 404, message: '审批单不存在' }))

      if (method === 'GET' && !action) {
        const view = toView(row)
        const versions = store.listVersions(id)
        const receiptLinks = versions.receipts
          .filter((item) => item.html_path)
          .map((item) => basename(item.html_path))
        const agent = store.getAgent(row.agent_id)
        const isOwner = Boolean(session.approver && agent && session.approver.id === agent.owner_id)
        const canConfirm = Boolean(session.approver && session.approver.id !== row.approver_id)
        return sendHtml(
          res,
          200,
          views.pageApprovalDetail({
            a: view,
            planText: view.plan,
            receiptLinks,
            user: session.view,
            csrf,
            canAct: Boolean(session.approver),
            isOwner,
            canConfirm,
            flash: flashFrom(url),
          }),
        )
      }

      if (method === 'POST' && action) {
        const form = await readForm(req, cfg.maxBodyBytes)
        if (!csrfOk(req, form)) return sendHtml(res, 403, views.pageError({ status: 403, message: 'CSRF 校验失败' }))

        if (action === 'reapply') {
          if (!session.approver && !session.admin) return forbidden(res)
          const out = await reapply(id, session.approver ? session.approver.id : 'admin')
          if (out.status === 201) {
            return redirect(
              res,
              `/ui/approvals/${encodeURIComponent(out.body.request_id)}?msg=${encodeURIComponent(`已重新申请：${out.body.request_id}`)}&tone=ok`,
            )
          }
          return sendHtml(
            res,
            409,
            views.pageActionResult({
              title: '重新申请失败',
              message: out.body.error || '无法重新申请',
              tone: 'err',
              a: id,
              user: session.view,
              csrf,
            }),
          )
        }

        if (!session.approver) {
          return sendHtml(
            res,
            403,
            views.pageError({ status: 403, message: '审批操作需要审批人会话，请用审批人账号登录（管理员会话不能审批）' }),
          )
        }
        const approver = session.approver

        if (action === 'approve') {
          const out = await approve(id, approver)
          if (out.status === 200) {
            if (out.body.mode === 'auto') {
              return sendHtml(
                res,
                200,
                views.pageActionResult({
                  title: out.body.ok ? '已批准并执行闭环' : '已批准，但执行未闭环',
                  message: out.body.ok
                    ? '审批通过，服务端受控执行已完成四道门槛并闭环。'
                    : '审批通过，但受控执行未闭环（详见回执与审计；系统不自动回滚）。',
                  tone: out.body.ok ? 'ok' : 'err',
                  execution: out.body.execution,
                  a: id,
                  user: session.view,
                  csrf,
                }),
              )
            }
            if (out.body.mode === 'manual') {
              return sendHtml(
                res,
                200,
                views.pageActionResult({
                  title: '已批准（manual 模式）',
                  message: '已批准；请确认变更窗口后点击「执行变更」（令牌只显示一次）。',
                  tone: 'ok',
                  token: out.body.exec_token,
                  executeAction: `/ui/approvals/${id}/execute`,
                  a: id,
                  user: session.view,
                  csrf,
                }),
              )
            }
            return redirect(
              res,
              `/ui/approvals/${id}?msg=${encodeURIComponent('已批准；dual 模式等待第二位责任人确认')}&tone=ok`,
            )
          }
          return sendHtml(
            res,
            out.status === 403 ? 403 : 409,
            views.pageActionResult({
              title: '无法批准',
              message: out.body.error || '操作失败',
              tone: 'err',
              a: id,
              user: session.view,
              csrf,
            }),
          )
        }

        if (action === 'reject') {
          const out = await reject(id, approver)
          if (out.status === 200) {
            return redirect(res, `/ui/approvals/${id}?msg=${encodeURIComponent('已拒绝该审批单')}&tone=ok`)
          }
          return sendHtml(
            res,
            out.status === 404 ? 404 : 409,
            views.pageActionResult({
              title: '无法拒绝',
              message: out.body.error || '操作失败',
              tone: 'err',
              a: id,
              user: session.view,
              csrf,
            }),
          )
        }

        if (action === 'confirm') {
          const out = await confirm(id, approver)
          if (out.status === 200 && out.body.exec_token) {
            return sendHtml(
              res,
              200,
              views.pageActionResult({
                title: '已确认（dual 模式）',
                message: '你已成为本次执行的第二责任人；令牌只显示一次，确认变更窗口后点击执行。',
                tone: 'ok',
                token: out.body.exec_token,
                executeAction: `/ui/approvals/${id}/execute`,
                a: id,
                user: session.view,
                csrf,
              }),
            )
          }
          return sendHtml(
            res,
            out.status === 403 ? 403 : 409,
            views.pageActionResult({
              title: '无法确认',
              message: out.body.error || '操作失败',
              tone: 'err',
              a: id,
              user: session.view,
              csrf,
            }),
          )
        }

        if (action === 'execute') {
          const out = await execute(id, approver, String(form.exec_token || ''))
          const execution = out.body.execution || null
          const ok = out.status === 200 && execution && execution.ok
          return sendHtml(
            res,
            ok ? 200 : 409,
            views.pageActionResult({
              title: ok ? '执行闭环' : '执行未闭环',
              message: ok
                ? '受控执行已完成四道门槛并闭环。'
                : execution
                  ? execution.reason || execution.message || '执行被拒绝（详见审计）'
                  : out.body.error || '执行被拒绝',
              tone: ok ? 'ok' : 'err',
              execution: execution && execution.ok !== undefined ? execution : null,
              a: id,
              user: session.view,
              csrf,
            }),
          )
        }
      }
    }

    // ── 审计流 ──────────────────────────────────────────────
    if (path === '/ui/audit' && method === 'GET') {
      const query = {
        term: url.searchParams.get('term') || '',
        action: url.searchParams.get('action') || '',
        rule_id: url.searchParams.get('rule_id') || '',
        agent_id: url.searchParams.get('agent_id') || '',
        since: url.searchParams.get('since') || '',
        until: url.searchParams.get('until') || '',
      }
      const events = store.searchAudit({ ...query, limit: 100 })
      const chain = store.verifyChain()
      return sendHtml(res, 200, views.pageAudit({ events, chain, user: session.view, csrf, query }))
    }

    // ── HTML 回执 ───────────────────────────────────────────
    const receiptMatch = /^\/ui\/receipts\/([A-Za-z0-9][A-Za-z0-9._-]*\.(?:html|md))$/.exec(path)
    if (receiptMatch && method === 'GET') {
      const name = receiptMatch[1]
      if (name.includes('..')) return sendHtml(res, 400, views.pageError({ status: 400, message: '非法文件名' }))
      const file = join(receiptsDir, name)
      if (!existsSync(file)) {
        return sendHtml(res, 404, views.pageError({ status: 404, message: '回执文件不存在（可能尚未生成）' }))
      }
      const content = readFileSync(file, 'utf8')
      res.writeHead(200, {
        'content-type': name.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8',
        'content-security-policy': CSP,
        'x-content-type-options': 'nosniff',
      })
      audit('receipt_viewed', {
        actorId: session.approver ? session.approver.id : 'admin',
        payload: { file: name },
      })
      return res.end(content)
    }

    // ── 回滚与版本管理 ──────────────────────────────────────
    if (path === '/ui/rollback' && method === 'GET') {
      const rows = store.listExecutedApprovals(100).map((row) => {
        const versions = store.listVersions(row.id)
        return { ...row, receipts: versions.receipts.length, backups: versions.backups.length }
      })
      return sendHtml(res, 200, views.pageRollbackList({ rows, user: session.view, csrf }))
    }

    const rollbackMatch = /^\/ui\/rollback\/([A-Za-z0-9-]+)(?:\/(ack|package))?$/.exec(path)
    if (rollbackMatch) {
      const id = rollbackMatch[1]
      const action = rollbackMatch[2] || ''
      const row = store.getApproval(id)
      if (!row) return sendHtml(res, 404, views.pageError({ status: 404, message: '审批单不存在' }))
      const pkg = buildRollbackPackage({ cfg, store, registry, request: row })

      if (method === 'GET' && action === 'package') {
        if (url.searchParams.get('confirm') !== 'yes') {
          return redirect(res, `/ui/rollback/${id}?msg=${encodeURIComponent('下载回滚包需要二次确认')}&tone=warn`, 302)
        }
        audit('rollback_package_downloaded', {
          requestId: id,
          actorId: session.approver ? session.approver.id : 'admin',
        })
        const body = JSON.stringify(pkg, null, 2)
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': `attachment; filename="rollback-${id}.json"`,
          'content-security-policy': CSP,
          'x-content-type-options': 'nosniff',
        })
        return res.end(body)
      }

      if (method === 'GET' && !action) {
        return sendHtml(res, 200, views.pageRollbackDetail({ pkg, user: session.view, csrf, flash: flashFrom(url) }))
      }

      if (method === 'POST' && action === 'ack') {
        const form = await readForm(req, cfg.maxBodyBytes)
        if (!csrfOk(req, form)) return sendHtml(res, 403, views.pageError({ status: 403, message: 'CSRF 校验失败' }))
        audit('rollback_ack', {
          requestId: id,
          actorId: session.approver ? session.approver.id : 'admin',
          payload: { note: String(form.note || ''), backup_path: String(form.backup_path || '') },
        })
        return redirect(res, `/ui/rollback/${id}?msg=${encodeURIComponent('已记录回滚留痕（系统不自动回滚）')}&tone=ok`)
      }
    }

    // ── 策略与 Agent 管理（仅管理员）────────────────────────
    const adminPaths = ['/ui/policies', '/ui/policies/mode', '/ui/policies/lists', '/ui/agents', '/ui/agents/', '/ui/tools/']
    if (adminPaths.some((prefix) => path === prefix || path.startsWith(prefix))) {
      if (!session.admin) {
        return redirect(res, '/ui/admin/login', 302)
      }

      if (path === '/ui/policies' && method === 'GET') {
        return policiesPage(res, { user, flash: flashFrom(url) })
      }

      if (path === '/ui/policies/mode' && method === 'GET') {
        const state = effectiveState()
        const target = url.searchParams.get('to') || ''
        if (cfg.policyMode) {
          return sendHtml(res, 400, views.pageError({ status: 400, message: '策略模式由环境变量 AGENT_GATE_POLICY_MODE 固定，控制台不可切换' }))
        }
        if (target === 'enforce' && state.mode !== 'enforce') {
          const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
          const stats = store.dryRunStats(since)
          return sendHtml(res, 200, views.pageModeConfirm({ state, stats, target, user: session.view, csrf }))
        }
        return redirect(res, '/ui/policies', 302)
      }

      if (path === '/ui/policies/mode' && method === 'POST') {
        const form = await readForm(req, cfg.maxBodyBytes)
        if (!csrfOk(req, form)) return sendHtml(res, 403, views.pageError({ status: 403, message: 'CSRF 校验失败' }))
        if (cfg.policyMode) {
          return sendHtml(res, 400, views.pageError({ status: 400, message: '策略模式由环境变量 AGENT_GATE_POLICY_MODE 固定，控制台不可切换' }))
        }
        const mode = String(form.mode || '')
        if (mode !== 'dry-run' && mode !== 'enforce') {
          return sendHtml(res, 400, views.pageError({ status: 400, message: 'mode 非法' }))
        }
        const before = readGuardrailState(cfg).mode
        if (mode === 'enforce' && form.confirm !== '1') {
          return sendHtml(res, 400, views.pageError({ status: 400, message: '切到 enforce 需要二次确认（confirm=1）' }))
        }
        writeMode(cfg, mode)
        audit('policy_mode_changed', { actorId: 'admin', payload: { from: before, to: mode } })
        return redirect(res, `/ui/policies?msg=${encodeURIComponent(`策略模式已切换：${before} → ${mode}`)}&tone=ok`)
      }

      if (path === '/ui/policies/lists' && method === 'POST') {
        const form = await readForm(req, cfg.maxBodyBytes)
        if (!csrfOk(req, form)) return sendHtml(res, 403, views.pageError({ status: 403, message: 'CSRF 校验失败' }))
        const kind = String(form.kind || '')
        if (kind === 'hosts') {
          const hosts = writeAllowHosts(cfg, form.allow_hosts)
          audit('policy_lists_updated', { actorId: 'admin', payload: { kind: 'allow-hosts', count: hosts.length } })
        } else if (kind === 'paths') {
          const out = writeProtectedPaths(cfg, { protect: form.protect, allow: form.allow })
          audit('policy_lists_updated', {
            actorId: 'admin',
            payload: { kind: 'protected-paths', protect: out.protect.length, allow: out.allow.length },
          })
        } else {
          return sendHtml(res, 400, views.pageError({ status: 400, message: '未知的白名单类型' }))
        }
        return redirect(res, `/ui/policies?msg=${encodeURIComponent('名单已保存，规则即时生效')}&tone=ok`)
      }

      if (path === '/ui/agents' && method === 'POST') {
        const form = await readForm(req, cfg.maxBodyBytes)
        if (!csrfOk(req, form)) return sendHtml(res, 403, views.pageError({ status: 403, message: 'CSRF 校验失败' }))
        const id = String(form.id || '').trim()
        const ownerId = String(form.owner_id || '').trim()
        if (!id || !ownerId) {
          return sendHtml(res, 400, views.pageError({ status: 400, message: 'Agent ID 与 owner_id 必填' }))
        }
        const token = String(form.token || '').trim() || randomToken(24)
        store.upsertAgent({
          id,
          name: String(form.name || id).trim() || id,
          ownerId,
          token,
          env: 'prod',
          status: 'active',
        })
        audit('agent_upserted', { actorId: 'admin', payload: { agent_id: id, owner_id: ownerId } })
        return policiesPage(res, {
          user,
          flash: { tone: 'ok', text: `已保存 Agent ${id}；令牌（只显示一次，请立即保存）：${token}` },
        })
      }

      const agentToggle = /^\/ui\/agents\/([^/]+)\/toggle$/.exec(path)
      if (agentToggle && method === 'POST') {
        const form = await readForm(req, cfg.maxBodyBytes)
        if (!csrfOk(req, form)) return sendHtml(res, 403, views.pageError({ status: 403, message: 'CSRF 校验失败' }))
        const agentId = decodeURIComponent(agentToggle[1])
        const target = store.getAgent(agentId)
        if (!target) return sendHtml(res, 404, views.pageError({ status: 404, message: 'Agent 不存在' }))
        const next = target.status === 'active' ? 'disabled' : 'active'
        store.setAgentStatus(agentId, next)
        audit('agent_status_changed', { actorId: 'admin', payload: { agent_id: agentId, status: next } })
        return redirect(res, `/ui/policies?msg=${encodeURIComponent(`Agent ${agentId} 已${next === 'active' ? '启用' : '停用'}`)}&tone=ok`)
      }

      const toolPolicy = /^\/ui\/tools\/([^/]+)$/.exec(path)
      if (toolPolicy && method === 'POST') {
        const form = await readForm(req, cfg.maxBodyBytes)
        if (!csrfOk(req, form)) return sendHtml(res, 403, views.pageError({ status: 403, message: 'CSRF 校验失败' }))
        const toolName = decodeURIComponent(toolPolicy[1])
        const mode = String(form.execution_mode || '')
        const ttl = Number(form.ttl_sec)
        if (!['auto', 'manual', 'dual'].includes(mode)) {
          return sendHtml(res, 400, views.pageError({ status: 400, message: '执行方式只能是 auto / manual / dual' }))
        }
        if (!Number.isFinite(ttl) || ttl < 30) {
          return sendHtml(res, 400, views.pageError({ status: 400, message: 'TTL 必须 ≥ 30 秒' }))
        }
        store.upsertToolPolicy({ tool: toolName, executionMode: mode, ttlSec: Math.round(ttl), enabled: true })
        audit('tool_policy_updated', { actorId: 'admin', payload: { tool: toolName, execution_mode: mode, ttl_sec: Math.round(ttl) } })
        return redirect(res, `/ui/policies?msg=${encodeURIComponent(`工具 ${toolName} 的执行方式/TTL 已更新`)}&tone=ok`)
      }
    }

    return sendHtml(res, 404, views.pageError({ status: 404, message: `未知页面：${path}` }))
  }

  return async function handleUi(req, res, url) {
    try {
      return await handle(req, res, url)
    } catch (err) {
      const status = err && err.statusCode ? err.statusCode : 500
      return sendHtml(res, status, views.pageError({ status, message: String((err && err.message) || err) }))
    }
  }
}

export { esc }
