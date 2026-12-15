/**
 * HTTP 层。
 *
 * 数据面（Agent Token）：POST /mcp
 * 审批面（审批人会话）：POST /auth/login、/approvals/:id/{approve,reject,confirm,execute,reapply}、
 *                      GET /approvals、GET /approvals/:id、GET /rollback/:id、POST /rollback/:id/ack
 * 管理面（AGENT_GATE_ADMIN_TOKEN）：GET /approvals、GET /audit（支持 action/agent_id/rule_id/term/since/until 过滤）
 * 公共：GET /healthz
 * 治理控制台（HTML，M3）：/ui/login、/ui/approvals、/ui/audit、/ui/rollback、/ui/policies
 *
 * 纪律：
 *   · 四眼原则：审批人/确认人/执行人都不得是 Agent 的责任人（owner_id）；
 *   · 过期审批单惰性作废（读/批/执行时检查），并返回 expires_in_sec / expiring_soon 供前端弹窗；
 *   · 一次性执行令牌只在「人类会话」的响应里返回一次，Agent 通道永远拿不到；
 *   · 管理面未配置令牌 → 403；请求体超限 → 413。
 */
import { createServer } from 'node:http'

import { holdForApproval } from './approval.mjs'
import { controlledExecute } from './execute.mjs'
import { createMcpHandler } from './mcp.mjs'
import { notify } from './notify.mjs'
import { buildRollbackPackage } from './rollback.mjs'
import { createUiHandler } from './ui.mjs'

const EXPIRING_SOON_SEC = 180

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload, null, 2)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function bearer(req) {
  const header = req.headers.authorization || ''
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match ? match[1].trim() : ''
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

async function readJson(req, maxBytes) {
  const raw = await readBody(req, maxBytes)
  if (!raw.trim()) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw Object.assign(new Error('请求体不是合法 JSON'), { statusCode: 400 })
  }
}

