/**
 * 策略引擎：直接复用 guardrail-kit 的规则表与状态，不在本层另写规则。
 *
 * Fail-Closed 铁律：
 *   · 内核加载失败 / 规则抛错 / 状态读不到 → 一律按 deny 处理（rule_id = GATE-FAULT）；
 *   · 只有显式配置 mode=dry-run 才进入「只记审计、仍然放行」的观察模式；
 *     网关默认 enforce（网关的意义就是拦）。
 *
 * guardrail-kit 自己的 audit() 通过 M0 提供的 setAuditSink() 转发进中心审计库。
 */
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

const DENY_FAULT = {
  action: 'deny',
  ruleId: 'GATE-FAULT',
  title: '门禁内核不可用',
  why: '策略引擎加载失败或规则故障；为避免「门禁坏了等于没门禁」，本次调用按拒绝处理。',
  evidence: '',
  error: '',
  summary: '',
  matches: [],
  mode: 'enforce',
  stateMode: '',
  phase: 'normal',
  enforced: true, // 故障必须按 enforce 拦死，绝不能落进 dry-run 放行分支
}

export async function loadPolicy(cfg, store) {
  process.env.GUARDRAIL_HOME = cfg.guardrailHome
  let rules
  let state
  let audit
  try {
    rules = await import(pathToFileURL(join(cfg.guardrailHome, 'src', 'rules.mjs')).href)
    state = await import(pathToFileURL(join(cfg.guardrailHome, 'src', 'state.mjs')).href)
    audit = await import(pathToFileURL(join(cfg.guardrailHome, 'src', 'audit.mjs')).href)
  } catch (err) {
    return {
      ready: false,
      error: String((err && err.message) || err),
      rulesVersion: 'unknown',
      kitVersion: 'unknown',
      evaluate: () => ({ ...DENY_FAULT, why: `${DENY_FAULT.why}（${String((err && err.message) || err)}）` }),
    }
  }

  // guardrail-kit 的本地 JSONL 审计 → 中心审计库（M0 的 setAuditSink）
  if (store && typeof audit.setAuditSink === 'function') {
    audit.setAuditSink((record) => {
      try {
        store.appendAudit({
          ts: record.ts || new Date().toISOString(),
          agentId: record.agentId || record.agent_id || 'guardrail',
          actorId: record.actor || record.by || '',
          action: `guardrail:${record.action || 'unknown'}`,
          tool: record.tool || '',
          ruleId: record.rule || '',
          requestId: record.requestId || '',
          payload: { source: record.source || 'guardrail-kit', tool: record.tool || '', mode: record.mode || '' },
        })
      } catch {
        /* 审计失败不能影响判定；中心审计由网关主流程保证 */
      }
    })
  }

  const kitVersion = rules.KIT_VERSION || 'unknown'
  const rulesVersion = rules.RULES_VERSION || 'unknown'

  function evaluate(exec) {
    let st
    try {
      st = state.loadState()
    } catch (err) {
      return { ...DENY_FAULT, why: `${DENY_FAULT.why}（状态读取失败：${String((err && err.message) || err)}）` }
    }
    // 模式优先级：AGENT_GATE_POLICY_MODE（显式 env）> state/mode.json（控制台切换，仅当文件存在）
    // > enforce。文件缺失时仍默认 enforce：gateway 不继承 kernel 的「缺文件按 dry-run」默认，
    // 避免门禁变成「只记不拦」。控制台切换正是写 state/mode.json。
    const stateModeFile = join(cfg.guardrailHome, 'state', 'mode.json')
    const stateMode = existsSync(stateModeFile) ? st.mode || 'enforce' : 'enforce'
    const mode = cfg.policyMode || stateMode
    const opts = {
      allowHosts: st.allowHosts,
      phase: st.phase,
      protectedPaths: st.protectedPaths,
      protectedAllow: st.protectedAllow,
    }
    let result
    try {
      result = rules.evaluate(exec, opts)
    } catch (err) {
      return { ...DENY_FAULT, why: `${DENY_FAULT.why}（规则求值抛错：${String((err && err.message) || err)}）` }
    }
    const verdict = result.verdict
    const action = verdict ? verdict.action : 'allow'
    return {
      action,
      ruleId: verdict ? verdict.id : '',
      title: verdict ? verdict.title || '' : '',
      why: verdict ? rules.reasonFor(verdict) : '',
      evidence: verdict ? verdict.evidence || '' : '',
      error: verdict ? verdict.error || '' : '',
      matches: (result.matches || []).map((m) => ({ id: m.id, action: m.action, title: m.title, evidence: m.evidence })),
      summary: rules.summarize ? rules.summarize(exec) : '',
      mode,
      stateMode: st.mode || '',
      phase: st.phase || 'normal',
      stateError: st.error || '',
      enforced: mode === 'enforce',
    }
  }

  return { ready: true, error: '', rulesVersion, kitVersion, evaluate }
}
