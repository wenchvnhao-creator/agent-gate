/**
 * 审批挂起：ask 级别调用 → 先用 receipt plan 生成影响预览，再落一张 pending 审批单。
 *
 * 关键约束（M2 会补齐「批准后执行」）：
 *   · 审批单绑定 command_sha256（工具名 + 参数 + 预检/预览 argv 的规范化指纹），防审批后篡改；
 *   · 审批单带 expires_at（默认 15 分钟），过期即作废；
 *   · 无法生成影响预览（工具未声明 plan / receipt 调用失败）→ **fail-closed 拒绝**，
 *     不创建「无法审查」的审批单。
 */
import { dirname, join } from 'node:path'

import { canonicalJson, quoteArgv, sha256Hex } from './hash.mjs'
import { receiptPlan } from './receipt.mjs'

function dayStamp(now) {
  const y = now.getUTCFullYear()
  const m = String(now.getUTCMonth() + 1).padStart(2, '0')
  const d = String(now.getUTCDate()).padStart(2, '0')
  return `${y}${m}${d}`
}

export async function holdForApproval({ cfg, store, registry, agent, tool, args, verdict }) {
  const planCfg = registry.planFor(tool, args)
  if (!planCfg || !planCfg.precheck || !planCfg.rollback) {
    return {
      ok: false,
      ruleId: 'GATE-NO-PLAN',
      why: `需人工批准（${verdict.ruleId}），但工具 ${tool} 未在注册表里声明影响预览配置（plan.precheck / plan.rollback）；` +
        '无法生成可审查的方案，按拒绝处理。',
    }
  }

  const now = new Date()
  const day = dayStamp(now)
  const seq = store.nextApprovalSeq(day)
  const id = `REQ-${day}-${String(seq).padStart(3, '0')}`
  const planPath = join(dirname(cfg.db), 'plans', `${id}.md`)

  const precheckArgv = quoteArgv(planCfg.precheck)
  const previewArgv = planCfg.preview ? quoteArgv(planCfg.preview) : null
  const expectHits =
    planCfg.expectHits === null || planCfg.expectHits === undefined || planCfg.expectHits === 'auto'
      ? undefined
      : planCfg.expectHits

  const planResult = await receiptPlan(cfg, {
    intent: `网关审批预览：${tool}`,
    precheckArgv,
    expectHits,
    previewArgv,
    rollback: planCfg.rollback,
    scope: planCfg.scope,
    out: planPath,
    ticketId: (args && args.ticket_id) || '',
    by: agent.name || agent.id,
  })

  if (!planResult.payload) {
    return {
      ok: false,
      ruleId: 'GATE-PLAN-FAULT',
      why: `需人工批准（${verdict.ruleId}），但生成影响预览失败：${planResult.error || `receipt 退出码 ${planResult.exitCode}`}；` +
        '按拒绝处理（fail-closed）。',
    }
  }
  if (planResult.payload.ready !== true) {
    return {
      ok: false,
      ruleId: 'GATE-PLAN-NOT-READY',
      why: `需人工批准（${verdict.ruleId}），但影响预览未通过校验：${planResult.payload.message || '方案不可提交'}；` +
        '不创建无法审查的审批单，按拒绝处理（fail-closed）。',
    }
  }

  const downstream = registry.argvFor(tool, args) || []
  const commandSha256 = sha256Hex(
    canonicalJson({
      tool,
      arguments: args || {},
      downstream,
      precheck: planCfg.precheck,
      preview: planCfg.preview || [],
      rollback: planCfg.rollback,
      scope: planCfg.scope,
    }),
  )
  const expiresAt = new Date(now.getTime() + (cfg.approvalTtlSec || 900) * 1000).toISOString()

  const row = store.createApproval({
    id,
    agentId: agent.id,
    tool,
    args: args || {},
    commandSha256,
    planPath,
    plan: planResult.payload,
    createdAt: now.toISOString(),
    expiresAt,
  })

  return {
    ok: true,
    id,
    planPath,
    plan: planResult.payload,
    expiresAt,
    commandSha256,
    row,
  }
}
