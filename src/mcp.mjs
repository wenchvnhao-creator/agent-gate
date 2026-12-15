/**
 * MCP 协议层（JSON-RPC 2.0）：工具列表 + 工具调用路由。
 *
 * 三条路由（策略来自 guardrail-kit，本层不写业务规则）：
 *   allow → 转发下游工具 + 写审计；
 *   deny  → 拦截 + 可行动理由 + 写审计；
 *   ask   → receipt plan 生成影响预览 → 落 pending 审批单 → 返回 REQ-xxx。
 *
 * 网关原生工具（只读）：
 *   receipt_plan / gate_search_audit / gate_approval_status / gate_audit_verify
 */
import { dirname, join } from 'node:path'

import { holdForApproval } from './approval.mjs'
import { maybeAutoApprove } from './auto_approve.mjs'
import { notify } from './notify.mjs'
import { execute } from './executor.mjs'
import { receiptPlan } from './receipt.mjs'

export const PROTOCOL_VERSION = '2024-11-05'
export const SERVER_NAME = 'agent-gate'

const NATIVE_TOOLS = [
  {
    name: 'receipt_plan',
    description:
      'Generate a change plan with read-only precheck and optional preview (Markdown). Does not modify data or the fact source.',
    inputSchema: {
      type: 'object',
      properties: {
        intent: { type: 'string' },
        precheck: { type: 'string', description: 'Read-only precheck command (receipt will shlex-split it).' },
        expect_hits: { type: 'integer' },
        preview: { type: 'string' },
        rollback: { type: 'string' },
        scope: { type: 'string' },
        out: { type: 'string', description: 'Markdown output path.' },
        ticket_id: { type: 'string' },
      },
      required: ['intent', 'precheck', 'rollback', 'scope', 'out'],
      additionalProperties: false,
    },
  },
  {
    name: 'gate_search_audit',
    description: 'Search the central append-only audit log (agent, action, rule, keyword, time window).',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string' },
        action: { type: 'string' },
        rule_id: { type: 'string' },
        term: { type: 'string' },
        since: { type: 'string' },
        until: { type: 'string' },
        limit: { type: 'integer' },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'gate_approval_status',
    description: 'Check the status of one of your own approval requests.',
    inputSchema: {
      type: 'object',
      properties: { request_id: { type: 'string' } },
      required: ['request_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'gate_audit_verify',
    description: 'Verify the hash chain of the central audit log; returns events count, tail digest and problems.',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
]

function toolResult(payload, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    isError,
  }
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message } }
}

function validateArgs(schema, args) {
  const allowed = new Set(Object.keys(schema.properties || {}))
  const extra = Object.keys(args).filter((key) => !allowed.has(key))
  if (extra.length) return `不允许的参数：${extra.join(', ')}`
  const missing = (schema.required || []).filter((key) => args[key] === undefined || args[key] === null || args[key] === '')
  if (missing.length) return `缺少必填参数：${missing.join(', ')}`
  return ''
}

export function listTools(registry) {
  const native = NATIVE_TOOLS.map((tool) => ({ ...tool }))
  const downstream = registry.names().map((name) => ({
    name,
    description: registry.description(name),
    inputSchema: registry.inputSchema(name),
  }))
  return [...native, ...downstream]
}

