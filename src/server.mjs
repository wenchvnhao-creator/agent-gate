/**
 * HTTP 层：/mcp（Agent Token）、/healthz、/approvals 与 /audit（管理 Token）。
 *
 * 鉴权纪律：
 *   · /mcp 必须带 Bearer <agent_token>，未命中 → 401，且写一条 anonymous 审计；
 *   · 管理面必须带 AGENT_GATE_ADMIN_TOKEN；未配置该令牌 → 一律 403（不裸奔）；
 *   · 请求体超限 → 413。
 */
import { createServer } from 'node:http'

import { createMcpHandler } from './mcp.mjs'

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
      /* 鉴权失败的审计尽力而为；真正的调用路径由 mcp 层 fail-closed 保证 */
    }
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
    const path = url.pathname

    try {
      if (req.method === 'GET' && path === '/healthz') {
        return sendJson(res, 200, {
          ok: true,
          policy_ready: policy.ready,
          policy_error: policy.error || '',
          rules_version: policy.rulesVersion,
          kit_version: policy.kitVersion,
          tools: registry.names(),
        })
      }

      if (req.method === 'GET' && path === '/approvals') {
        if (!cfg.adminToken) return sendJson(res, 403, { error: '未配置 AGENT_GATE_ADMIN_TOKEN，管理面已禁用' })
        if (bearer(req) !== cfg.adminToken) {
          auditBestEffort('admin_auth_fail', { payload: { path } })
          return sendJson(res, 401, { error: '管理令牌无效' })
        }
        const status = url.searchParams.get('status') || ''
        const limit = Number(url.searchParams.get('limit') || '50')
        return sendJson(res, 200, { approvals: store.listApprovals(status, limit) })
      }

      if (req.method === 'GET' && path === '/audit') {
        if (!cfg.adminToken) return sendJson(res, 403, { error: '未配置 AGENT_GATE_ADMIN_TOKEN，管理面已禁用' })
        if (bearer(req) !== cfg.adminToken) {
          auditBestEffort('admin_auth_fail', { payload: { path } })
          return sendJson(res, 401, { error: '管理令牌无效' })
        }
        const limit = Number(url.searchParams.get('limit') || '50')
        const chain = store.verifyChain()
        return sendJson(res, 200, { events: store.listAudit(limit), chain })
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

      return sendJson(res, 404, { error: 'not found', paths: ['/mcp', '/healthz', '/approvals', '/audit'] })
    } catch (err) {
      const status = err && err.statusCode ? err.statusCode : 500
      return sendJson(res, status, { error: String((err && err.message) || err) })
    }
  })
}