export function createGateServer(ctx) {
  const { cfg, store, registry, policy } = ctx
  const handle = createMcpHandler(ctx)

  function auditBestEffort(action, extra = {}) {
    try {
      store.appendAudit({
        ts: new Date().toISOString(),
        agentId: extra.agentId || 'anonymous',
        actorId: extra.actorId || '',
        action,
        tool: extra.tool || '',
        ruleId: extra.ruleId || '',
        requestId: extra.requestId || '',
        payload: extra.payload || {},
      })
    } catch {
      /* 尽力而为；调用路径的审计由 mcp/execute 层 fail-closed 保证 */
    }
  }

  function audit(action, extra = {}) {
    store.appendAudit({
      ts: new Date().toISOString(),
      agentId: extra.agentId || 'gateway',
      actorId: extra.actorId || '',
      action,
      tool: extra.tool || '',
      ruleId: extra.ruleId || '',
      requestId: extra.requestId || '',
      payload: extra.payload || {},
    })
  }

  function sessionApprover(req) {
    const row = store.sessionByToken(bearer(req))
    if (!row) return null
    const approver = store.approverById(row.approver_id)
    return approver && approver.status === 'active' ? approver : null
  }

  function isAdmin(req) {
    return Boolean(cfg.adminToken) && bearer(req) === cfg.adminToken
  }

  /** 惰性过期 + 弹窗提示所需的时间字段。 */
  function decorate(row) {
    const now = Date.now()
    const expiresAt = new Date(row.expires_at).getTime()
    const expiresInSec = Math.max(0, Math.round((expiresAt - now) / 1000))
    let status = row.status
    if (status === 'pending' && expiresAt < now) {
      store.updateApproval(row.id, { status: 'expired' })
      audit('approval_expired', { requestId: row.id, agentId: row.agent_id, payload: { lazy: true } })
      status = 'expired'
    }
    return {
      ...row,
      status,
      expires_in_sec: expiresInSec,
      expiring_soon: status === 'pending' && expiresInSec <= EXPIRING_SOON_SEC,
      expired: status === 'expired',
      reapply_hint: status === 'expired' ? `POST /approvals/${row.id}/reapply 重新申请（不自动延期）` : '',
    }
  }

  async function approve(id, approver) {
    const row = store.getApproval(id)
    if (!row) return { status: 404, body: { error: '审批单不存在' } }
    const current = decorate(row)
    if (current.status !== 'pending') {
      return { status: 409, body: { error: `审批单状态为 ${current.status}，不可批准`, approval: current } }
    }
    const agent = store.getAgent(row.agent_id)
    if (agent && approver.id === agent.owner_id) {
      audit('approve_rejected', { requestId: id, actorId: approver.id, agentId: row.agent_id, payload: { reason: 'four_eyes' } })
      return { status: 403, body: { error: '四眼原则：审批人不能是 Agent 的责任人（owner_id）' } }
    }

    store.updateApproval(id, { status: 'approved', approver_id: approver.id, decided_at: new Date().toISOString() })
    audit('approval_approved', { requestId: id, actorId: approver.id, agentId: row.agent_id, payload: { mode: row.execution_mode } })
    await notify(cfg, store, 'approval_approved', { request_id: id, agent_id: row.agent_id, actor_id: approver.id, mode: row.execution_mode })

    if (row.execution_mode === 'auto') {
      const token = store.createExecToken({ requestId: id, commandSha256: row.command_sha256, ttlSec: row.ttl_sec })
      const result = await controlledExecute({
        cfg, store, registry, request: store.getApproval(id), actorId: approver.id, execToken: token.token, audit,
      })
      await notify(cfg, store, result.ok ? 'execution_succeeded' : 'execution_failed', {
        request_id: id, agent_id: row.agent_id, actor_id: approver.id, exit_code: result.exitCode, receipt_path: result.receiptPath,
      })
      return { status: result.ok ? 200 : 409, body: { ok: result.ok, mode: 'auto', execution: result, approval: decorate(store.getApproval(id)) } }
    }

    if (row.execution_mode === 'manual') {
      const token = store.createExecToken({ requestId: id, commandSha256: row.command_sha256, ttlSec: row.ttl_sec })
      return {
        status: 200,
        body: {
          ok: true,
          mode: 'manual',
          exec_token: token.token,
          expires_at: token.expiresAt,
          next_step: `执行人请调用 POST /approvals/${id}/execute 并携带 exec_token`,
          approval: decorate(store.getApproval(id)),
        },
      }
    }

    return {
      status: 200,
      body: {
        ok: true,
        mode: 'dual',
        next_step: `需第二位责任人确认：POST /approvals/${id}/confirm（确认后返回 exec_token）`,
        approval: decorate(store.getApproval(id)),
      },
    }
  }

  async function confirm(id, approver) {
    const row = store.getApproval(id)
    if (!row) return { status: 404, body: { error: '审批单不存在' } }
    const current = decorate(row)
    if (current.status !== 'approved') return { status: 409, body: { error: `审批单状态为 ${current.status}，不可确认`, approval: current } }
    if (row.execution_mode !== 'dual') return { status: 409, body: { error: '该审批单不是 dual 模式' } }
    if (row.confirmed_by) return { status: 409, body: { error: '已确认过' } }
    const agent = store.getAgent(row.agent_id)
    if (agent && approver.id === agent.owner_id) {
      audit('confirm_rejected', { requestId: id, actorId: approver.id, payload: { reason: 'four_eyes' } })
      return { status: 403, body: { error: '四眼原则：确认人不能是 Agent 的责任人' } }
    }
    if (approver.id === row.approver_id) {
      audit('confirm_rejected', { requestId: id, actorId: approver.id, payload: { reason: 'same_approver' } })
      return { status: 403, body: { error: 'dual 模式要求确认人与审批人不是同一人' } }
    }
    store.updateApproval(id, { confirmed_by: approver.id })
    const token = store.createExecToken({ requestId: id, commandSha256: row.command_sha256, ttlSec: row.ttl_sec })
    audit('approval_confirmed', { requestId: id, actorId: approver.id, agentId: row.agent_id })
    return {
      status: 200,
      body: {
        ok: true,
        mode: 'dual',
        exec_token: token.token,
        expires_at: token.expiresAt,
        next_step: `请调用 POST /approvals/${id}/execute 并携带 exec_token`,
        approval: decorate(store.getApproval(id)),
      },
    }
  }

  async function execute(id, approver, execToken) {
    const row = store.getApproval(id)
    if (!row) return { status: 404, body: { error: '审批单不存在' } }
    const current = decorate(row)
    if (current.status !== 'approved') {
      // 统一返回形状：所有执行拒绝都带 execution，客户端不必区分分支
      return {
        status: 409,
        body: {
          ok: false,
          error: `审批单状态为 ${current.status}，不可执行`,
          execution: { ok: false, reason: `审批单状态为 ${current.status}，不可执行`, ruleId: 'GATE-NOT-APPROVED' },
          approval: current,
        },
      }
    }
    const agent = store.getAgent(row.agent_id)
    if (agent && approver.id === agent.owner_id) {
      audit('execute_rejected', { requestId: id, actorId: approver.id, payload: { reason: 'four_eyes' } })
      return { status: 403, body: { error: '四眼原则：执行人不能是 Agent 的责任人' } }
    }
    const result = await controlledExecute({
      cfg, store, registry, request: row, actorId: approver.id, execToken, audit,
    })
    await notify(cfg, store, result.ok ? 'execution_succeeded' : 'execution_failed', {
      request_id: id, agent_id: row.agent_id, actor_id: approver.id, exit_code: result.exitCode, receipt_path: result.receiptPath,
    })
    return { status: result.ok ? 200 : 409, body: { ok: result.ok, execution: result, approval: decorate(store.getApproval(id)) } }
  }

  async function reject(id, approver) {
    const row = store.getApproval(id)
    if (!row) return { status: 404, body: { error: '审批单不存在' } }
    const current = decorate(row)
    if (current.status !== 'pending') {
      return { status: 409, body: { error: `审批单状态为 ${current.status}，不可拒绝`, approval: current } }
    }
    store.updateApproval(id, { status: 'rejected', approver_id: approver.id, decided_at: new Date().toISOString() })
    audit('approval_rejected', { requestId: id, actorId: approver.id, agentId: row.agent_id })
    await notify(cfg, store, 'approval_rejected', { request_id: id, agent_id: row.agent_id, actor_id: approver.id })
    return { status: 200, body: { ok: true, approval: decorate(store.getApproval(id)) } }
  }

  async function reapply(id, actor) {
    const row = store.getApproval(id)
    if (!row) return { status: 404, body: { error: '审批单不存在' } }
    const agent = store.getAgent(row.agent_id)
    if (!agent) return { status: 404, body: { error: '找不到原 Agent' } }
    let args = {}
    try {
      args = JSON.parse(row.arguments_json || '{}')
    } catch {
      args = {}
    }
    const verdict = policy.evaluate({ name: row.tool, arguments: args })
    if (verdict.action === 'deny') {
      return { status: 409, body: { error: '重新申请时策略判定为 deny', verdict } }
    }
    const held = await holdForApproval({ cfg, store, registry, agent, tool: row.tool, args, verdict })
    if (!held.ok) return { status: 409, body: { error: held.why, rule: held.ruleId } }
    audit('approval_reapplied', { requestId: held.id, actorId: actor, agentId: agent.id, payload: { from: id } })
    await notify(cfg, store, 'approval_pending', { request_id: held.id, agent_id: agent.id, actor_id: actor, from: id })
    return { status: 201, body: { ok: true, request_id: held.id, plan_path: held.planPath, expires_at: held.expiresAt, from: id } }
  }

  const handleUi = createUiHandler(ctx, { audit, decorate, approve, confirm, execute, reject, reapply })

  return createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
    const path = url.pathname

    try {
      // 治理控制台（M3）：/ 与 /ui/* 走服务端渲染 HTML；JSON API 路径保持不变
      if (path === '/' || path.startsWith('/ui/')) {
        return await handleUi(req, res, url)
      }

      if (req.method === 'GET' && path === '/healthz') {
        return sendJson(res, 200, {
          ok: true,
          version: ctx.version || '',
          policy_ready: policy.ready,
          policy_error: policy.error || '',
          rules_version: policy.rulesVersion,
          kit_version: policy.kitVersion,
          tools: registry.names(),
        })
      }

      if (req.method === 'POST' && path === '/auth/login') {
        const body = await readJson(req, cfg.maxBodyBytes)
        const approver = store.verifyApprover(String(body.username || ''), String(body.password || ''))
        if (!approver) {
          auditBestEffort('login_failed', { payload: { username: String(body.username || '') } })
          return sendJson(res, 401, { error: '账号或口令错误' })
        }
        const session = store.createSession(approver.id, cfg.sessionTtlSec)
        audit('login', { actorId: approver.id, payload: { username: approver.username } })
        return sendJson(res, 200, {
          token: session.token,
          expires_at: session.expiresAt,
          approver: { id: approver.id, username: approver.username, display_name: approver.display_name },
        })
      }

      if (req.method === 'POST' && path === '/auth/logout') {
        const row = store.sessionByToken(bearer(req))
        if (row) store.db.prepare('DELETE FROM sessions WHERE token_sha256 = ?').run(row.token_sha256)
        return sendJson(res, 200, { ok: true })
      }

      if (req.method === 'GET' && path === '/approvals') {
        const approver = sessionApprover(req)
        if (!approver && !isAdmin(req)) {
          if (!cfg.adminToken) return sendJson(res, 403, { error: '未配置 AGENT_GATE_ADMIN_TOKEN，管理面已禁用' })
          return sendJson(res, 401, { error: '需要审批人会话或管理令牌' })
        }
        const status = url.searchParams.get('status') || ''
        const limit = Number(url.searchParams.get('limit') || '50')
        return sendJson(res, 200, { approvals: store.listApprovals(status, limit).map(decorate) })
      }

      const approvalMatch = /^\/approvals\/([A-Za-z0-9-]+)(?:\/(approve|reject|confirm|execute|reapply))?$/.exec(path)
      if (approvalMatch) {
        const id = approvalMatch[1]
        const action = approvalMatch[2] || ''
        const approver = sessionApprover(req)
        const admin = isAdmin(req)

        if (req.method === 'GET' && !action) {
          if (!approver && !admin) return sendJson(res, 401, { error: '需要审批人会话或管理令牌' })
          const row = store.getApproval(id)
          if (!row) return sendJson(res, 404, { error: '审批单不存在' })
          return sendJson(res, 200, { approval: decorate(row) })
        }

        if (req.method === 'POST' && action) {
          if (action === 'reapply') {
            if (!approver && !admin) return sendJson(res, 401, { error: '需要审批人会话或管理令牌' })
            const out = await reapply(id, approver ? approver.id : 'admin')
            return sendJson(res, out.status, out.body)
          }
          if (!approver) return sendJson(res, 401, { error: '需要审批人会话（POST /auth/login）' })
          if (action === 'approve') {
            const out = await approve(id, approver)
            return sendJson(res, out.status, out.body)
          }
          if (action === 'reject') {
            const out = await reject(id, approver)
            return sendJson(res, out.status, out.body)
          }
          if (action === 'confirm') {
            const out = await confirm(id, approver)
            return sendJson(res, out.status, out.body)
          }
          if (action === 'execute') {
            const body = await readJson(req, cfg.maxBodyBytes)
            const out = await execute(id, approver, String(body.exec_token || ''))
            return sendJson(res, out.status, out.body)
          }
        }
      }

      const rollbackMatch = /^\/rollback\/([A-Za-z0-9-]+)(?:\/(ack))?$/.exec(path)
      if (rollbackMatch) {
        const id = rollbackMatch[1]
        const approver = sessionApprover(req)
        const admin = isAdmin(req)
        const row = store.getApproval(id)
        if (!row) return sendJson(res, 404, { error: '审批单不存在' })
        if (req.method === 'GET' && !rollbackMatch[2]) {
          if (!approver && !admin) return sendJson(res, 401, { error: '需要审批人会话或管理令牌' })
          audit('rollback_package_fetched', { requestId: id, actorId: approver ? approver.id : 'admin' })
          return sendJson(res, 200, buildRollbackPackage({ cfg, store, registry, request: row }))
        }
        if (req.method === 'POST' && rollbackMatch[2] === 'ack') {
          if (!approver && !admin) return sendJson(res, 401, { error: '需要审批人会话或管理令牌' })
          const body = await readJson(req, cfg.maxBodyBytes)
          audit('rollback_ack', {
            requestId: id,
            actorId: approver ? approver.id : 'admin',
            payload: { note: String(body.note || ''), backup_path: String(body.backup_path || '') },
          })
          return sendJson(res, 200, { ok: true, note: '已留痕；系统不自动回滚，回滚由人工执行' })
        }
      }

      if (req.method === 'GET' && path === '/audit') {
        if (!cfg.adminToken) return sendJson(res, 403, { error: '未配置 AGENT_GATE_ADMIN_TOKEN，管理面已禁用' })
        if (!isAdmin(req)) {
          auditBestEffort('admin_auth_fail', { payload: { path } })
          return sendJson(res, 401, { error: '管理令牌无效' })
        }
        const limit = Number(url.searchParams.get('limit') || '50')
        // 支持与管理面一致的检索过滤（action / agent_id / rule_id / term / since / until）
        const filters = {
          action: url.searchParams.get('action') || '',
          agentId: url.searchParams.get('agent_id') || '',
          ruleId: url.searchParams.get('rule_id') || '',
          term: url.searchParams.get('term') || '',
          since: url.searchParams.get('since') || '',
          until: url.searchParams.get('until') || '',
        }
        const filtered = Object.values(filters).some(Boolean)
        const events = filtered ? store.searchAudit({ ...filters, limit }) : store.listAudit(limit)
        return sendJson(res, 200, { events, chain: store.verifyChain() })
      }

      if (path === '/mcp' && req.method === 'POST') {
        const token = bearer(req)
        const agent = store.agentByToken(token)
        if (!agent) {
          auditBestEffort('auth_fail', { payload: { path, has_token: Boolean(token) } })
          return sendJson(res, 401, { error: '未授权：需要有效的 Agent Token（Authorization: Bearer ...）' })
        }
        const raw = await readBody(req, cfg.maxBodyBytes)
        let message
        try {
          message = JSON.parse(raw || '{}')
        } catch (err) {
          return sendJson(res, 200, { jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${String(err.message || err)}` } })
        }
        const response = await handle(message, agent)
        if (response === null) {
          res.writeHead(202)
          return res.end()
        }
        return sendJson(res, 200, response)
      }

      return sendJson(res, 404, {
        error: 'not found',
        paths: ['/mcp', '/healthz', '/auth/login', '/approvals', '/approvals/:id', '/rollback/:id', '/audit', '/ui/'],
      })
    } catch (err) {
      const status = err && err.statusCode ? err.statusCode : 500
      return sendJson(res, status, { error: String((err && err.message) || err) })
    }
  })
}
