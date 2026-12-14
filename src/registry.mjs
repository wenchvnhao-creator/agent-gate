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

  /** 渲染下游执行 argv（不含 shell）。 */
  argvFor(name, args) {
    const spec = this.get(name)
    if (!spec) return null
    return renderArgv(spec.argv, args || {})
  }

  /** 渲染审批用的影响预览配置（precheck/preview 为 argv，receipt 侧再 shlex 还原）。 */
  planFor(name, args) {
    const spec = this.get(name)
    if (!spec || !spec.plan) return null
    const plan = spec.plan
    return {
      precheck: Array.isArray(plan.precheck) ? renderArgv(plan.precheck, args || {}) : null,
      preview: Array.isArray(plan.preview) ? renderArgv(plan.preview, args || {}) : null,
      expectHits: plan.expect_hits === undefined ? null : plan.expect_hits,
      rollback: plan.rollback || '',
      scope: plan.scope || 'record-only',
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
