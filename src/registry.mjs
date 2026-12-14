/**
 * 下游工具注册表：网关只转发**管理员显式登记**的工具，未登记一律拒绝（fail-closed）。
 *
 * 安全取舍：
 *   · argv 模板里的 {placeholder} 每个替换成**一个** argv 元素，绝不拼 shell；
 *   · 审批类工具（policy=ask）必须声明 plan 块（预检/预览/回滚/范围），
 *     否则无法生成影响预览 → 拒绝进入审批（GATE-NO-PLAN）。
 */
import { readFileSync } from 'node:fs'

import { renderArgv } from './hash.mjs'

export class Registry {
  constructor(tools) {
    this.tools = tools || {}
  }

  static load(file) {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const tools = raw.tools || {}
    for (const [name, spec] of Object.entries(tools)) {
      if (!Array.isArray(spec.argv) || spec.argv.length === 0) {
        throw new Error(`工具 ${name} 缺少 argv 模板`)
      }
      if (spec.argv.some((item) => typeof item !== 'string')) {
        throw new Error(`工具 ${name} 的 argv 必须是字符串数组`)
      }
      if (spec.plan && typeof spec.plan !== 'object') {
        throw new Error(`工具 ${name} 的 plan 必须是对象`)
      }
    }
    return new Registry(tools)
  }

  names() {
    return Object.keys(this.tools)
  }

  get(name) {
    return this.tools[name] || null
  }

  /**
   * 渲染下游执行 argv（不含 shell）。
   * reserved 由网关注入（__request_id / __backup_to / __store 等），优先级高于 Agent 参数，
   * 防止 Agent 控制输出路径与事实源位置。
   */
  argvFor(name, args, reserved = {}) {
    const spec = this.get(name)
    if (!spec) return null
    return renderArgv(spec.argv, { ...(args || {}), ...reserved })
  }

  /**
   * 渲染审批与受控执行所需的配置。
   * precheck/preview/backup/verify 为 argv（receipt 侧 shlex 还原）；backup_to 为路径模板。
   */
  planFor(name, args, reserved = {}) {
    const spec = this.get(name)
    if (!spec || !spec.plan) return null
    const plan = spec.plan
    const merged = { ...(args || {}), ...reserved }
    const asArgv = (value) => (Array.isArray(value) ? renderArgv(value, merged) : null)
    return {
      precheck: asArgv(plan.precheck),
      preview: asArgv(plan.preview),
      backup: asArgv(plan.backup),
      verify: asArgv(plan.verify),
      backupTo: typeof plan.backup_to === 'string' ? renderArgv([plan.backup_to], merged)[0] : '',
      expectHits: plan.expect_hits === undefined ? null : plan.expect_hits,
      rollback: plan.rollback || '',
      scope: plan.scope || 'record-only',
    }
  }

  /** 工具级默认执行方式与 TTL（可被 tool_policies 表覆盖）。 */
  defaultsFor(name) {
    const spec = this.get(name)
    if (!spec) return { executionMode: 'auto', ttlSec: 900 }
    return {
      executionMode: spec.execution_mode || 'auto',
      ttlSec: Number(spec.ttl_sec) > 0 ? Number(spec.ttl_sec) : 900,
    }
  }

  /** 供 tools/list 使用：登记工具的输入 schema（缺省为宽松对象）。 */
  inputSchema(name) {
    const spec = this.get(name)
    if (!spec) return null
    if (spec.inputSchema) return spec.inputSchema
    return { type: 'object', properties: {}, additionalProperties: true }
  }

  description(name) {
    const spec = this.get(name)
    return (spec && spec.description) || `Registered downstream tool: ${name}`
  }
}