export function createMcpHandler(ctx) {
  const { cfg, store, registry, policy } = ctx

  function audit(agent, action, extra = {}) {
    try {
      store.appendAudit({
        ts: new Date().toISOString(),
        agentId: extra.agentId || (agent ? agent.id : 'anonymous'),
        actorId: extra.actorId !== undefined ? extra.actorId : (agent && agent.owner_id) || '',
        action,
        tool: extra.tool || '',
        ruleId: extra.ruleId || '',
        requestId: extra.requestId || '',
        payload: extra.payload || {},
      })
    } catch (err) {
      const fault = new Error(`审计写入失败，按 fail-closed 拒绝本次调用：${String((err && err.message) || err)}`)
      fault.code = 'EGATEAUDIT'
      throw fault
    }
  }

  async function callNative(name, args, agent) {
    if (name === 'receipt_plan') {
      const result = await receiptPlan(cfg, {
        intent: String(args.intent),
        precheckArgv: String(args.precheck),
        expectHits: args.expect_hits,
        previewArgv: args.preview ? String(args.preview) : null,
        rollback: String(args.rollback),
        scope: String(args.scope),
        out: String(args.out),
        ticketId: args.ticket_id ? String(args.ticket_id) : '',
        by: agent.name || agent.id,
        logDir: join(dirname(cfg.db), 'logs'),
        cwd: cfg.workDir || cfg.receiptCwd,
      })
      audit(agent, 'plan', { tool: name, payload: { ok: result.ok, exit_code: result.exitCode, path: args.out } })
      if (!result.payload) {
        return toolResult({ ok: false, error: result.error || `receipt 退出码 ${result.exitCode}` }, true)
      }
      return toolResult({ ok: true, exit_code: result.exitCode, plan: result.payload })
    }

    if (name === 'gate_search_audit') {
      const rows = store.searchAudit({
        agentId: args.agent_id || '',
        action: args.action || '',
        ruleId: args.rule_id || '',
        term: args.term || '',
        since: args.since || '',
        until: args.until || '',
        limit: args.limit || 50,
      })
      audit(agent, 'audit_search', { tool: name, payload: { hits: rows.length } })
      return toolResult({ count: rows.length, events: rows })
    }

    if (name === 'gate_approval_status') {
      const row = store.getApproval(String(args.request_id))
      if (!row || row.agent_id !== agent.id) {
        audit(agent, 'approval_status', { tool: name, requestId: String(args.request_id), payload: { found: false } })
        return toolResult({ ok: false, error: '找不到属于你的审批单' }, true)
      }
      const expired = row.status === 'pending' && new Date(row.expires_at).getTime() < Date.now()
      audit(agent, 'approval_status', { tool: name, requestId: row.id, payload: { status: row.status } })
      return toolResult({
        ok: true,
        request_id: row.id,
        status: expired ? 'expired' : row.status,
        tool: row.tool,
        command_sha256: row.command_sha256,
        plan_path: row.plan_path,
        created_at: row.created_at,
        expires_at: row.expires_at,
        approver_id: row.approver_id,
      })
    }

    if (name === 'gate_audit_verify') {
      const result = store.verifyChain()
      audit(agent, 'audit_verify', { tool: name, payload: { events: result.events, problems: result.problems.length } })
      return toolResult({ healthy: result.problems.length === 0, events: result.events, tail_digest: result.tail, problems: result.problems })
    }

    return null
  }

  async function callDownstream(name, args, agent) {
    const argv = registry.argvFor(name, args)
    if (!argv) {
      audit(agent, 'unknown_tool', { tool: name, ruleId: 'GATE-UNKNOWN-TOOL' })
      return toolResult(
        {
          ok: false,
          action: 'deny',
          rule: 'GATE-UNKNOWN-TOOL',
          executed: false,
          why: `工具 ${name} 未在网关注册表中登记；网关只转发管理员显式登记的工具（fail-closed）。`,
          next_step: '请让管理员在 config/tools.json 中登记该工具，或改用已登记的工具。',
        },
        true,
      )
    }

    const schema = registry.inputSchema(name) || {}
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties || {}))
      const extra = Object.keys(args).filter((key) => !allowed.has(key))
      const missing = (schema.required || []).filter(
        (key) => args[key] === undefined || args[key] === null || args[key] === '',
      )
      if (extra.length || missing.length) {
        const why =
          (extra.length ? `不允许的参数：${extra.join(', ')}；` : '') +
          (missing.length ? `缺少必填参数：${missing.join(', ')}；` : '') +
          '按拒绝处理（fail-closed）。'
        audit(agent, 'bad_args', { tool: name, ruleId: 'GATE-BAD-ARGS', payload: { extra, missing } })
        return toolResult(
          {
            ok: false,
            action: 'deny',
            rule: 'GATE-BAD-ARGS',
            why,
            executed: false,
            next_step: '请按工具 inputSchema 传参；不要夹带未声明的参数。',
          },
          true,
        )
      }
    }

    const verdict = policy.evaluate({ name, arguments: args })
    const base = {
      action: verdict.action,
      rule: verdict.ruleId,
      title: verdict.title,
      why: verdict.why,
      evidence: verdict.evidence,
      matches: verdict.matches,
      mode: verdict.mode,
      phase: verdict.phase,
      enforced: verdict.enforced,
    }

    // dry-run：只记审计，仍然放行（用于校准误伤）
    if (!verdict.enforced) {
      const result = await execute(argv, { cwd: cfg.workDir || cfg.receiptCwd, timeoutMs: cfg.execTimeoutMs })
      audit(agent, 'dry_run_forward', {
        tool: name,
        ruleId: verdict.ruleId,
        payload: { verdict: verdict.action, exit_code: result.exitCode, summary: verdict.summary },
      })
      return toolResult({ ...base, ok: result.ok, executed: true, exit_code: result.exitCode, stdout: result.stdout, stderr: result.stderr })
    }

    if (verdict.action === 'deny') {
      audit(agent, 'deny', { tool: name, ruleId: verdict.ruleId, payload: { summary: verdict.summary } })
      return toolResult(
        {
          ...base,
          ok: false,
          executed: false,
          next_step:
            'Agent prepares, human executes: 请改用 receipt_plan / gate_search_audit 准备证据，' +
            '由人工在终端执行 receipt run --execute。',
        },
        true,
      )
    }

    if (verdict.action === 'ask') {
      const held = await holdForApproval({ cfg, store, registry, agent, tool: name, args, verdict })
      if (!held.ok) {
        audit(agent, 'ask_failed', { tool: name, ruleId: held.ruleId, payload: { why: held.why } })
        return toolResult({ ...base, ok: false, executed: false, rule: held.ruleId, why: held.why }, true)
      }
      audit(agent, 'ask', {
        tool: name,
        ruleId: verdict.ruleId,
        requestId: held.id,
        payload: {
          command_sha256: held.commandSha256,
          plan_path: held.planPath,
          expires_at: held.expiresAt,
          execution_mode: held.executionMode,
          summary: verdict.summary || '',
        },
      })
      await notify(cfg, store, 'approval_pending', {
        request_id: held.id,
        agent_id: agent.id,
        tool: name,
        plan_path: held.planPath,
        expires_at: held.expiresAt,
        execution_mode: held.executionMode,
      })

      // 审批方式 = ai：由 AI 审批官按 auto_approve 条件判定；不满足则 fail-closed 转人工
      const aiResult = await maybeAutoApprove({
        cfg,
        store,
        registry,
        request: store.getApproval(held.id),
        audit: (action, extra) => audit(agent, action, extra),
      })
      if (aiResult.attempted && aiResult.approved) {
        const exec = aiResult.execution
        return toolResult(
          {
            ...base,
            action: 'allow',
            auto_approved: true,
            approval_mode: 'ai',
            approver: 'ai-approver',
            ok: exec.ok,
            executed: true,
            request_id: held.id,
            execution_mode: held.executionMode,
            exit_code: exec.exitCode,
            status: exec.status,
            message: exec.message,
            receipt_path: exec.receiptPath,
            html_receipt_path: exec.htmlReceiptPath,
            backup_sha256: exec.backupSha256,
            next_step: exec.ok
              ? `AI 审批官已自动批准并完成受控执行（审批单 ${held.id}，已生成回执）。`
              : `AI 审批官已自动批准，但受控执行未闭环（审批单 ${held.id}）；系统不自动回滚，请人工排查。`,
          },
          !exec.ok,
        )
      }
      const fallback = aiResult.attempted && aiResult.fallback ? aiResult.reasons : null
      return toolResult(
        {
          ...base,
          ok: false,
          executed: false,
          request_id: held.id,
          plan_path: held.planPath,
          plan: held.plan,
          command_sha256: held.commandSha256,
          expires_at: held.expiresAt,
          execution_mode: held.executionMode,
          approval_mode: held.approvalMode || 'human',
          ...(fallback ? { ai_fallback: fallback } : {}),
          next_step: fallback
            ? `已生成审批单 ${held.id}；AI 审批官未能自动批准（${fallback.join('；')}），已转人工审批。` +
              `请人工查看 ${held.planPath} 并在控制台批准；批准前 Agent 不得执行该变更。`
            : `已生成审批单 ${held.id}（执行方式 ${held.executionMode}，${held.expiresAt} 过期）。` +
              `请人工查看 ${held.planPath} 并在控制台批准；批准前 Agent 不得执行该变更。`,
        },
        true,
      )
    }

    // allow → 转发
    const result = await execute(argv, { cwd: cfg.workDir || cfg.receiptCwd, timeoutMs: cfg.execTimeoutMs })
    audit(agent, result.ok ? 'allow' : 'forward_failed', {
      tool: name,
      payload: { exit_code: result.exitCode, timed_out: result.timedOut, summary: verdict.summary },
    })
    return toolResult(
      {
        ...base,
        ok: result.ok,
        executed: true,
        exit_code: result.exitCode,
        timed_out: result.timedOut,
        stdout: result.stdout,
        stderr: result.stderr,
      },
      !result.ok,
    )
  }

  return async function handle(message, agent) {
    try {
      return await handleInner(message, agent)
    } catch (err) {
      if (err && err.code === 'EGATEAUDIT') {
        return rpcError(message && message.id, -32603, err.message)
      }
      return rpcError(message && message.id, -32603, `Internal error: ${String((err && err.message) || err)}`)
    }
  }

  async function handleInner(message, agent) {
    if (!message || typeof message !== 'object') return rpcError(null, -32600, 'Invalid Request')
    const id = message.id
    const method = message.method
    const params = message.params || {}
    if (typeof method !== 'string') return rpcError(id, -32600, 'Invalid Request')
    const isNotification = id === undefined || id === null

    if (method === 'initialize') {
      if (isNotification) return null
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion || PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: SERVER_NAME, version: ctx.version || '0.1.0' },
        },
      }
    }
    if (method === 'notifications/initialized') return null
    if (method === 'ping') return isNotification ? null : { jsonrpc: '2.0', id, result: {} }
    if (method === 'tools/list') {
      return isNotification ? null : { jsonrpc: '2.0', id, result: { tools: listTools(registry) } }
    }
    if (method === 'tools/call') {
      if (isNotification) return null
      const name = params.name
      const args = params.arguments || {}
      if (typeof name !== 'string' || !name) return rpcError(id, -32602, '缺少工具名')
      if (typeof args !== 'object' || Array.isArray(args)) return rpcError(id, -32602, 'arguments 必须是对象')

      const native = NATIVE_TOOLS.find((tool) => tool.name === name)
      if (native) {
        const problem = validateArgs(native.inputSchema, args)
        if (problem) return rpcError(id, -32602, problem)
        const result = await callNative(name, args, agent)
        return { jsonrpc: '2.0', id, result }
      }

      const result = await callDownstream(name, args, agent)
      return { jsonrpc: '2.0', id, result }
    }
    return isNotification ? null : rpcError(id, -32601, `Method not found: ${method}`)
  }
}
