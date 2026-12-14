/**
 * 命令指纹与网关保留占位符。
 *
 * 指纹覆盖：工具名 + Agent 参数 + 下游 argv + 预检/预览/备份/回读 argv + 备份路径 + 回滚 + 范围。
 * 审批时算一次、执行前再算一次；两次不一致即判定「审批后被篡改」，拒绝执行。
 *
 * 保留占位符（__request_id / __backup_to / __store / __receipt_dir / __log_dir）
 * 由网关生成并覆盖 Agent 参数，防止 Agent 控制输出路径与事实源位置。
 */
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { canonicalJson, sha256Hex } from './hash.mjs'

export function reservedFor(cfg, requestId) {
  const base = dirname(cfg.db)
  return {
    __request_id: requestId,
    __backup_to: join(base, 'backups', `${requestId}.bak`),
    __store: join(base, 'receipts.jsonl'),
    __receipt_dir: join(base, 'receipts'),
    __log_dir: join(base, 'logs'),
  }
}

/** 受控执行前确保网关托管的目录存在（备份/事实源/回执/日志）。 */
export function ensureReservedDirs(reserved) {
  for (const key of ['__backup_to', '__store', '__receipt_dir', '__log_dir']) {
    const target = reserved[key]
    if (!target) continue
    mkdirSync(key === '__backup_to' || key === '__store' ? dirname(target) : target, { recursive: true })
  }
}

export function computeFingerprint({ registry, tool, args, reserved }) {
  const plan = registry.planFor(tool, args, reserved) || {}
  const downstream = registry.argvFor(tool, args, reserved) || []
  return sha256Hex(
    canonicalJson({
      tool,
      arguments: args || {},
      downstream,
      precheck: plan.precheck || [],
      preview: plan.preview || [],
      backup: plan.backup || [],
      verify: plan.verify || [],
      backup_to: plan.backupTo || '',
      rollback: plan.rollback || '',
      scope: plan.scope || '',
    }),
  )
}
