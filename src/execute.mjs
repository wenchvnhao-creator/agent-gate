/**
 * 受控执行：由网关服务端调用 receipt run --execute --json 跑完四道门槛。
 *
 * 安全链（任何一环不满足即 fail-closed 拒绝）：
 *   1. 审批单状态必须是 approved（dual 模式还要求 confirmed_by 已记录）；
 *   2. 重新计算命令指纹，必须与审批单一致（防审批后篡改）；
 *   3. 一次性执行令牌：存在、未使用、未过期、request 与指纹都匹配；
 *   4. 生产凭据只来自服务端环境（AGENT_GATE_EXEC_ENV_FILE），绝不回传给 Agent。
 *
 * 失败处理：记录回执版本与审计，**不自动回滚**；回滚由人在回滚页面确认后人工执行。
 */
import { computeFingerprint, ensureReservedDirs, reservedFor } from './fingerprint.mjs'
import { quoteArgv } from './hash.mjs'
import { runReceipt } from './receipt.mjs'

function parseArgs(request) {
  try {
    return JSON.parse(request.arguments_json || '{}')
  } catch {
    return {}
  }
}

export function buildRunArgv({ cfg, registry, request, reserved, actorId }) {
  const args = parseArgs(request)
  const plan = registry.planFor(request.tool, args, reserved) || {}
  const downstream = registry.argvFor(request.tool, args, reserved) || []
  const argv = [
    'run', '--json', '--execute',
    '--store', reserved.__store,
    '--receipt-dir', reserved.__receipt_dir,
    '--log-dir', reserved.__log_dir,
    '--intent', `网关受控执行：${request.tool}（审批单 ${request.id}）`,
    '--rollback', plan.rollback || '',
    '--scope', plan.scope || 'record-only',
    '--by', actorId,
  ]
  if (args.ticket_id) argv.push('--ticket-id', String(args.ticket_id))
  if (plan.precheck) argv.push('--precheck', quoteArgv(plan.precheck))
  if (plan.expectHits !== null && plan.expectHits !== undefined && plan.expectHits !== 'auto') {
    argv.push('--expect-hits', String(plan.expectHits))
  }
  if (plan.backup) argv.push('--backup', quoteArgv(plan.backup))
  if (plan.backupTo) argv.push('--backup-to', plan.backupTo)
  if (plan.verify) argv.push('--verify', quoteArgv(plan.verify))
  argv.push('--', ...downstream)
  return { argv, plan, downstream }
}

export async function controlledExecute({ cfg, store, registry, request, actorId, execToken, audit }) {
  if (request.status !== 'approved') {
    return { ok: false, reason: `审批单状态为 ${request.status}，不可执行`, ruleId: 'GATE-NOT-APPROVED' }
  }
  if (request.execution_mode === 'dual' && !request.confirmed_by) {
    return { ok: false, reason: 'dual 模式需要执行人二次确认', ruleId: 'GATE-NOT-CONFIRMED' }
  }
  if (new Date(request.expires_at).getTime() < Date.now()) {
    store.updateApproval(request.id, { status: 'expired' })
    audit('approval_expired', { requestId: request.id, payload: { at_execute: true } })
    return { ok: false, reason: '审批单已过期', ruleId: 'GATE-EXPIRED' }
  }

  const reserved = reservedFor(cfg, request.id)
  const args = parseArgs(request)
  const fingerprint = computeFingerprint({ registry, tool: request.tool, args, reserved })
  if (fingerprint !== request.command_sha256) {
    audit('execute_rejected', { requestId: request.id, payload: { reason: 'fingerprint_mismatch' } })
    return { ok: false, reason: '命令指纹与审批单不符（疑似审批后被篡改）', ruleId: 'GATE-TAMPERED' }
  }

  const consumed = store.consumeExecToken(execToken, request.id, fingerprint)
  if (!consumed.ok) {
    audit('execute_rejected', { requestId: request.id, payload: { reason: consumed.reason } })
    return { ok: false, reason: consumed.reason, ruleId: 'GATE-TOKEN' }
  }

  ensureReservedDirs(reserved)
  const { argv, plan } = buildRunArgv({ cfg, registry, request, reserved, actorId })
  const result = await runReceipt(cfg, argv, { timeoutMs: cfg.execTimeoutMs })

  const payload = result.payload || {}
  if (payload.backup_sha256 || plan.backupTo) {
    store.recordBackupVersion({
      requestId: request.id,
      path: plan.backupTo || '',
      sha256: payload.backup_sha256 || '',
      bytes: payload.backup_size || 0,
      createdBy: actorId,
    })
  }
  store.recordReceiptVersion({
    requestId: request.id,
    mdPath: payload.receipt_path || '',
    htmlPath: '',
    status: payload.status || '',
    exitCode: result.exitCode,
  })

  const closed = result.exitCode === 0 && payload.status === 'closed'
  store.updateApproval(request.id, {
    status: 'executed',
    executed_at: new Date().toISOString(),
    exec_error: closed ? '' : (result.error || payload.message || `receipt 退出码 ${result.exitCode}`),
  })
  audit(closed ? 'execute_succeeded' : 'execute_failed', {
    requestId: request.id,
    payload: {
      exit_code: result.exitCode,
      status: payload.status || '',
      receipt_path: payload.receipt_path || '',
      backup_sha256: payload.backup_sha256 || '',
      rollback: 'manual_only',
    },
  })

  return {
    ok: closed,
    exitCode: result.exitCode,
    status: payload.status || '',
    message: payload.message || result.error || '',
    receiptPath: payload.receipt_path || '',
    backupSha256: payload.backup_sha256 || '',
    backupPath: plan.backupTo || '',
    rollback: {
      available: Boolean(plan.backupTo),
      note: '系统不自动回滚；请在回滚页面确认后由人工执行，并调用 POST /rollback/<id>/ack 留痕。',
    },
  }
}
