/**
 * 审批挂起：ask 级别调用 → 先用 receipt plan 生成影响预览，再落一张 pending 审批单。
 *
 * 关键约束：
 *   · 审批单绑定 command_sha256（网关保留占位符 + 全部 argv 的规范化指纹），防审批后篡改；
 *   · 审批单带 execution_mode（auto/manual/dual）与按工具配置的 TTL；
 *   · 无法生成影响预览、或工具未声明受控执行所需的备份/回读配置 → **fail-closed 拒绝**，
 *     不创建「无法审查」或「永远无法执行」的审批单。
 */
import { dirname, join } from 'node:path'

import { computeFingerprint, reservedFor } from './fingerprint.mjs'
import { quoteArgv } from './hash.mjs'
import { receiptPlan } from './receipt.mjs'

function dayStamp(now) {
  const y = now.getUTCFullYear()
  const m = String(now.getUTCMonth() + 1).padStart(2, '0')
  const d = String(now.getUTCDate()).padStart(2, '0')
  return `${y}${m}${d}`
}

export function resolveToolPolicy(store, registry, tool) {
  const row = store.getToolPolicy(tool)
  const defaults = registry.defaultsFor(tool)
  return {
    executionMode: row ? row.execution_mode : defaults.executionMode,
    ttlSec: row ? Number(row.ttl_sec) || 900 : defaults.ttlSec,
    enabled: row ? Boolean(row.enabled) : true,
    approvalMode: row ? row.approval_mode || 'human' : defaults.approvalMode || 'human',
  }
}

export async function holdForApproval({ cfg, store, registry, agent, tool, args, verdict }) {
  const now = new Date()
  const day = dayStamp(now)
  const seq = store.nextApprovalSeq(day)
  const id = `REQ-${day}-${String(seq).padStart(3, '0')}`
  const reserved = reservedFor(cfg, id)

  const planCfg = registry.planFor(tool, args, reserved)
  if (!planCfg || !planCfg.precheck || !planCfg.rollback) {
    return {
      ok: false,
      ruleId: 'GATE-NO-PLAN',
      why: `需人工批准（${verdict.ruleId}），但工具 ${tool} 未在注册表里声明影响预览配置（plan.precheck / plan.rollback）；` +
        '无法生成可审查的方案，按拒绝处理。',
    }
  }
  if (!planCfg.backup || !planCfg.verify || !planCfg.backupTo) {
    return {
      ok: false,
      ruleId: 'GATE-NO-EXEC-PLAN',
      why: `需人工批准（${verdict.ruleId}），但工具 ${tool} 未声明受控执行所需的备份/回读配置` +
        '（plan.backup / plan.backup_to / plan.verify）；审批后无法安全执行，按拒绝处理。',
    }
  }

  const policy = resolveToolPolicy(store, registry, tool)
  if (!policy.enabled) {
    return { ok: false, ruleId: 'GATE-TOOL-DISABLED', why: `工具 ${tool} 已被管理员停用，按拒绝处理。` }
  }

  const planPath = join(dirname(cfg.db), 'plans', `${id}.md`)
  const expectHits =
    planCfg.expectHits === null || planCfg.expectHits === undefined || planCfg.expectHits === 'auto'
      ? undefined
      : planCfg.expectHits

  const downstream = registry.argvFor(tool, args, reserved) || []
  const planResult = await receiptPlan(cfg, {
    intent: `网关审批预览：${tool}`,
    precheckArgv: quoteArgv(planCfg.precheck),
    expectHits,
    previewArgv: planCfg.preview ? quoteArgv(planCfg.preview) : null,
    rollback: planCfg.rollback,
    scope: planCfg.scope,
    out: planPath,
    ticketId: (args && args.ticket_id) || '',
    by: agent.name || agent.id,
    commandArgv: downstream,
    logDir: reserved.__log_dir,
    cwd: cfg.workDir || cfg.receiptCwd,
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

  const commandSha256 = computeFingerprint({ registry, tool, args, reserved })
  const expiresAt = new Date(now.getTime() + policy.ttlSec * 1000).toISOString()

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
    executionMode: policy.executionMode,
    ttlSec: policy.ttlSec,
    approvalMode: policy.approvalMode,
    ruleId: verdict.ruleId || '',
  })

  return {
    ok: true,
    id,
    planPath,
    plan: planResult.payload,
    expiresAt,
    commandSha256,
    executionMode: policy.executionMode,
    ttlSec: policy.ttlSec,
    approvalMode: policy.approvalMode,
    ruleId: verdict.ruleId || '',
    row,
  }
}
