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
  constructor(tools, autoApprove = null) {
    this.tools = tools || {}
    this.autoApprove = normalizeAutoApprove(autoApprove)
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
      if (spec.approval_mode !== undefined && !['human', 'ai'].includes(spec.approval_mode)) {
        throw new Error(`工具 ${name} 的 approval_mode 只能是 human 或 ai`)
      }
      if (spec.execution_mode !== undefined && !['auto', 'manual', 'dual'].includes(spec.execution_mode)) {
        throw new Error(`工具 ${name} 的 execution_mode 只能是 auto / manual / dual`)
      }
    }
    return new Registry(tools, raw.auto_approve)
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

  /** 工具级默认执行方式、审批方式与 TTL（可被 tool_policies 表覆盖）。 */
  defaultsFor(name) {
    const spec = this.get(name)
    if (!spec) return { executionMode: 'auto', ttlSec: 900, approvalMode: 'human' }
    return {
      executionMode: spec.execution_mode || 'auto',
      ttlSec: Number(spec.ttl_sec) > 0 ? Number(spec.ttl_sec) : 900,
      approvalMode: spec.approval_mode === 'ai' ? 'ai' : 'human',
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

/**
 * AI 自动审批条件（tools.json 顶层 auto_approve）：
 *   { max_hits, scopes: [...], rules: [...] }
 * 缺省或字段非法 → configured=false：AI 审批单一律转人工（fail-closed）。
 * 注：这是确定性的「AI 审批官」判定策略（可预测、可审计）；后续可替换为外部 LLM 审批器。
 */
function normalizeAutoApprove(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { configured: false, maxHits: null, scopes: [], rules: [] }
  }
  const maxHits = Number(raw.max_hits)
  const scopes = Array.isArray(raw.scopes) ? raw.scopes.filter((x) => typeof x === 'string' && x) : []
  const rules = Array.isArray(raw.rules) ? raw.rules.filter((x) => typeof x === 'string' && x) : []
  const valid =
    Number.isInteger(maxHits) &&
    maxHits >= 0 &&
    scopes.length > 0 &&
    rules.length > 0
  if (!valid) return { configured: false, maxHits: null, scopes: [], rules: [] }
  return { configured: true, maxHits, scopes, rules }
}
