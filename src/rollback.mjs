/**
 * 回滚包组装：**只提供信息与模板，不自动回滚**。
 *
 * 数据来源全部是网关已落库的版本记录与审批单快照，
 * 回滚动作本身必须由人执行，并通过 POST /rollback/<id>/ack 留痕。
 */
import { reservedFor } from './fingerprint.mjs'

function parseJson(text, fallback) {
  try {
    return JSON.parse(text || '')
  } catch {
    return fallback
  }
}

export function buildRollbackPackage({ cfg, store, registry, request }) {
  const versions = store.listVersions(request.id)
  const args = parseJson(request.arguments_json, {})
  const plan = parseJson(request.plan_json, {})
  const reserved = reservedFor(cfg, request.id)
  const planCfg = registry.planFor(request.tool, args, reserved) || {}
  const backupPath = planCfg.backupTo || ''
  const rollbackText = planCfg.rollback || plan.rollback || ''

  return {
    request_id: request.id,
    tool: request.tool,
    arguments: args,
    status: request.status,
    execution_mode: request.execution_mode,
    approver_id: request.approver_id,
    confirmed_by: request.confirmed_by,
    executed_at: request.executed_at,
    backup_versions: versions.backups,
    receipt_versions: versions.receipts,
    rollback: {
      text: rollbackText,
      backup_path: backupPath,
      command_template: [
        `# 1) 先核对备份指纹（应与 backup_versions[].sha256 一致）`,
        `shasum -a 256 ${backupPath || '<备份路径>'}`,
        `# 2) 按回滚说明人工还原：${rollbackText || '（审批单未提供回滚说明）'}`,
        `# 3) 还原后重跑预检，确认命中数回到变更前`,
        `# 4) 调用 POST /rollback/${request.id}/ack 记录回滚动作（谁、何时、用了哪份备份）`,
      ],
    },
    note: '系统不自动回滚；回滚是人的决定。',
  }
}
