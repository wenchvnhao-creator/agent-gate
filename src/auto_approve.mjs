/**
 * AI 审批官（审批方式 = ai）：确定性的自动审批策略，可预测、可审计。
 *
 * 触发：某工具的审批方式被配置为 `ai`（tools.json 的 approval_mode 或控制台工具策略）。
 *
 * 自动批准条件（全部满足才生效，任一不满足 → **fail-closed 转人工审批**）：
 *   1. tools.json 顶层配置了 auto_approve（max_hits / scopes / rules）；
 *   2. 执行方式必须是 `auto`（批准即执行）——manual / dual 需要人来拿令牌，AI 不代持；
 *   3. 审批方案存在 observed_hits 且 ≤ max_hits；
 *   4. 影响范围在允许的 scopes 内；
 *   5. 触发规则在允许的 rules 内（如仅允许 G7 生产库 DML）。
 *
 * 纪律：
 *   · AI 审批官署名固定为 `ai-approver`；每次判定（自动批准 / 转人工）都写只追加审计；
 *   · 自动批准后按与人工批准完全相同的受控执行链路执行（令牌 + 命令指纹 + 预检锁定 + 回执）；
 *   · 不自动拒绝：条件不满足时一律转人工，不做「AI 拒绝」。
 */
import { controlledExecute } from './execute.mjs'
import { notify } from './notify.mjs'

export const AI_APPROVER_ID = 'ai-approver'

export function evaluateAutoApprove({ registry, request }) {
  const auto = (registry && registry.autoApprove) || { configured: false }
  const reasons = []
  let plan = {}
  try {
    plan = JSON.parse(request.plan_json || '{}')
  } catch {
    plan = {}
  }
  const observed = Number.isInteger(plan.observed_hits) ? plan.observed_hits : null
  const scope = String(plan.scope || '')
  const checks = {
    configured: Boolean(auto.configured),
    execution_mode: request.execution_mode,
    observed_hits: observed,
    max_hits: auto.maxHits ?? null,
    scope,
    scopes: auto.scopes || [],
    rule_id: request.rule_id || '',
    rules: auto.rules || [],
  }

  if (!auto.configured) {
    reasons.push('未配置 AI 自动审批条件（tools.json 的 auto_approve）')
  }
  if (request.execution_mode !== 'auto') {
    reasons.push(`执行方式为 ${request.execution_mode}，AI 自动审批仅支持 auto（批准即执行）`)
  }
  if (auto.configured) {
    if (observed === null) reasons.push('审批方案缺少 observed_hits，无法核对影响行数')
    else if (observed > auto.maxHits) reasons.push(`命中 ${observed} 行超过 AI 自动审批上限 ${auto.maxHits} 行`)
    if (!auto.scopes.includes(scope)) reasons.push(`影响范围「${scope || '未知'}」不在 AI 允许范围（${auto.scopes.join(' / ')}）`)
    if (!auto.rules.includes(String(request.rule_id || ''))) {
      reasons.push(`命中规则「${request.rule_id || '未知'}」不在 AI 允许规则（${auto.rules.join(' / ')}）`)
    }
  }
  return { approved: reasons.length === 0, reasons, checks }
}

/**
 * 对一张 pending 审批单执行 AI 自动审批判定。
 * 返回：{ attempted, approved, fallback, reasons, checks, execution?, reason? }
 */
export async function maybeAutoApprove({ cfg, store, registry, request, audit }) {
  if (!request || request.approval_mode !== 'ai') return { attempted: false, approved: false }
  const decision = evaluateAutoApprove({ registry, request })

  if (!decision.approved) {
    const text = decision.reasons.join('；')
    store.updateApproval(request.id, { ai_reason: `转人工：${text}` })
    audit('ai_approval_fallback', {
      requestId: request.id,
      actorId: AI_APPROVER_ID,
      agentId: request.agent_id,
      tool: request.tool,
      ruleId: request.rule_id || '',
      payload: { reasons: decision.reasons, checks: decision.checks },
    })
    await notify(cfg, store, 'ai_approval_fallback', {
      request_id: request.id,
      agent_id: request.agent_id,
      reasons: decision.reasons,
    })
    return { attempted: true, approved: false, fallback: true, reasons: decision.reasons, checks: decision.checks }
  }

  const now = new Date().toISOString()
  const reasonText =
    `自动批准：命中 ${decision.checks.observed_hits} 行 ≤ ${decision.checks.max_hits}，` +
    `范围 ${decision.checks.scope}，规则 ${decision.checks.rule_id}，执行方式 auto`
  store.updateApproval(request.id, {
    status: 'approved',
    approver_id: AI_APPROVER_ID,
    decided_at: now,
    ai_reason: reasonText,
  })
  audit('approval_approved', {
    requestId: request.id,
    actorId: AI_APPROVER_ID,
    agentId: request.agent_id,
    tool: request.tool,
    ruleId: request.rule_id || '',
    payload: { mode: request.execution_mode, auto_approved: true, ai_reason: reasonText, checks: decision.checks },
  })
  await notify(cfg, store, 'approval_approved', {
    request_id: request.id,
    agent_id: request.agent_id,
    actor_id: AI_APPROVER_ID,
    mode: request.execution_mode,
    auto_approved: true,
  })

  const token = store.createExecToken({ requestId: request.id, commandSha256: request.command_sha256, ttlSec: request.ttl_sec })
  const result = await controlledExecute({
    cfg,
    store,
    registry,
    request: store.getApproval(request.id),
    actorId: AI_APPROVER_ID,
    execToken: token.token,
    audit,
  })
  await notify(cfg, store, result.ok ? 'execution_succeeded' : 'execution_failed', {
    request_id: request.id,
    agent_id: request.agent_id,
    actor_id: AI_APPROVER_ID,
    exit_code: result.exitCode,
    receipt_path: result.receiptPath,
  })
  return { attempted: true, approved: true, execution: result, reason: reasonText, checks: decision.checks }
}
