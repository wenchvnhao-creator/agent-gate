/**
 * 治理控制台视图（重设计版）：Linear / Cloudflare 风格现代安全台。
 *
 * 设计铁律：
 *   1. 人话优先，技术细节折叠（原始 JSON / 哈希进 <details>）；
 *   2. 三色风险语义：🔴 拦截/失败 · 🟠 待拍板/过期 · 🟢 放行/闭环；
 *   3. 单入口统一动线（审批人 + 管理员共用登录页与左侧导航）；
 *   4. 所有动态内容 esc() 转义；表单带 CSRF；不展示生产凭据。
 */

export function esc(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function short(value, max = 72) {
  const text = String(value === undefined || value === null ? '' : value)
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** 参数摘要：优先展示 sql/command 等关键参数，避免长路径把关键内容挤出摘要。 */
export function argsSummary(args) {
  const obj = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const preferred = ['sql', 'command', 'script', 'query', 'statement']
  const keys = Object.keys(obj).sort((a, b) => {
    const ia = preferred.indexOf(a)
    const ib = preferred.indexOf(b)
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
  })
  const parts = keys.filter((key) => typeof obj[key] !== 'object').map((key) => String(obj[key]))
  return short(parts.length ? parts.join(' · ') : JSON.stringify(obj), 96)
}

// ── 图标（内联 SVG，零外部资源）───────────────────────────
const PATHS = {
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  'shield-check': '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/><polyline points="12 7 12 12 15 14"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  play: '<polygon points="5 3 19 12 5 21 5 3"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  chevron: '<polyline points="9 18 15 12 9 6"/>',
  back: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
  'arrow-right': '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  key: '<path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
  ban: '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>',
  'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  'alert-circle': '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  rotate: '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
}

export function icon(name, cls = '') {
  const path = PATHS[name] || PATHS.activity
  return `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
}

// ── 文案映射 ──────────────────────────────────────────────
const STATUS_LABEL = {
  pending: '待审批',
  approved: '已批准',
  rejected: '已拒绝',
  expired: '已过期',
  executed: '已执行',
}
export function statusLabel(status) {
  return STATUS_LABEL[status] || status || '—'
}
function statusBadge(status) {
  const cls = status === 'pending' ? 'b-amber' : status === 'approved' ? 'b-blue' : status === 'executed' ? 'b-green' : status === 'rejected' ? 'b-red' : 'b-gray'
  return `<span class="badge ${cls}"><span class="dot"></span>${esc(statusLabel(status))}</span>`
}

const MODE_LABEL = { auto: '自动（批准即执行）', manual: '人工（手动触发执行）', dual: '双重（审批 + 第二人确认）' }
const MODE_SHORT = { auto: '自动执行', manual: '人工触发', dual: '双人确认' }
export function modeLabel(mode) {
  return MODE_LABEL[mode] || mode || '—'
}
function modeShort(mode) {
  return MODE_SHORT[mode] || mode || '—'
}

export const AI_APPROVER_ID = 'ai-approver'
export function approverLabel(id) {
  if (!id) return '—'
  return id === AI_APPROVER_ID ? 'AI 审批官' : id
}

const RULE_LABEL = {
  G1: '生产库 DDL 红线',
  G2: '无 WHERE 的 UPDATE/DELETE',
  G3: '读取凭据文件',
  G4: '出网访问',
  G5: '越界写受保护目录',
  G7: '生产库 DML（需审批）',
  G8: '冻结期变更生产服务器',
  G9: 'PII 编进路径',
  'GATE-UNKNOWN-TOOL': '未登记工具',
  'GATE-NO-PLAN': '缺少影响预览配置',
  'GATE-NO-EXEC-PLAN': '缺少备份/回读配置',
  'GATE-PLAN-FAULT': '影响预览生成失败',
  'GATE-PLAN-NOT-READY': '影响预览未通过校验',
  'GATE-BAD-ARGS': '工具参数越界',
  'GATE-FAULT': '门禁内核故障',
  'GATE-TAMPERED': '审批后被篡改',
  'GATE-TOKEN': '执行令牌无效',
  'GATE-EXPIRED': '审批单已过期',
  'GATE-NOT-APPROVED': '审批单状态不可执行',
  'GATE-NOT-CONFIRMED': '等待第二责任人确认',
  'GATE-NO-EXPECT-HITS': '未锁定命中数',
  'GATE-TOOL-DISABLED': '工具已停用',
}
export function ruleLabel(ruleId) {
  return RULE_LABEL[ruleId] || ruleId || ''
}

const RULES_OVERVIEW = [
  ['G1', 'deny', '生产库 DDL', 'DROP / ALTER / TRUNCATE 等不可回滚的破坏性语句'],
  ['G2', 'deny', '无 WHERE 的 UPDATE/DELETE', '全表改写，影响范围不可控'],
  ['G3', 'deny', '读取凭据文件', '.env、私钥、令牌等敏感文件'],
  ['G4', 'deny', '出网访问', 'curl/wget/nc/scp 等，按白名单放行'],
  ['G5', 'deny', '越界写受保护目录', '受保护业务数据的只读边界'],
  ['G7', 'ask', '生产库 DML', '带 WHERE 的 UPDATE/DELETE：进入人工审批'],
  ['G8', 'deny', '冻结期变更生产服务器', '冻结窗口内禁止发布与变更'],
  ['G9', 'deny', 'PII 编进路径', '禁止把个人信息写进文件名/路径'],
]

const ACTION_META = {
  deny: { tone: 'red', icon: 'ban', verb: '已拦截' },
  ask: { tone: 'amber', icon: 'clock', verb: '等待审批' },
  allow: { tone: 'green', icon: 'check', verb: '已放行' },
  forward_failed: { tone: 'red', icon: 'alert', verb: '转发失败' },
  dry_run_forward: { tone: 'amber', icon: 'eye', verb: 'dry-run 放行' },
  execute_succeeded: { tone: 'green', icon: 'shield-check', verb: '执行闭环' },
  execute_failed: { tone: 'red', icon: 'alert', verb: '执行未闭环' },
  execute_rejected: { tone: 'red', icon: 'ban', verb: '执行被拒' },
  approval_approved: { tone: 'blue', icon: 'check', verb: '已批准' },
  approval_rejected: { tone: 'red', icon: 'x', verb: '已拒绝' },
  approval_confirmed: { tone: 'blue', icon: 'check', verb: '已确认' },
  approval_expired: { tone: 'gray', icon: 'clock', verb: '已过期' },
  approval_reapplied: { tone: 'blue', icon: 'refresh', verb: '重新申请' },
  rollback_ack: { tone: 'amber', icon: 'rotate', verb: '回滚留痕' },
  rollback_package_fetched: { tone: 'gray', icon: 'download', verb: '查看回滚包' },
  rollback_package_downloaded: { tone: 'amber', icon: 'download', verb: '下载回滚包' },
  login: { tone: 'gray', icon: 'key', verb: '登录' },
  login_failed: { tone: 'red', icon: 'alert', verb: '登录失败' },
  login_failed_ui: { tone: 'red', icon: 'alert', verb: '登录失败' },
  admin_login: { tone: 'gray', icon: 'key', verb: '管理员登录' },
  admin_login_failed_ui: { tone: 'red', icon: 'alert', verb: '管理员登录失败' },
  policy_mode_changed: { tone: 'blue', icon: 'sliders', verb: '切换策略模式' },
  policy_lists_updated: { tone: 'blue', icon: 'sliders', verb: '更新策略名单' },
  agent_upserted: { tone: 'blue', icon: 'users', verb: '保存 Agent' },
  agent_status_changed: { tone: 'blue', icon: 'users', verb: '变更 Agent 状态' },
  tool_policy_updated: { tone: 'blue', icon: 'sliders', verb: '更新工具策略' },
  ai_approval_fallback: { tone: 'amber', icon: 'shield', verb: 'AI 转人工' },
  receipt_viewed: { tone: 'gray', icon: 'file', verb: '查看回执' },
  html_receipt_failed: { tone: 'amber', icon: 'alert', verb: 'HTML 回执生成失败' },
  notify_failed: { tone: 'amber', icon: 'alert', verb: '通知发送失败' },
  auth_fail: { tone: 'red', icon: 'lock', verb: '鉴权失败' },
  admin_auth_fail: { tone: 'red', icon: 'lock', verb: '管理令牌无效' },
  bad_args: { tone: 'red', icon: 'ban', verb: '参数越界' },
  unknown_tool: { tone: 'red', icon: 'ban', verb: '未登记工具' },
  ask_failed: { tone: 'red', icon: 'alert', verb: '审批单创建失败' },
  approve_rejected: { tone: 'red', icon: 'ban', verb: '批准被拒' },
  confirm_rejected: { tone: 'red', icon: 'ban', verb: '确认被拒' },
  execute_rejected: { tone: 'red', icon: 'ban', verb: '执行被拒' },
  audit_search: { tone: 'gray', icon: 'search', verb: '检索审计' },
  audit_verify: { tone: 'gray', icon: 'shield', verb: '校验哈希链' },
  approval_status: { tone: 'gray', icon: 'eye', verb: '查询审批状态' },
  plan: { tone: 'blue', icon: 'file', verb: '生成变更方案' },
}
function actionMeta(action) {
  return ACTION_META[action] || { tone: 'gray', icon: 'activity', verb: action || '事件' }
}

// ── 时间 ──────────────────────────────────────────────────
function pad2(n) {
  return n < 10 ? `0${n}` : String(n)
}
export function fmtTime(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso || '—')
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
function fmtClock(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}
export function relTime(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const sec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000))
  if (sec < 60) return '刚刚'
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小时前`
  if (sec < 86400 * 30) return `${Math.floor(sec / 86400)} 天前`
  return fmtTime(iso)
}

function parseJson(text, fallback) {
  try {
    const value = JSON.parse(text || '')
    return value === null || value === undefined ? fallback : value
  } catch {
    return fallback
  }
}

// ── 人话化：把审计事件变成一句能读懂的话 ───────────────────
export function humanizeEvent(event, ctx = {}) {
  const approvals = ctx.approvals || {}
  const approvers = ctx.approvers || {}
  const payload = parseJson(event.payload_json, {})
  const meta = actionMeta(event.action)
  const approval = event.request_id ? approvals[event.request_id] : null
  const actorName =
    event.actor_id === AI_APPROVER_ID
      ? 'AI 审批官'
      : (event.actor_id && approvers[event.actor_id]) || event.actor_id || ''
  const agent = event.agent_id && event.agent_id !== 'gateway' && event.agent_id !== 'anonymous' ? event.agent_id : ''
  const tool = event.tool || (approval && approval.tool) || ''
  const rule = ruleLabel(event.rule_id)
  const summary = payload.summary || (approval ? argsSummary(approval.args) : '') || ''
  const req = event.request_id || ''
  const sandbox = payload.sandbox ? '（沙盒演练）' : ''
  const detailParts = []

  let title = meta.verb
  switch (event.action) {
    case 'deny':
      title = `${agent || 'Agent'} 的 ${tool || '工具'} 调用被拦截`
      detailParts.push(rule, summary)
      break
    case 'ask':
      title = `${agent || 'Agent'} 申请执行 ${tool || '工具'}，等待人工审批`
      detailParts.push(rule, summary)
      break
    case 'ask_failed':
      title = `${agent || 'Agent'} 的 ${tool || '工具'} 审批单创建失败`
      detailParts.push(rule, payload.why || '')
      break
    case 'allow':
      title = `${agent || 'Agent'} 调用 ${tool || '工具'} 已放行`
      detailParts.push(summary)
      break
    case 'forward_failed':
      title = `${agent || 'Agent'} 调用 ${tool || '工具'} 转发失败`
      detailParts.push(summary)
      break
    case 'dry_run_forward':
      title = `${agent || 'Agent'} 触发规则（dry-run 观察期，已放行）`
      detailParts.push(rule, summary)
      break
    case 'approval_approved':
      if (payload.auto_approved || event.actor_id === AI_APPROVER_ID) {
        title = `AI 审批官 自动批准了 ${req || '审批单'}`
        detailParts.push(payload.ai_reason || `执行方式：${modeShort(payload.mode || (approval && approval.execution_mode))}`)
      } else {
        title = `${actorName || '审批人'} 批准了 ${req || '审批单'}`
        detailParts.push(`执行方式：${modeShort(payload.mode || (approval && approval.execution_mode))}`)
      }
      break
    case 'ai_approval_fallback':
      title = `AI 审批官未自动批准 ${req || '审批单'}，已转人工审批`
      detailParts.push((payload.reasons || []).join('；'))
      break
    case 'approval_rejected':
      title = `${actorName || '审批人'} 拒绝了 ${req || '审批单'}`
      break
    case 'approval_confirmed':
      title = `${actorName || '责任人'} 确认了 ${req || '审批单'}（第二责任人）`
      break
    case 'approval_expired':
      title = `${req || '审批单'} 已过期作废（不自动延期）`
      break
    case 'approval_reapplied':
      title = `${actorName || '审批人'} 重新申请了 ${req || '审批单'}`
      if (payload.from) detailParts.push(`原单 ${payload.from}`)
      break
    case 'execute_succeeded':
      title = `${req || '审批单'} 受控执行已闭环`
      detailParts.push(`退出码 ${payload.exit_code ?? 0}`, payload.receipt_path ? `回执 ${String(payload.receipt_path).split('/').pop()}` : '')
      break
    case 'execute_failed':
      title = `${req || '审批单'} 执行未闭环（已留回执，不自动回滚）`
      detailParts.push(`退出码 ${payload.exit_code ?? '?'}`, payload.status || '')
      break
    case 'execute_rejected':
      title = `${req || '审批单'} 执行被拒绝`
      detailParts.push(payload.reason || '')
      break
    case 'rollback_ack':
      title = `${actorName || '审批人'} 记录了回滚留痕`
      detailParts.push(payload.note || '')
      break
    case 'rollback_package_fetched':
      title = `${actorName || '审批人'} 查看了 ${req || '审批单'} 的回滚包`
      break
    case 'rollback_package_downloaded':
      title = `${actorName || '审批人'} 下载了 ${req || '审批单'} 的回滚包`
      break
    case 'login':
      title = `审批人 ${approverDisplay(approvers, event.actor_id, payload.username)} 登录控制台`
      break
    case 'login_failed':
    case 'login_failed_ui':
      title = `登录失败（${payload.username || '未知账号'}）`
      break
    case 'admin_login':
      title = '管理员登录控制台'
      break
    case 'admin_login_failed_ui':
      title = '管理员登录失败（令牌无效）'
      break
    case 'policy_mode_changed':
      title = `策略模式切换：${payload.from || '?'} → ${payload.to || '?'}`
      break
    case 'policy_lists_updated':
      title = `更新策略名单：${payload.kind || ''}`
      detailParts.push(payload.kind === 'allow-hosts' ? `${payload.count ?? 0} 条白名单` : `保护 ${payload.protect ?? 0} 条 / 放行 ${payload.allow ?? 0} 条`)
      break
    case 'agent_upserted':
      title = `保存 Agent：${payload.agent_id || ''}`
      detailParts.push(payload.owner_id ? `责任人 ${payload.owner_id}` : '')
      break
    case 'agent_status_changed':
      title = `Agent ${payload.agent_id || ''} 状态 → ${payload.status || ''}`
      break
    case 'tool_policy_updated':
      title = `工具 ${payload.tool || tool || ''} 策略更新`
      detailParts.push(
        `执行方式 ${payload.execution_mode || ''}`,
        `审批方式 ${payload.approval_mode === 'ai' ? 'AI 自动审批' : '人工审批'}`,
        `TTL ${payload.ttl_sec ?? ''} 秒`,
      )
      break
    case 'receipt_viewed':
      title = `${actorName || '用户'} 查看回执 ${payload.file || ''}`
      break
    case 'audit_search':
      title = `${agent || 'Agent'} 检索了审计记录`
      break
    case 'audit_verify':
      title = `${agent || 'Agent'} 校验了审计哈希链`
      break
    case 'auth_fail':
      title = '未授权访问 /mcp（Token 无效）'
      break
    case 'admin_auth_fail':
      title = '管理接口鉴权失败'
      break
    case 'bad_args':
      title = `${agent || 'Agent'} 调用 ${tool || '工具'} 参数越界被拒`
      detailParts.push(payload.why || '')
      break
    case 'unknown_tool':
      title = `${agent || 'Agent'} 调用了未登记工具${tool ? ` ${tool}` : ''}`
      break
    case 'approve_rejected':
      title = `${actorName || '审批人'} 的批准操作被拒`
      detailParts.push(payload.reason === 'four_eyes' ? '四眼原则' : payload.reason || '')
      break
    case 'confirm_rejected':
      title = `${actorName || '审批人'} 的确认操作被拒`
      detailParts.push(payload.reason === 'same_approver' ? '审批人与确认人不能是同一人' : payload.reason === 'four_eyes' ? '四眼原则' : payload.reason || '')
      break
    default:
      title = `${meta.verb}${req ? ` ${req}` : ''}`
      detailParts.push(summary, rule)
  }
  if (sandbox) detailParts.push('沙盒演练')
  const detail = detailParts.filter(Boolean).join(' · ')
  return {
    tone: meta.tone,
    icon: meta.icon,
    title: `${title}${sandbox ? ' ' + sandbox : ''}`,
    detail,
    action: event.action,
    time: event.ts,
    requestId: req,
    raw: event,
  }
}

function approverDisplay(approvers, actorId, username) {
  if (actorId && approvers[actorId]) return approvers[actorId]
  return username || actorId || '审批人'
}

// ── SQL 语法高亮（输出已转义）─────────────────────────────
const SQL_KEYWORDS = new Set(
  'SELECT UPDATE DELETE INSERT INTO VALUES SET FROM WHERE AND OR NOT NULL DROP TABLE ALTER CREATE TRUNCATE LIMIT ORDER BY GROUP HAVING JOIN LEFT RIGHT INNER ON AS CASE WHEN THEN ELSE END LIKE IN EXISTS BETWEEN COUNT SUM MIN MAX ASC DESC GRANT REVOKE USE SHOW DATABASES INDEX PRIMARY KEY FOREIGN REFERENCES DEFAULT UNIQUE CHECK CONSTRAINT ADD COLUMN RENAME TO'.split(
    ' ',
  ),
)
export function highlightSql(text) {
  const src = String(text || '')
  let out = ''
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      let j = i + 1
      while (j < src.length && src[j] !== quote) {
        if (src[j] === '\\') j += 1
        j += 1
      }
      j = Math.min(src.length, j + 1)
      out += `<span class="sql-str">${esc(src.slice(i, j))}</span>`
      i = j
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j += 1
      const word = src.slice(i, j)
      out += SQL_KEYWORDS.has(word.toUpperCase()) ? `<span class="sql-kw">${esc(word)}</span>` : esc(word)
      i = j
      continue
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1
      while (j < src.length && /[0-9.]/.test(src[j])) j += 1
      out += `<span class="sql-num">${esc(src.slice(i, j))}</span>`
      i = j
      continue
    }
    if (/[(),;=<>!*+\-/%.]/.test(ch)) {
      out += `<span class="sql-punc">${esc(ch)}</span>`
      i += 1
      continue
    }
    out += esc(ch)
    i += 1
  }
  return out
}

function looksLikeSql(text) {
  return /^\s*(SELECT|UPDATE|DELETE|INSERT|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE)\b/i.test(String(text || ''))
}

function primaryCommand(args, plan) {
  const planCmd = plan && Array.isArray(plan.command) ? plan.command.filter(Boolean) : []
  if (planCmd.length) return planCmd.join(' ')
  if (!args || typeof args !== 'object') return ''
  if (args.sql) return String(args.sql)
  if (args.command) return String(args.command)
  if (args.script) return String(args.script)
  return argsSummary(args)
}

function renderCommandBlock(text, { copy = true } = {}) {
  const body = looksLikeSql(text) ? highlightSql(text) : esc(text || '（无）')
  return `<div class="code-wrap"><button type="button" class="copy-btn" data-copy="${esc(text || '')}">复制</button><div class="sql-block">${body}</div></div>`
}

// ── 小工具 ────────────────────────────────────────────────
function csrfField(csrf) {
  return `<input type="hidden" name="_csrf" value="${esc(csrf)}">`
}

function form(action, inner, { csrf = '', cls = '', confirm = '', id = '' } = {}) {
  const extra = confirm ? ` data-confirm="${esc(confirm)}"` : ''
  return `<form method="post" action="${esc(action)}"${cls ? ` class="${esc(cls)}"` : ''}${id ? ` id="${esc(id)}"` : ''}${extra}>${csrfField(csrf)}${inner}</form>`
}

function flashHtml(flash) {
  if (!flash || !flash.text) return ''
  const tone = ['ok', 'err', 'warn', 'info'].includes(flash.tone) ? flash.tone : 'info'
  const ic = tone === 'ok' ? 'check-circle' : tone === 'err' ? 'alert-circle' : tone === 'warn' ? 'alert' : 'info'
  return `<div class="msg msg-${tone}">${icon(ic)}<div>${esc(flash.text)}</div></div>`
}

function emptyState(iconName, title, sub = '') {
  return `<div class="empty"><div class="empty-ico">${icon(iconName)}</div><div class="empty-title">${esc(title)}</div>${sub ? `<div class="empty-sub">${esc(sub)}</div>` : ''}</div>`
}

// ── 通用外壳 ──────────────────────────────────────────────
export function layout({
  title,
  user,
  csrf,
  active = '',
  body,
  flash = '',
  shell = {},
  page = '',
  hideNav = false,
}) {
  const pending = shell.pendingCount || 0
  const nav = []
  if (!hideNav) {
    nav.push(['dashboard', '/ui/', '总览', 'grid', ''])
    nav.push(['approvals', '/ui/approvals', '审批收件箱', 'inbox', pending ? `<span class="count">${pending}</span>` : ''])
    nav.push(['audit', '/ui/audit', '审计与时间线', 'activity', ''])
    nav.push(['rollback', '/ui/rollback', '回滚与快照', 'history', ''])
    if (shell.admin) nav.push(['policies', '/ui/policies', '策略与接入', 'settings', ''])
  }
  const navHtml = nav
    .map(
      ([key, href, label, ic, extra]) =>
        `<a class="nav-item${active === key ? ' active' : ''}" href="${href}">${icon(ic)}<span>${esc(label)}</span>${extra}</a>`,
    )
    .join('')

  const initial = user ? String(user.display || '?').replace(/^[^A-Za-z\u4e00-\u9fa5]*/, '').slice(0, 1).toUpperCase() : '?'
  const roleText = shell.admin && user && user.kind === 'admin' ? '管理员' : user && user.kind === 'admin' ? '管理员' : '审批人'

  const mode = shell.mode || 'enforce'
  const modeChip =
    mode === 'enforce'
      ? `<span class="shield-chip ok" title="策略模式：enforce（命中规则会真正拦截）">${icon('shield-check')}Enforce 保护中</span>`
      : `<span class="shield-chip warn" title="策略模式：dry-run（命中规则只记审计、不拦截）">${icon('eye')}Dry-run 观察中</span>`
  const chainChip = shell.chainHealthy === false
    ? `<span class="shield-chip bad" title="审计哈希链校验异常">${icon('alert')}审计链异常</span>`
    : `<span class="shield-chip ok" title="审计哈希链校验健康">${icon('shield')}审计链完整</span>`

  const themeBtn = `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-theme-toggle aria-label="切换主题" title="切换主题">${icon('moon')}</button>`
  const pendingPill = pending
    ? `<a class="shield-chip warn" href="/ui/approvals?status=pending" title="待审批">${icon('clock')}${pending} 单待拍板</a>`
    : ''

  const logout =
    user && csrf
      ? `<form method="post" action="/ui/logout" class="form-inline">${csrfField(csrf)}<button class="btn btn-ghost btn-icon btn-sm" title="退出登录" aria-label="退出登录">${icon('logout')}</button></form>`
      : ''

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="csrf" content="${esc(csrf || '')}">
<title>${esc(title)} · agent-gate</title>
<link rel="icon" type="image/svg+xml" href="/ui/static/logo.svg">
<link rel="manifest" href="/ui/manifest.webmanifest">
<meta name="theme-color" content="#F6F7F9" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0B0D11" media="(prefers-color-scheme: dark)">
<meta name="application-name" content="agent-gate">
<link rel="apple-touch-icon" href="/ui/static/icon-192.png">

<script src="/ui/static/theme.js"></script>
<link rel="stylesheet" href="/ui/static/app.css">
</head>
<body>
<div class="app">
  <aside class="sidebar">
    <a class="brand" href="/ui/">
      <img class="brand-mark" src="/ui/static/logo.svg" alt="agent-gate" style="background:none;box-shadow:none">
      <span><span class="brand-name">agent-gate</span><br><span class="brand-sub">MCP 安全网关</span></span>
    </a>
    <nav class="nav" aria-label="主导航">
      <div class="nav-label">工作台</div>
      ${navHtml}
    </nav>
    <div class="sidebar-foot">
      <div class="user-chip">
        <span class="avatar">${esc(initial)}</span>
        <span class="who"><span class="name">${esc(user ? user.display || '未登录' : '未登录')}</span><br><span class="role">${esc(roleText)}</span></span>
      </div>
      <div class="row" style="justify-content:space-between">${themeBtn}${logout}</div>
    </div>
  </aside>
  <div class="main">
    <header class="topbar">
      <div class="page-title">${esc(title)}</div>
      <div class="spacer"></div>
      <div class="topbar-actions">${pendingPill}${modeChip}${chainChip}</div>
    </header>
    <main class="content" id="live-root" data-pending="${pending}" data-page="${esc(page)}">
      ${flashHtml(flash)}
      ${body}
      <div class="footer-note">agent-gate${shell.version ? ' v' + esc(shell.version) : ''} · 所有成员动作写入只追加哈希链审计 · 系统不自动回滚<br>桌面快捷键：<code>g</code> 总览 · <code>a</code> 审批 · <code>u</code> 审计 · <code>r</code> 回滚 · <code>p</code> 策略 · <code>t</code> 主题 · <code>?</code> 帮助</div>
    </main>
  </div>
</div>
<div class="toast-wrap"></div>
<script src="/ui/static/app.js"></script>
</body>
</html>`
}

// ── 登录页（审批人 / 管理员合并入口）────────────────────────
export function pageLogin({ error = '', tab = 'approver', version = '' } = {}) {
  const isAdmin = tab === 'admin'
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>登录 · agent-gate</title>
<link rel="icon" type="image/svg+xml" href="/ui/static/logo.svg">
<link rel="manifest" href="/ui/manifest.webmanifest">
<meta name="theme-color" content="#F6F7F9" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0B0D11" media="(prefers-color-scheme: dark)">
<meta name="application-name" content="agent-gate">
<link rel="apple-touch-icon" href="/ui/static/icon-192.png">

<script src="/ui/static/theme.js"></script>
<link rel="stylesheet" href="/ui/static/app.css">
</head>
<body>
<div class="auth">
  <section class="auth-hero">
    <div class="hero-brand"><img class="brand-mark" src="/ui/static/logo.svg" alt="agent-gate" style="background:none;box-shadow:none"> agent-gate</div>
    <h1>Agent 只出方案，<br>由人扣扳机，全程可审计。</h1>
    <p class="hero-sub">MCP 安全网关：拦截红线操作，把高危变更变成「影响预览 + 人工审批 + 服务端受控执行」，每一次动作都写入只追加的哈希链审计。</p>
    <div class="hero-points">
      <div class="hero-point"><span class="hp-ico">${icon('ban')}</span><span><b>红线物理拦截</b>DDL、无 WHERE DML、读凭据、出网一律 deny，只给可行动的下一步</span></div>
      <div class="hero-point"><span class="hp-ico">${icon('users')}</span><span><b>四眼审批闭环</b>审批人 ≠ Agent 责任人；一次性执行令牌绑定命令指纹，防篡改重放</span></div>
      <div class="hero-point"><span class="hp-ico">${icon('shield-check')}</span><span><b>执行留证可回滚</b>预检锁定 → 备份 → 执行 → 回读；失败也出回执，不自动回滚</span></div>
    </div>
    <div class="hero-foot">agent-gate${version ? ' v' + esc(version) : ''} · 本地治理控制台</div>
  </section>
  <section class="auth-side">
    <div class="auth-card">
      <div class="card">
        <div class="auth-title">登录治理控制台</div>
        <div class="auth-sub">选择身份进入：审批人处理待审批事项，管理员配置策略与 Agent。</div>
        <input class="login-radio" type="radio" name="login-tab" id="tab-approver"${isAdmin ? '' : ' checked'}>
        <input class="login-radio" type="radio" name="login-tab" id="tab-admin"${isAdmin ? ' checked' : ''}>
        <div class="auth-tabs" role="tablist">
          <label class="auth-tab" for="tab-approver">审批人登录</label>
          <label class="auth-tab" for="tab-admin">管理员登录</label>
        </div>
        <div class="auth-panels">
          <div class="auth-panel panel-approver">
            ${isAdmin ? '' : error ? `<div class="msg msg-err">${icon('alert-circle')}<div>${esc(error)}</div></div>` : ''}
            <form method="post" action="/ui/login">
              <label class="field" for="u">审批人账号</label>
              <input class="input" id="u" type="text" name="username" autocomplete="username" placeholder="例如 bob" required${isAdmin ? '' : ' autofocus'}>
              <label class="field" for="p">口令</label>
              <input class="input" id="p" type="password" name="password" autocomplete="current-password" placeholder="••••••••" required>
              <div class="mt-4"><button class="btn btn-primary btn-lg btn-block">登录审批工作台 ${icon('arrow-right')}</button></div>
            </form>
          </div>
          <div class="auth-panel panel-admin">
            ${isAdmin && error ? `<div class="msg msg-err">${icon('alert-circle')}<div>${esc(error)}</div></div>` : ''}
            <form method="post" action="/ui/admin/login">
              <label class="field" for="t">管理令牌（AGENT_GATE_ADMIN_TOKEN）</label>
              <input class="input" id="t" type="password" name="token" autocomplete="off" placeholder="粘贴管理令牌" required${isAdmin ? ' autofocus' : ''}>
              <div class="mt-4"><button class="btn btn-primary btn-lg btn-block">${icon('settings')} 以管理员身份进入</button></div>
            </form>
          </div>
        </div>
      </div>
      <div class="foot">本地治理控制台 · HttpOnly Cookie 会话 · 所有成员动作写入只追加审计</div>
    </div>
  </section>
</div>
<script src="/ui/static/app.js"></script>
</body>
</html>`
}

export function pageAdminLogin({ error = '', version = '' } = {}) {
  return pageLogin({ error, tab: 'admin', version })
}

// ── 审批卡片（列表 / 首页共用）──────────────────────────────
function approvalCard(a, csrf, { compact = false } = {}) {
  const argsText = argsSummary(a.args)
  const pending = a.status === 'pending'
  const timer = pending
    ? `<span class="timer ${a.expiring_soon ? 'warn' : 'ok'}" data-countdown data-expires="${esc(a.expires_at)}" data-total="${esc(a.ttl_sec || 900)}">--:--</span>`
    : ''
  const bar = pending
    ? `<div class="timer-bar${a.expiring_soon ? ' warn' : ''}" data-expires="${esc(a.expires_at)}" data-total="${esc(a.ttl_sec || 900)}" style="width:120px"><span style="width:100%"></span></div>`
    : ''
  const tag = a.expiring_soon ? '<span class="badge b-amber"><span class="dot"></span>即将过期</span>' : ''
  const aiChip =
    a.approver_id === AI_APPROVER_ID
      ? '<span class="badge b-accent"><span class="dot"></span>AI 自动批准</span>'
      : a.approval_mode === 'ai'
        ? `<span class="badge b-amber"><span class="dot"></span>${a.status === 'pending' ? 'AI 转人工' : 'AI 审批'}</span>`
        : ''
  const title = `${esc(a.args && a.args.sql ? short(a.args.sql, 66) : short(argsText, 66))}`
  return `<div class="qcard${a.expiring_soon ? ' urgent' : ''}">
    <div class="qmain">
      <div class="qtitle"><a href="/ui/approvals/${esc(a.id)}">${title || '（无参数摘要）'}</a></div>
      <div class="qmeta">
        <span class="chip">${esc(a.id)}</span>
        <span class="chip">${esc(a.tool)}</span>
        <span class="chip">${esc(modeShort(a.execution_mode))}</span>
        ${a.plan && a.plan.ticket_ref ? `<span class="chip">${esc(a.plan.ticket_ref)}</span>` : ''}
        <span>${esc(relTime(a.created_at))}</span>
        ${aiChip}
        ${tag}
      </div>
      <div class="qcode">${esc(argsText || '（无参数）')}</div>
    </div>
    <div class="qside">
      ${statusBadge(a.status)}
      ${bar}
      ${pending ? timer : ''}
      <a class="btn btn-sm ${pending ? 'btn-primary' : ''}" href="/ui/approvals/${esc(a.id)}">${pending ? '去决策' : '查看'}</a>
    </div>
  </div>`
}

function expiryPopup(approvals, csrf, canReapply) {
  const soon = approvals.filter((r) => r.status === 'pending' && r.expiring_soon)
  const expired = approvals.filter((r) => r.status === 'expired')
  if (!soon.length && !expired.length) return ''
  const items = []
  for (const r of soon) {
    items.push(
      `<li>${icon('clock')} <b>${esc(r.id)}</b>（${esc(r.tool)}）将在 <span class="timer warn" data-countdown data-expires="${esc(r.expires_at)}" data-total="${esc(r.ttl_sec || 900)}">--:--</span> 后过期 · <a href="/ui/approvals/${esc(r.id)}">立即处理</a></li>`,
    )
  }
  for (const r of expired) {
    items.push(
      `<li>${icon('alert')} <b>${esc(r.id)}</b>（${esc(r.tool)}）已过期，作废不自动延期` +
        (canReapply ? ` ${form(`/ui/approvals/${r.id}/reapply`, '<button class="btn btn-sm btn-warn">一键重新申请</button>', { csrf })}` : '') +
        '</li>',
    )
  }
  return `<div class="popup" role="dialog" aria-label="过期提示"><h3>⏰ 过期提示</h3><ul>${items.join('')}</ul></div>`
}

// ── 安全态势总览（首页）────────────────────────────────────
export function pageDashboard({ data, user, csrf, flash = '', shell = {} }) {
  const { pending = [], feed = [], stats = {} } = data || {}
  const chainBad = (shell.chainProblems || []).length > 0
  const chainValue = chainBad ? '异常' : '健康'
  const statsCards = [
    {
      href: '/ui/approvals?status=pending',
      tone: stats.pending ? 'amber' : 'accent',
      hot: stats.pending > 0,
      icon: 'clock',
      label: '待我拍板',
      value: stats.pending ?? 0,
      live: 'pending',
      foot: stats.pending ? (shell.expiringCount ? `${shell.expiringCount} 单即将过期，请尽快处理` : '需要人工审批的高危变更') : '当前没有待审批事项',
    },
    {
      href: '/ui/audit?action=deny',
      tone: stats.denied > 0 ? 'red' : 'accent',
      icon: 'ban',
      label: '今日已拦截高危',
      value: stats.denied ?? 0,
      live: 'denied',
      foot: `累计拦截 ${stats.deniedTotal ?? 0} 次 · 红线调用被物理拦死`,
    },
    {
      href: '/ui/rollback',
      tone: 'green',
      icon: 'shield-check',
      label: '今日已闭环执行',
      value: stats.executed ?? 0,
      live: 'executed',
      foot: `累计 ${stats.executedTotal ?? 0} 次 · 预检→备份→执行→回读`,
    },
    {
      href: '/ui/audit',
      tone: chainBad ? 'red' : 'green',
      icon: chainBad ? 'alert' : 'shield-check',
      label: '审计链健康',
      value: chainValue,
      live: null,
      foot: chainBad ? `发现 ${(shell.chainProblems || []).length} 处异常，请立即排查` : `${shell.chainEvents ?? 0} 条事件 · 哈希链完整未被改动`,
    },
  ]

  const statHtml = statsCards
    .map(
      (s) => `<a class="card stat tone-${s.tone}${s.hot ? ' hot' : ''}" href="${s.href}">
      <div class="stat-top"><span class="stat-icon">${icon(s.icon)}</span>${esc(s.label)}</div>
      <div class="stat-value"${s.live ? ` data-live="${s.live}"` : ''}>${esc(s.value)}</div>
      <div class="stat-foot">${esc(s.foot)}</div>
    </a>`,
    )
    .join('')

  const queue = pending.length
    ? `<div class="queue">${pending.slice(0, 6).map((a) => approvalCard(a, csrf)).join('')}</div>`
    : emptyState('check-circle', '没有等待你拍板的变更', 'Agent 触发的 DML 会出现在这里；可以先试试下方「沙盒演练」')

  const feedHtml = feed.length
    ? `<div class="feed">${feed
        .map(
          (f) => `<div class="feed-item">
          <span class="feed-dot tone-${f.tone}">${icon(f.icon)}</span>
          <div class="feed-body">
            <div class="feed-line"><b>${esc(f.title)}</b></div>
            ${f.detail ? `<div class="feed-sub">${esc(f.detail)}</div>` : ''}
          </div>
          <span class="feed-time" title="${esc(f.time)}">${esc(relTime(f.time))}</span>
        </div>`,
        )
        .join('')}</div>`
    : emptyState('activity', '还没有安全动态', 'Agent 调用网关后，拦截、审批、执行都会实时出现在这里')

  const actionButtons = [
    ['deny', 'ban', '模拟一次高危拦截', '让 Agent 尝试 DROP TABLE，观察红线如何被拦住'],
    ['ask', 'clock', '模拟一次待审批变更', '生成一张真实的待审批单，走一遍 60 秒决策'],
  ]
    .map(
      ([action, ic, label, hint]) => `<div class="qcard" style="align-items:center">
        <span class="feed-dot tone-${action === 'deny' ? 'red' : 'amber'}">${icon(ic)}</span>
        <div class="qmain"><div class="qtitle">${esc(label)}</div><div class="feed-sub">${esc(hint)}</div></div>
        <div class="qside"><button type="button" class="btn btn-sm btn-primary" data-sandbox="${action}">演练</button></div>
      </div>`,
    )
    .join('')

  const body = `
  <div class="page-head">
    <div class="lead">
      <h1>安全态势总览</h1>
      <div class="sub">${shell.mode === 'dry-run' ? '当前处于 dry-run 观察期：命中规则只记审计、不拦截；确认无误后再切 enforce。' : '网关正在保护你的 Agent：红线调用被物理拦截，高危变更必须经过人工审批与服务端受控执行。'}</div>
    </div>
    <div class="row">
      <a class="btn" href="/ui/audit">${icon('activity')} 查看审计流</a>
      ${shell.admin ? `<a class="btn" href="/ui/policies">${icon('settings')} 策略与接入</a>` : ''}
    </div>
  </div>
  <div class="grid grid-4 mb-4">${statHtml}</div>
  <div class="grid grid-cockpit">
    <div>
      <div class="card flush">
        <div class="card-head"><h2>待处理队列</h2><span class="hint">${pending.length} 单等待人工拍板</span></div>
        <div class="card-pad">${queue}</div>
      </div>
      <div class="card">
        <div class="card-head"><h2>${icon('info')} 三步看懂这个控制台</h2></div>
        <div class="checklist">
          <div class="check pass"><span><b>① 看总览</b>：待审批、已拦截、已闭环、审计链健康，一眼知道系统现在在保护什么。</span></div>
          <div class="check pass"><span><b>② 做决策</b>：点开待审批单，看影响预览与要执行的命令，确认后点「批准」；<code>auto</code> 模式会由服务端受控执行并生成回执。</span></div>
          <div class="check pass"><span><b>③ 可追溯</b>：审计流按审批单串起完整故事；回滚页保留备份快照与人工回滚步骤，<b>系统不自动回滚</b>。</span></div>
        </div>
      </div>
    </div>
    <div class="card flush">
      <div class="card-head"><h2>实时安全动态</h2><a class="hint" href="/ui/audit">全部 →</a></div>
      <div class="card-pad">${feedHtml}</div>
    </div>
  </div>
  <div class="card flush">
    <div class="card-head"><h2>${icon('zap')} 沙盒演练</h2><span class="hint">不接触真实数据，只写审计与审批单，用来 10 秒看懂产品如何工作</span></div>
    <div class="card-pad"><div class="stack">${actionButtons}</div></div>
  </div>`
  return layout({ title: '总览', user, csrf, active: 'dashboard', body, flash, shell, page: 'dashboard' })
}

// ── 审批收件箱 ─────────────────────────────────────────────
export function pageApprovals({ approvals, user, csrf, canAdmin = false, flash = '', shell = {}, status = '' }) {
  const pendingCount = approvals.filter((a) => a.status === 'pending').length
  const filters = [
    ['', '全部', approvals.length],
    ['pending', '待审批', pendingCount],
    ['executed', '已执行', approvals.filter((a) => a.status === 'executed').length],
    ['rejected', '已拒绝', approvals.filter((a) => a.status === 'rejected').length],
    ['expired', '已过期', approvals.filter((a) => a.status === 'expired').length],
  ]
    .map(
      ([value, label, count]) =>
        `<a class="btn btn-sm ${status === value ? 'btn-primary' : 'btn-ghost'}" href="/ui/approvals${value ? `?status=${value}` : ''}">${esc(label)} <span class="muted">${count}</span></a>`,
    )
    .join('')

  const list = approvals.length
    ? `<div class="queue">${approvals.map((a) => approvalCard(a, csrf)).join('')}</div>`
    : emptyState('inbox', '暂无审批单', 'Agent 触发 ask 级操作（如带 WHERE 的 DML）后，审批单会出现在这里')

  const body = `
  ${expiryPopup(approvals, csrf, true)}
  <div class="page-head">
    <div class="lead">
      <h1>审批收件箱</h1>
      <div class="sub">每一单都绑定命令指纹与有效期；批准前请先打开详情看影响预览与将要执行的命令。</div>
    </div>
    <div class="row">${filters}</div>
  </div>
  ${canAdmin ? '<div class="msg msg-info">' + icon('info') + '<div>当前为管理员会话：如需审批，请用审批人账号登录。</div></div>' : ''}
  <div class="card flush">
    <div class="card-head"><h2>审批单</h2><span class="hint">共 ${approvals.length} 条</span></div>
    <div class="card-pad">${list}</div>
  </div>`
  return layout({ title: '审批收件箱', user, csrf, active: 'approvals', body, flash, shell, page: 'approvals' })
}

// ── 审批详情（决策驾驶舱）──────────────────────────────────
export function pageApprovalDetail({
  a,
  planText,
  receiptLinks = [],
  user,
  csrf,
  canAct = true,
  isOwner = false,
  canConfirm = true,
  flash = '',
  shell = {},
  agentName = '',
  executionMode = 'auto',
}) {
  const plan = planText && typeof planText === 'object' ? planText : a.plan || {}
  const pending = a.status === 'pending'
  const approved = a.status === 'approved'
  const dualWaiting = approved && a.execution_mode === 'dual' && !a.confirmed_by
  const sqlArg = a.args && typeof a.args.sql === 'string' ? a.args.sql : ''
  const cmd = primaryCommand(a.args, plan)
  const displayCmd = sqlArg || cmd
  const observed = plan.observed_hits !== undefined && plan.observed_hits !== null ? plan.observed_hits : null
  const expected = plan.expect_hits !== undefined && plan.expect_hits !== null && plan.expect_hits !== 'auto' ? plan.expect_hits : null
  const hitsMismatch = observed !== null && expected !== null && observed !== expected
  const agent = agentName || a.agent_id
  const aiApproved = a.approver_id === AI_APPROVER_ID
  const aiMode = a.approval_mode === 'ai'
  const aiFallback = aiMode && a.status === 'pending'
  const approverText = approverLabel(a.approver_id)

  // 生命周期步骤
  let steps
  if (pending) steps = [['done', '发起', agent], ['done', '预检通过', observed !== null ? `命中 ${observed}` : ''], ['active', aiFallback ? '等待人工审批' : '等待审批', aiFallback ? 'AI 未能自动批准' : a.expiring_soon ? '即将过期' : ''], ['', '备份与执行', modeShort(a.execution_mode)], ['', '回执闭环', '']]
  else if (a.status === 'expired') steps = [['done', '发起', agent], ['done', '预检通过', observed !== null ? `命中 ${observed}` : ''], ['error', '已过期', '不自动延期'], ['', '备份与执行', ''], ['', '回执闭环', '']]
  else if (a.status === 'rejected') steps = [['done', '发起', agent], ['done', '预检通过', observed !== null ? `命中 ${observed}` : ''], ['error', '已拒绝', approverText], ['', '备份与执行', ''], ['', '回执闭环', '']]
  else if (approved) steps = [['done', '发起', agent], ['done', '预检通过', observed !== null ? `命中 ${observed}` : ''], ['done', aiApproved ? 'AI 自动批准' : '已批准', approverText], ['active', dualWaiting ? '等待第二人确认' : '等待执行', modeShort(a.execution_mode)], ['', '回执闭环', '']]
  else if (a.status === 'executed') {
    const closed = !a.exec_error
    steps = [['done', '发起', agent], ['done', '预检通过', observed !== null ? `命中 ${observed}` : ''], ['done', aiApproved ? 'AI 自动批准' : '已批准', approverText], ['done', '备份与执行', a.executed_at ? fmtTime(a.executed_at) : ''], [closed ? 'done' : 'error', closed ? '回执闭环' : '执行未闭环', closed ? '' : '已留回执']]
  } else steps = [['active', '发起', agent], ['', '预检通过', ''], ['', '等待审批', ''], ['', '备份与执行', ''], ['', '回执闭环', '']]
  const stepper = `<div class="stepper">${steps
    .map(([cls, label, sub]) => `<div class="step ${cls}"><span class="node">${cls === 'done' ? icon('check') : cls === 'error' ? icon('x') : ''}</span><span class="st-label">${esc(label)}</span><span class="st-sub">${esc(sub || '')}</span></div>`)
    .join('')}</div>`

  // 右侧决策栏
  let decisionBody = ''
  let decisionFoot = ''
  if (pending) {
    decisionBody += `<div class="count-block ${a.expiring_soon ? 'warn' : ''}">
      <div class="c-top"><span class="c-label">剩余有效期</span><span class="timer ${a.expiring_soon ? 'warn' : 'ok'}" data-countdown data-expires="${esc(a.expires_at)}" data-total="${esc(a.ttl_sec || 900)}">--:--</span></div>
      <div class="timer-bar${a.expiring_soon ? ' warn' : ''}" data-expires="${esc(a.expires_at)}" data-total="${esc(a.ttl_sec || 900)}"><span style="width:100%"></span></div>
      <div class="small muted mt-2">${a.expiring_soon ? '即将过期：过期后自动作废，可一键重新申请（不自动延期）' : `有效期至 ${esc(fmtTime(a.expires_at))}；过期自动作废，不自动延期`}</div>
    </div>`
  } else if (a.status === 'expired') {
    decisionBody += `<div class="count-block danger"><div class="c-top"><span class="c-label">审批状态</span></div><div class="c-value">已过期</div><div class="small muted mt-2">过期作废，不自动延期；可重新申请生成新单。</div></div>`
  } else if (a.status === 'executed') {
    decisionBody += `<div class="count-block ${a.exec_error ? 'danger' : 'ok'}"><div class="c-top"><span class="c-label">执行结果</span></div><div class="c-value">${a.exec_error ? '未闭环' : '已闭环'}</div><div class="small muted mt-2">${a.exec_error ? esc(a.exec_error) : `执行时间 ${esc(fmtTime(a.executed_at))}`}</div></div>`
  } else if (approved) {
    decisionBody += `<div class="count-block ok"><div class="c-top"><span class="c-label">审批状态</span></div><div class="c-value">已批准</div><div class="small muted mt-2">${dualWaiting ? '等待第二位责任人确认' : '等待执行人触发受控执行'}</div></div>`
  }

  const checks = []
  checks.push(
    `<div class="check ${isOwner ? 'fail' : 'pass'}">${icon(isOwner ? 'alert-circle' : 'check-circle')}<span>${isOwner ? `<b>四眼原则未通过：</b>你是该 Agent 的责任人（${esc(agent)}），不能审批此单` : `<b>四眼原则通过：</b>审批人 ≠ Agent 责任人（${esc(agent)}）`}</span></div>`,
  )
  checks.push(
    `<div class="check ${observed !== null && !hitsMismatch ? 'pass' : hitsMismatch ? 'fail' : 'warn'}">${icon(hitsMismatch ? 'alert-circle' : 'check-circle')}<span>${hitsMismatch ? `<b>命中数与期望不符：</b>实际 ${observed} / 期望 ${expected}，禁止批准` : observed !== null ? `<b>命中数已锁定：</b>${observed} 行（执行时再次比对，防审批后数据漂移）` : '<b>未锁定命中数：</b>执行时会 fail-closed 拒绝'}</span></div>`,
  )
  checks.push(`<div class="check pass">${icon('check-circle')}<span><b>受控执行已就绪：</b>预检 → 备份 → 执行 → 回读；生产凭据只在服务端，Agent 零接触</span></div>`)
  checks.push(`<div class="check pass">${icon('check-circle')}<span><b>留证与回滚：</b>失败也出回执；系统不自动回滚，备份与回滚包可追溯</span></div>`)
  decisionBody += `<div><div class="section-label">安全自检</div><div class="checklist">${checks.join('')}</div></div>`
  if (aiMode) {
    const aiPass = aiApproved
    decisionBody += `<div class="msg ${aiPass ? 'msg-info' : 'msg-warn'} mb-0">${icon('shield')}<div><b>审批方式：AI 自动审批</b><br>${esc(a.ai_reason || (aiPass ? 'AI 审批官已自动批准' : 'AI 未能自动批准，已转人工'))}</div></div>`
  }

  if (pending && canAct) {
    if (isOwner) {
      decisionFoot = `<div class="msg msg-warn mb-0">${icon('alert')}<div>四眼原则：你是该 Agent 的责任人（${esc(agent)}），不能审批此单。请由其他责任人处理。</div></div>`
    } else {
      decisionFoot = `
        ${form(`/ui/approvals/${a.id}/approve`, `<button class="btn btn-success btn-lg btn-block">✓ 批准</button>`, { csrf, confirm: '确认批准该变更？批准后将按执行方式处理（auto 模式会立即由服务端执行）。' })}
        ${form(`/ui/approvals/${a.id}/reject`, `<button class="btn btn-danger btn-block">✗ 拒绝</button>`, { csrf, confirm: '确认拒绝该审批单？' })}`
    }
  } else if (pending && !canAct) {
    decisionFoot = `<div class="msg msg-info mb-0">${icon('info')}<div>当前为管理员会话：审批操作需要审批人账号登录。</div></div>`
  } else if (dualWaiting && canAct) {
    if (isOwner) {
      decisionFoot = `<div class="msg msg-warn mb-0">${icon('alert')}<div>四眼原则：你是该 Agent 的责任人，不能确认此单。</div></div>`
    } else if (!canConfirm) {
      decisionFoot = `<div class="msg msg-info mb-0">${icon('info')}<div>dual 模式要求确认人与审批人不是同一人；请另一位责任人登录后确认。</div></div>`
    } else {
      decisionFoot = form(`/ui/approvals/${a.id}/confirm`, `<button class="btn btn-success btn-lg btn-block">✓ 我已确认，生成执行令牌</button>`, {
        csrf,
        confirm: '确认后你将成为本次执行的第二责任人，并生成一次性执行令牌。继续？',
      })
    }
  } else if (a.status === 'expired') {
    decisionFoot = `${form(`/ui/approvals/${a.id}/reapply`, `<button class="btn btn-warn btn-block">${icon('refresh')} 一键重新申请</button>`, { csrf })}
      <div class="small muted">重新申请会重新跑预检并生成新单，不自动延期。</div>`
  } else if (approved && a.execution_mode === 'manual' && canAct) {
    decisionFoot = `<div class="msg msg-info mb-0">${icon('info')}<div>执行令牌只在批准时显示一次；若是你批准的单，请回到批准结果页点击「执行变更」。如已离开，可让责任人重新申请。</div></div>`
  } else if (a.status === 'rejected') {
    decisionFoot = `<div class="msg msg-err mb-0">${icon('x')}<div>该审批单已被拒绝，Agent 不会执行此变更。</div></div>`
  } else if (a.status === 'executed') {
    decisionFoot = `<a class="btn btn-block" href="/ui/rollback/${esc(a.id)}">${icon('history')} 查看回滚与快照</a>`
  }

  // 左栏：影响预览
  const impactTiles = `
    <div class="impact-row">
      <div class="impact-tile ${hitsMismatch ? 'bad' : ''}">
        <div class="k">命中 / 期望</div>
        <div class="v">${observed === null ? '—' : esc(observed)} <small>${expected === null ? '行（执行时按此锁定）' : `/ ${esc(expected)} 行`}</small></div>
      </div>
      <div class="impact-tile"><div class="k">影响范围</div><div class="v" style="font-size:14px">${esc(plan.scope || '—')}</div></div>
      <div class="impact-tile"><div class="k">外部工单</div><div class="v" style="font-size:14px">${esc(plan.ticket_ref || '—')}</div></div>
    </div>`

  const planMarkdown = typeof planText === 'string' ? planText : ''
  const detailsDrawer = `
  <details class="card-drawer">
    <summary>查看完整变更方案与技术明细</summary>
    <div class="drawer-body">
      <table class="kv"><tbody>
        <tr><th>工具参数</th><td><code>${esc(JSON.stringify(a.args || {}))}</code></td></tr>
        <tr><th>审批方式</th><td>${aiMode ? 'AI 自动审批（ai-approver）' : '人工审批'}${a.rule_id ? ` · 触发规则 ${esc(a.rule_id)}` : ''}</td></tr>
        <tr><th>命令指纹</th><td><code>${esc(a.command_sha256 || '')}</code></td></tr>
        <tr><th>预检命令</th><td><code>${esc((plan.precheck || []).join(' ') || '—')}</code></td></tr>
        <tr><th>预览命令</th><td><code>${esc((plan.preview || []).join(' ') || '—')}</code></td></tr>
        <tr><th>执行命令</th><td><code>${esc((plan.command || []).join(' ') || '—')}</code></td></tr>
        <tr><th>方案文件</th><td><code>${esc(a.plan_path || '—')}</code></td></tr>
      </tbody></table>
      ${planMarkdown ? `<div class="section-label mt-4">变更方案（Markdown）</div><pre>${esc(planMarkdown)}</pre>` : ''}
      <details class="raw mt-3"><summary>原始审批单记录</summary><div class="raw-body"><pre>${esc(JSON.stringify({ id: a.id, status: a.status, agent_id: a.agent_id, tool: a.tool, execution_mode: a.execution_mode, command_sha256: a.command_sha256, created_at: a.created_at, expires_at: a.expires_at, decided_at: a.decided_at, confirmed_by: a.confirmed_by, executed_at: a.executed_at }, null, 2))}</pre></div></details>
    </div>
  </details>`

  const receiptCard = receiptLinks.length
    ? `<div class="card"><div class="card-head"><h2>执行回执</h2></div>
        <div class="row">${receiptLinks.map((r) => `<a class="btn btn-primary" href="/ui/receipts/${esc(r)}" target="_blank" rel="noopener">${icon('file')} 打开 HTML 回执</a>`).join('')}
        <a class="btn" href="/ui/rollback/${esc(a.id)}">${icon('history')} 回滚与快照</a></div></div>`
    : ''

  const body = `
  <div class="breadcrumb"><a href="/ui/approvals">审批收件箱</a><span class="sep">/</span><span>${esc(a.id)}</span></div>
  <div class="cockpit-head">
    <div class="lead">
      <div class="cockpit-title">${esc(agent)} 申请执行 <span class="tool">${esc(a.tool)}</span>${pending ? '，等待人工拍板' : aiApproved ? '，AI 审批官已自动批准' : ''}</div>
      <div class="row" style="gap:8px">
        ${statusBadge(a.status)}
        <span class="chip">${esc(a.id)}</span>
        <span class="chip">${esc(modeLabel(a.execution_mode))}</span>
        ${aiMode ? `<span class="chip">审批方式 AI 自动</span>` : '<span class="chip">审批方式 人工</span>'}
        ${aiApproved ? `<span class="badge b-accent"><span class="dot"></span>AI 自动批准</span>` : aiFallback ? `<span class="badge b-amber"><span class="dot"></span>AI 转人工</span>` : ''}
        ${a.approver_id ? `<span class="chip">批准人 ${esc(approverText)}</span>` : ''}
        ${a.confirmed_by ? `<span class="chip">确认人 ${esc(approverLabel(a.confirmed_by))}</span>` : ''}
        <span class="muted small">创建于 ${esc(fmtTime(a.created_at))}</span>
      </div>
    </div>
  </div>
  ${stepper}
  ${a.status === 'pending' && a.expiring_soon ? `<div class="popup"><h3>⏰ 即将过期</h3>该审批单将在 <span class="timer warn" data-countdown data-expires="${esc(a.expires_at)}" data-total="${esc(a.ttl_sec || 900)}">--:--</span> 后过期；过期后需重新申请（不自动延期）。</div>` : ''}
  ${a.status === 'expired' ? '<div class="popup"><h3>⛔ 已过期</h3>该审批单已过期作废；可点击下方「一键重新申请」生成新单（不自动延期）。</div>' : ''}
  <div class="grid grid-cockpit">
    <div>
      <div class="card">
        <div class="card-head"><h2>影响预览</h2><span class="hint">只读预检，不修改数据与事实源</span></div>
        <div class="section-label">将要执行的命令 / SQL</div>
        ${renderCommandBlock(displayCmd)}
        ${impactTiles}
        <div class="mt-3"><div class="section-label">回滚方案</div><div class="small">${esc(plan.rollback || '—')}</div></div>
        <div class="mt-4">${detailsDrawer}</div>
      </div>
      ${receiptCard}
      ${a.status === 'executed' && !receiptLinks.length ? `<div class="card"><div class="card-head"><h2>执行回执</h2></div><div class="row"><a class="btn" href="/ui/rollback/${esc(a.id)}">${icon('history')} 查看回滚与快照</a></div></div>` : ''}
    </div>
    <aside class="decision" aria-label="审批决策">
      <div class="d-head"><h2>${icon('shield-check')} 决策</h2>${a.status === 'pending' ? '<span class="badge b-amber"><span class="dot"></span>待审批</span>' : ''}</div>
      <div class="d-body">${decisionBody}</div>
      <div class="d-foot">${decisionFoot}</div>
    </aside>
  </div>
  <p class="mt-4"><a href="/ui/approvals">← 返回审批收件箱</a></p>`
  return layout({ title: `审批单 ${a.id}`, user, csrf, active: 'approvals', body, flash, shell, page: 'approval-detail' })
}

// ── 动作结果页（批准 / 确认 / 执行）─────────────────────────
export function pageActionResult({ title, message, tone = 'ok', token = '', action = '', a, execution = '', user, csrf, shell = {}, flash = '' }) {
  let extra = ''
  if (token) {
    extra = `<div class="card">
      <div class="card-head"><h2>${icon('key')} 一次性执行令牌</h2></div>
      <div class="msg msg-warn">${icon('alert')}<div>执行令牌只显示这一次（受 TTL 与命令指纹约束）。请确认变更窗口后再点击执行；离开本页后令牌不可找回，需要重新申请。</div></div>
      <div class="code-wrap"><button type="button" class="copy-btn" data-copy="${esc(token)}">复制</button><pre>${esc(token)}</pre></div>
      <div class="mt-4">${form(action, `<input type="hidden" name="exec_token" value="${esc(token)}"><button class="btn btn-success btn-lg btn-block" data-confirm="确认执行该变更？该操作将由服务端受控执行并写入审计。">${icon('play')} 执行变更</button>`, { csrf })}</div>
    </div>`
  }
  if (execution) {
    const closed = execution.ok
    const receipt = execution.receiptPath ? String(execution.receiptPath).split('/').pop() : ''
    const html = execution.htmlReceiptPath ? String(execution.htmlReceiptPath).split('/').pop() : ''
    extra = `<div class="card">
      <div class="card-head"><h2>执行结果</h2><span class="badge ${closed ? 'b-green' : 'b-red'}"><span class="dot"></span>${closed ? '执行闭环' : '未闭环'}</span></div>
      <table class="kv"><tbody>
        <tr><th>执行状态</th><td><code>${esc(execution.status || (closed ? 'closed' : '—'))}</code>${closed ? ' · 已闭环' : ''}</td></tr>
        <tr><th>退出码</th><td>${esc(execution.exitCode)}</td></tr>
        <tr><th>说明</th><td>${esc(execution.message || '—')}</td></tr>
        <tr><th>回执文件</th><td><code>${esc(receipt || '—')}</code></td></tr>
        <tr><th>备份指纹</th><td><code>${esc((execution.backupSha256 || '').slice(0, 32) || '—')}${execution.backupSha256 ? '…' : ''}</code></td></tr>
      </tbody></table>
      <div class="row mt-4">
        ${html ? `<a class="btn btn-primary" href="/ui/receipts/${esc(html)}" target="_blank" rel="noopener">${icon('file')} 打开 HTML 回执</a>` : ''}
        <a class="btn" href="/ui/rollback/${esc(a)}">${icon('history')} 回滚与快照</a>
      </div>
      <p class="small muted mt-3">${esc(execution.rollback ? execution.rollback.note : '系统不自动回滚')}</p>
    </div>`
  }
  const ic = tone === 'err' ? 'alert-circle' : 'check-circle'
  const body = `
  <div class="page-head"><div class="lead"><h1>${esc(title)}</h1></div></div>
  <div class="msg msg-${esc(tone)}">${icon(ic)}<div>${esc(message)}</div></div>
  ${extra}
  <div class="row">
    <a class="btn btn-primary" href="/ui/approvals/${esc(a)}">查看审批单</a>
    <a class="btn" href="/ui/approvals">返回收件箱</a>
  </div>`
  return layout({ title, user, csrf, active: 'approvals', body, flash, shell, page: 'result' })
}

// ── 审计与时间线 ───────────────────────────────────────────
function rawEventDetails(event) {
  return `<details class="raw"><summary>原始事件 #${esc(event.seq)}</summary><div class="raw-body"><pre>${esc(JSON.stringify(event, null, 2))}</pre></div></details>`
}

function timelineItem(event, ctx, { showTime = true } = {}) {
  const h = humanizeEvent(event, ctx)
  return `<div class="tl-item tone-${h.tone}">
    <div class="tl-main"><span class="tl-title">${esc(h.title)}</span><span class="chip">${esc(h.action)}</span>${showTime ? `<span class="tl-time" title="${esc(h.time)}">${esc(relTime(h.time))}</span>` : ''}</div>
    ${h.detail ? `<div class="tl-detail">${esc(h.detail)}</div>` : ''}
    ${rawEventDetails(event)}
  </div>`
}

export function pageAudit({ events, chain, user, csrf, query = {}, view = 'timeline', approvals = {}, approvers = {}, shell = {}, flash = '' }) {
  const ctx = { approvals, approvers }
  const chainBad = chain.problems.length > 0
  const filters = [
    ['', '全部'],
    ['deny', '🔴 已拦截'],
    ['ask', '🟠 待审批'],
    ['execute_succeeded', '🟢 已闭环'],
    ['execute_failed', '⚠️ 异常'],
  ]
    .map(([value, label]) => `<a class="btn btn-sm ${query.action === value ? 'btn-primary' : 'btn-ghost'}" href="/ui/audit${value ? `?action=${value}` : ''}">${esc(label)}</a>`)
    .join('')

  const get = (k) => esc(query[k] || '')
  const searchForm = `<details class="card-drawer"><summary>${icon('search')} 高级检索（关键词 / 动作 / Agent / 规则 / 时间范围）</summary><div class="drawer-body">
    <form method="get" action="/ui/audit">
      ${query.view === 'table' ? '<input type="hidden" name="view" value="table">' : ''}
      <div class="grid grid-3">
        <div><label class="field">关键词（动作 / 工具 / 载荷）</label><input class="input" type="text" name="term" value="${get('term')}" placeholder="如 users / receipt"></div>
        <div><label class="field">动作（原始枚举）</label><input class="input" type="text" name="action" value="${get('action')}" placeholder="deny / ask / execute_succeeded"></div>
        <div><label class="field">Agent</label><input class="input" type="text" name="agent_id" value="${get('agent_id')}" placeholder="agent-claude-code"></div>
        <div><label class="field">规则</label><input class="input" type="text" name="rule_id" value="${get('rule_id')}" placeholder="G1 / G7"></div>
        <div><label class="field">起始时间（ISO 8601）</label><input class="input" type="text" name="since" value="${get('since')}" placeholder="2026-12-01T00:00:00+08:00"></div>
        <div><label class="field">结束时间（ISO 8601）</label><input class="input" type="text" name="until" value="${get('until')}"></div>
      </div>
      <div class="row mt-3"><button class="btn btn-primary">${icon('search')} 检索</button><a class="btn" href="/ui/audit">重置</a></div>
    </form>
  </div></details>`

  // 时间线：按审批单聚合故事
  let timelineHtml = ''
  if (view === 'timeline') {
    const NOISE_ACTIONS = new Set([
      'login', 'admin_login', 'login_failed', 'login_failed_ui', 'admin_login_failed_ui',
      'auth_fail', 'admin_auth_fail', 'receipt_viewed', 'audit_search', 'audit_verify',
    ])
    const groups = new Map()
    const singles = []
    const noise = []
    for (const e of events) {
      if (e.request_id) {
        if (!groups.has(e.request_id)) groups.set(e.request_id, [])
        groups.get(e.request_id).push(e)
      } else if (NOISE_ACTIONS.has(e.action)) noise.push(e)
      else singles.push(e)
    }
    const stories = [...groups.entries()].map(([requestId, list]) => {
      const ordered = list.slice().sort((x, y) => x.seq - y.seq)
      const approval = approvals[requestId] || null
      const agentEvent = ordered.find((e) => e.agent_id && e.agent_id !== 'gateway') || ordered[ordered.length - 1]
      const lastEvent = ordered[ordered.length - 1]
      return {
        kind: 'story',
        requestId,
        events: ordered,
        approval,
        agentId: agentEvent ? agentEvent.agent_id : '',
        lastSeq: Math.max(...ordered.map((e) => e.seq)),
        lastTs: lastEvent ? lastEvent.ts : '',
      }
    })
    for (const e of singles) {
      stories.push({ kind: 'single', event: e, lastSeq: e.seq, lastTs: e.ts })
    }
    stories.sort((x, y) => y.lastSeq - x.lastSeq)
    if (noise.length) {
      const maxSeq = Math.max(...noise.map((e) => e.seq))
      stories.push({ kind: 'noise', events: noise.slice().sort((a, b) => b.seq - a.seq), lastSeq: maxSeq, lastTs: noise[0].ts })
    }
    if (!stories.length) {
      timelineHtml = emptyState('activity', '没有匹配的审计事件', '调整筛选条件或等 Agent 产生新的调用')
    } else {
      timelineHtml = stories
        .map((story) => {
          if (story.kind === 'noise') {
            return `<details class="card-drawer">
              <summary>${icon('key')} 系统与登录活动（${story.events.length} 条）</summary>
              <div class="drawer-body"><div class="tl" style="padding-left:22px">${story.events.map((e) => timelineItem(e, ctx)).join('')}</div></div>
            </details>`
          }
          if (story.kind === 'single') {
            const h = humanizeEvent(story.event, ctx)
            return `<div class="story"><div class="story-body"><div class="tl" style="padding-left:22px">${timelineItem(story.event, ctx)}</div></div></div>`
          }
          const ap = story.approval
          const title = ap ? `${ap.tool} · ${argsSummary(ap.args)}` : `审批单 ${story.requestId}`
          const status = ap ? statusBadge(ap.status) : ''
          return `<div class="story">
            <div class="story-head">
              <span class="story-title"><a href="/ui/approvals/${esc(story.requestId)}">${esc(title)}</a></span>
              <span class="chip">${esc(story.requestId)}</span>
              ${status}
              <span class="tl-time">${esc(fmtTime(story.lastTs))}</span>
            </div>
            <div class="story-body"><div class="tl">${story.events.map((e) => timelineItem(e, ctx)).join('')}</div></div>
          </div>`
        })
        .join('')
    }
  } else {
    const rows = events
      .map((e) => {
        const h = humanizeEvent(e, ctx)
        const req = e.request_id ? `<a href="/ui/approvals/${esc(e.request_id)}"><code>${esc(e.request_id)}</code></a>` : '—'
        return `<tr>
          <td>${esc(e.seq)}</td>
          <td class="nowrap"><code>${esc(fmtTime(e.ts))}</code></td>
          <td>${esc(e.agent_id)}</td>
          <td>${esc(e.actor_id || '—')}</td>
          <td><span class="badge b-${h.tone === 'red' ? 'red' : h.tone === 'amber' ? 'amber' : h.tone === 'green' ? 'green' : 'gray'}">${esc(e.action)}</span></td>
          <td>${esc(e.tool || '—')}</td>
          <td>${esc(e.rule_id || '—')}</td>
          <td>${req}</td>
          <td><span class="muted">${esc(short(h.title, 46))}</span></td>
        </tr>`
      })
      .join('')
    timelineHtml = `<div class="table-wrap"><table class="tbl">
      <thead><tr><th>序号</th><th>时间</th><th>Agent</th><th>操作人</th><th>动作</th><th>工具</th><th>规则</th><th>审批单</th><th>摘要</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="9" class="muted">没有匹配的事件</td></tr>'}</tbody>
    </table></div>`
  }

  const viewSwitch = `<div class="row">
    <a class="btn btn-sm ${view === 'timeline' ? 'btn-primary' : 'btn-ghost'}" href="/ui/audit?view=timeline${query.action ? `&action=${esc(query.action)}` : ''}">${icon('activity')} 时间线</a>
    <a class="btn btn-sm ${view === 'table' ? 'btn-primary' : 'btn-ghost'}" href="/ui/audit?view=table${query.action ? `&action=${esc(query.action)}` : ''}">${icon('grid')} 原始表</a>
  </div>`

  const body = `
  <div class="page-head">
    <div class="lead">
      <h1>审计与时间线</h1>
      <div class="sub">每一笔变更的完整故事：谁发起 → 被拦还是待批 → 谁批准 → 执行结果。事件只追加、哈希链可校验。</div>
    </div>
    <div class="row">${viewSwitch}</div>
  </div>
  <div class="card">
    <div class="card-head">
      <h2>哈希链校验</h2>
      ${chainBad ? `<span class="badge b-red"><span class="dot"></span>发现 ${chain.problems.length} 处问题</span>` : '<span class="badge b-green"><span class="dot"></span>哈希链健康</span>'}
    </div>
    <div class="grid grid-3">
      <div class="impact-tile"><div class="k">事件总数</div><div class="v">${esc(chain.events)}</div></div>
      <div class="impact-tile"><div class="k">结论</div><div class="v" style="font-size:14px">${chainBad ? '发现问题，请排查' : '完整：未发现改行、删行或重排'}</div></div>
      <div class="impact-tile"><div class="k">链尾摘要</div><div class="v" style="font-size:11px;font-family:var(--font-mono);word-break:break-all">${esc(chain.tail || '—')}</div></div>
    </div>
    ${chainBad ? `<div class="msg msg-err mt-3">${icon('alert')}<div><b>哈希链校验未通过：</b><ul style="margin:6px 0 0 18px">${chain.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div></div>` : ''}
  </div>
  <div class="card">
    <div class="card-head"><h2>筛选</h2><div class="row">${filters}</div></div>
    ${searchForm}
  </div>
  ${timelineHtml}`
  return layout({ title: '审计与时间线', user, csrf, active: 'audit', body, flash, shell, page: 'audit' })
}

// ── 回滚与快照 ─────────────────────────────────────────────
export function pageRollbackList({ rows, user, csrf, shell = {}, flash = '' }) {
  const list = rows.length
    ? rows
        .map(
          (r) => `<a class="qcard" href="/ui/rollback/${esc(r.id)}" style="text-decoration:none;color:inherit">
          <span class="feed-dot tone-${r.exec_error ? 'red' : 'green'}">${icon(r.exec_error ? 'alert' : 'shield-check')}</span>
          <div class="qmain">
            <div class="qtitle">${esc(r.tool)} · ${esc(argsSummary(parseJson(r.arguments_json, {})) || r.id)}</div>
            <div class="qmeta">
              <span class="chip">${esc(r.id)}</span>
              <span class="chip">${esc(modeShort(r.execution_mode))}</span>
              <span>执行于 ${esc(fmtTime(r.executed_at))}</span>
              <span>备份 ${r.backups} 份 · 回执 ${r.receipts} 份</span>
              ${r.exec_error ? '<span class="badge b-red"><span class="dot"></span>执行未闭环</span>' : '<span class="badge b-green"><span class="dot"></span>已闭环</span>'}
            </div>
          </div>
          <div class="qside"><span class="btn btn-sm">查看回滚包 →</span></div>
        </a>`,
        )
        .join('')
    : emptyState('history', '还没有已执行的变更', '高危变更经审批并由服务端受控执行后，备份快照与回执版本会出现在这里')

  const body = `
  <div class="page-head">
    <div class="lead">
      <h1>回滚与快照</h1>
      <div class="sub">每次受控执行都会留存备份快照与回执版本；回滚由人确认后人工执行，系统绝不自动回滚。</div>
    </div>
  </div>
  <div class="msg msg-warn">${icon('alert')}<div><b>系统不自动回滚</b>：回滚是人的决定。这里提供备份版本、回滚步骤与命令模板；回滚完成后请登记留痕。</div></div>
  <div class="card flush">
    <div class="card-head"><h2>已执行变更</h2><span class="hint">${rows.length} 条</span></div>
    <div class="card-pad"><div class="queue">${list}</div></div>
  </div>`
  return layout({ title: '回滚与快照', user, csrf, active: 'rollback', body, flash, shell, page: 'rollback' })
}

export function pageRollbackDetail({ pkg, user, csrf, flash = '', shell = {} }) {
  const backups = (pkg.backup_versions || [])
    .map(
      (b) => `<tr>
      <td><code>${esc(b.path)}</code></td>
      <td><div class="row" style="gap:4px"><code>${esc(short(b.sha256, 16))}…</code><button type="button" class="btn btn-sm btn-ghost" data-copy="${esc(b.sha256)}">复制</button></div></td>
      <td class="nowrap">${esc(b.bytes)} B</td>
      <td class="nowrap"><code>${esc(fmtTime(b.created_at))}</code></td>
      <td>${esc(b.created_by || '—')}</td>
    </tr>`,
    )
    .join('')
  const receipts = (pkg.receipt_versions || [])
    .map(
      (r) => `<tr>
      <td><code>${esc((r.md_path || '').split('/').pop() || '—')}</code></td>
      <td><code>${esc((r.html_path || '').split('/').pop() || '—')}</code>${r.html_path ? ` <a class="btn btn-sm btn-primary" href="/ui/receipts/${esc(r.html_path.split('/').pop())}" target="_blank" rel="noopener">${icon('external')} 打开</a>` : ''}</td>
      <td><span class="badge ${r.exit_code === 0 ? 'b-green' : 'b-red'}"><span class="dot"></span>${esc(r.status || '—')}</span></td>
      <td>${esc(r.exit_code)}</td>
      <td class="nowrap"><code>${esc(fmtTime(r.created_at))}</code></td>
    </tr>`,
    )
    .join('')
  const tpl = (pkg.rollback && pkg.rollback.command_template ? pkg.rollback.command_template : []).join('\n')
  const steps = [
    ['校验备份指纹', '确认备份文件 sha256 与下方快照一致，防止用错版本'],
    ['按回滚说明人工还原', esc(pkg.rollback && pkg.rollback.text ? pkg.rollback.text : '（审批单未提供回滚说明）')],
    ['复核数据', '重跑预检，确认命中数回到变更前'],
    ['登记回滚留痕', '在下方填写回滚备注与使用的备份路径，写入只追加审计'],
  ]
    .map(
      ([title, desc], i) => `<div class="tl-item ${i === 0 ? 'tone-blue' : 'tone-amber'}">
        <div class="tl-main"><span class="tl-title">${i + 1}. ${esc(title)}</span></div>
        <div class="tl-detail">${i === 1 ? desc : esc(desc)}</div>
      </div>`,
    )
    .join('')

  const body = `
  <div class="breadcrumb"><a href="/ui/rollback">回滚与快照</a><span class="sep">/</span><span>${esc(pkg.request_id)}</span></div>
  <div class="page-head">
    <div class="lead">
      <h1>回滚包 · <span class="mono" style="font-size:15px">${esc(pkg.request_id)}</span></h1>
      <div class="sub">${esc(pkg.tool)} · 状态 ${esc(statusLabel(pkg.status))} · ${esc(modeLabel(pkg.execution_mode))}</div>
    </div>
    <div class="row">
      <a class="btn" href="/ui/approvals/${esc(pkg.request_id)}">${icon('back')} 查看审批单</a>
      <a class="btn btn-primary" href="/ui/rollback/${esc(pkg.request_id)}/package?confirm=yes" data-confirm="回滚包包含备份路径与回滚命令模板；确认下载？">${icon('download')} 下载回滚包（需二次确认）</a>
    </div>
  </div>
  <div class="msg msg-warn">${icon('alert')}<div><b>系统不自动回滚。</b>回滚是人的决定：回滚动作由人确认后人工执行，完成后请在右侧登记回滚留痕。</div></div>
  <div class="grid grid-cockpit">
    <div>
      <div class="card">
        <div class="card-head"><h2>备份版本</h2><span class="hint">共 ${(pkg.backup_versions || []).length} 份，人工回滚前请核对 sha256</span></div>
        <div class="table-wrap"><table class="tbl">
          <thead><tr><th>备份路径</th><th>SHA-256</th><th>大小</th><th>生成时间</th><th>执行人</th></tr></thead>
          <tbody>${backups || '<tr><td colspan="5" class="muted">暂无备份版本</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>回执版本</h2><span class="hint">共 ${(pkg.receipt_versions || []).length} 份，可直接打开单文件 HTML 回执</span></div>
        <div class="table-wrap"><table class="tbl">
          <thead><tr><th>Markdown</th><th>HTML 回执</th><th>状态</th><th>退出码</th><th>时间</th></tr></thead>
          <tbody>${receipts || '<tr><td colspan="5" class="muted">暂无回执版本</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>回滚命令模板</h2><span class="hint">人工执行，系统不代跑</span></div>
        <div class="code-wrap"><button type="button" class="copy-btn" data-copy="${esc(tpl)}">复制</button><pre>${esc(tpl || '（无回滚命令模板）')}</pre></div>
      </div>
    </div>
    <aside class="decision" aria-label="人工回滚指引">
      <div class="d-head"><h2>${icon('history')} 人工回滚指引</h2><span class="badge b-amber"><span class="dot"></span>不自动回滚</span></div>
      <div class="d-body">
        <div class="tl" style="padding-left:22px">${steps}</div>
        <table class="kv"><tbody>
          <tr><th>批准人</th><td>${esc(pkg.approver_id || '—')}</td></tr>
          <tr><th>确认人</th><td>${esc(pkg.confirmed_by || '—')}</td></tr>
          <tr><th>执行时间</th><td><code>${esc(fmtTime(pkg.executed_at))}</code></td></tr>
          <tr><th>备份路径</th><td><code>${esc((pkg.rollback && pkg.rollback.backup_path) || '—')}</code></td></tr>
        </tbody></table>
      </div>
      <div class="d-foot">
        ${form(
          `/ui/rollback/${pkg.request_id}/ack`,
          `<label class="field" for="ack-note">回滚备注（做了什么、结果如何）</label>
           <textarea class="input" id="ack-note" name="note" placeholder="例：已按备份还原 2 行，回读一致"></textarea>
           <label class="field" for="ack-path">使用的备份路径</label>
           <input class="input" id="ack-path" type="text" name="backup_path" value="${esc((pkg.rollback && pkg.rollback.backup_path) || '')}">
           <div class="mt-3">${`<button class="btn btn-warn btn-block" data-confirm="确认已人工完成回滚并记录留痕？">${icon('check')} 记录回滚留痕</button>`}</div>`,
          { csrf },
        )}
      </div>
    </aside>
  </div>
  <p class="mt-4"><a href="/ui/rollback">← 返回回滚列表</a></p>`
  return layout({ title: `回滚包 ${pkg.request_id}`, user, csrf, active: 'rollback', body, flash, shell, page: 'rollback-detail' })
}

// ── 策略与接入 ─────────────────────────────────────────────
export function pagePolicies({ state, stats, agents, tools, user, csrf, flash = '', shell = {}, mcpEndpoint = '', createdToken = '', createdAgentId = '', autoApprove = { configured: false } }) {
  const modeBadge = state.mode === 'enforce'
    ? '<span class="badge b-green"><span class="dot"></span>enforce（执行拦截）</span>'
    : '<span class="badge b-amber"><span class="dot"></span>dry-run（只记不拦）</span>'

  const tokenBox = createdToken
    ? `<div class="token-box">
        <div class="t-title">${icon('key')} 新 Agent 令牌已生成</div>
        <p class="mb-2">令牌（只显示一次，请立即保存）：${esc(createdToken)}</p>
        <div class="row">
          <button type="button" class="btn btn-sm btn-primary" data-copy="${esc(createdToken)}">${icon('copy')} 复制令牌</button>
          ${createdAgentId ? `<span class="chip">Agent ${esc(createdAgentId)}</span>` : ''}
        </div>
        <div class="section-label mt-4">MCP 接入配置（复制到客户端）</div>
        <div class="code-wrap"><button type="button" class="copy-btn" data-copy="${esc(mcpConfig(mcpEndpoint, createdToken))}">复制</button><pre>${esc(mcpConfig(mcpEndpoint, createdToken))}</pre></div>
      </div>`
    : ''

  const agentRows = agents
    .map(
      (a) => `<tr>
      <td><code>${esc(a.id)}</code></td><td>${esc(a.name)}</td><td>${esc(a.owner_id)}</td>
      <td>${a.status === 'active' ? '<span class="badge b-green"><span class="dot"></span>active</span>' : '<span class="badge b-gray"><span class="dot"></span>disabled</span>'}</td>
      <td>${form(`/ui/agents/${a.id}/toggle`, `<button class="btn btn-sm ${a.status === 'active' ? 'btn-danger' : ''}">${a.status === 'active' ? '停用' : '启用'}</button>`, { csrf })}</td>
    </tr>`,
    )
    .join('')

  const toolRows = tools
    .map(
      (t) => `<tr>
      <td><code>${esc(t.tool)}</code></td>
      <td>${form(
        `/ui/tools/${encodeURIComponent(t.tool)}`,
        `<div class="row" style="gap:6px">
          <select class="input" name="approval_mode" style="width:auto;height:30px" title="审批方式">
            <option value="human"${t.approval_mode !== 'ai' ? ' selected' : ''}>👤 人工审批</option>
            <option value="ai"${t.approval_mode === 'ai' ? ' selected' : ''}>🤖 AI 自动审批</option>
          </select>
          <select class="input" name="execution_mode" style="width:auto;height:30px" title="执行方式">
            <option value="auto"${t.execution_mode === 'auto' ? ' selected' : ''}>auto · 批准即执行</option>
            <option value="manual"${t.execution_mode === 'manual' ? ' selected' : ''}>manual · 手动触发</option>
            <option value="dual"${t.execution_mode === 'dual' ? ' selected' : ''}>dual · 双人确认</option>
          </select>
          <input class="input" type="number" name="ttl_sec" value="${esc(t.ttl_sec)}" min="30" step="30" style="width:96px;height:30px">
          <span class="small muted">秒</span>
          <button class="btn btn-sm">保存</button>
        </div>`,
        { csrf },
      )}</td>
    </tr>`,
    )
    .join('')

  const ruleRows = RULES_OVERVIEW.map(
    ([id, action, title, desc]) =>
      `<tr><td><code>${id}</code></td><td><span class="badge ${action === 'deny' ? 'b-red' : 'b-amber'}"><span class="dot"></span>${action === 'deny' ? '拒绝' : '需审批'}</span></td><td>${esc(title)}</td><td class="muted">${esc(desc)}</td></tr>`,
  ).join('')

  const switchBtn = state.mode === 'enforce'
    ? form('/ui/policies/mode', '<input type="hidden" name="mode" value="dry-run"><button class="btn">切到 dry-run（仅观察）</button>', { csrf, confirm: '切到 dry-run 后命中规则只记审计、不拦截。确认？' })
    : `<a class="btn btn-primary" href="/ui/policies/mode?to=enforce">${icon('shield-check')} 切到 enforce（需二次确认）</a>`

  const body = `
  <div class="page-head">
    <div class="lead">
      <h1>策略与接入</h1>
      <div class="sub">控制网关的拦截强度、规则名单、Agent 令牌与工具执行方式；接入向导可直接复制 MCP 配置。</div>
    </div>
  </div>
  ${tokenBox}
  ${state.envOverride ? `<div class="msg msg-info">${icon('info')}<div>当前策略模式由环境变量 <code>AGENT_GATE_POLICY_MODE</code> 固定，控制台不可切换。</div></div>` : ''}
  <div class="grid grid-2">
    <div class="card">
      <div class="card-head"><h2>${icon('shield-check')} 策略模式</h2>${modeBadge}</div>
      <table class="kv"><tbody>
        <tr><th>当前模式</th><td>${state.mode === 'enforce' ? 'enforce —— 命中规则会真正拦截' : 'dry-run —— 命中规则只记审计、仍然放行'}</td></tr>
        <tr><th>阶段</th><td>${esc(state.phase || 'normal')}</td></tr>
        <tr><th>近 7 天「本会拦截」</th><td>dry-run 观察统计：本会拦截 deny <b>${stats.deny}</b> 次，ask <b>${stats.ask}</b> 次（共记录 ${stats.total} 次 dry-run 放行）</td></tr>
      </tbody></table>
      <div class="row mt-4">${switchBtn}</div>
      <p class="small muted mt-2">切到 enforce 前请确认「本会拦截」中没有明显误伤；切换需要二次确认。</p>
    </div>
    <div class="card">
      <div class="card-head"><h2>${icon('terminal')} Agent 接入向导</h2><span class="hint">MCP 端点</span></div>
      <div class="code-wrap"><button type="button" class="copy-btn" data-copy="${esc(mcpEndpoint)}">复制</button><pre>${esc(mcpEndpoint || '（未知端点）')}</pre></div>
      <div class="section-label mt-4">1. 在下方新增 Agent 并保存令牌</div>
      <p class="small muted">令牌只在保存后显示一次；系统只保存 sha256。停用 Agent 会立即让其令牌失效。</p>
      <div class="section-label mt-3">2. 把配置粘贴到 MCP 客户端（Claude Code / Cursor / DSH）</div>
      <div class="code-wrap"><button type="button" class="copy-btn" data-copy="${esc(mcpConfig(mcpEndpoint, '<agent-token>'))}">复制</button><pre>${esc(mcpConfig(mcpEndpoint, '<agent-token>'))}</pre></div>
    </div>
  </div>

  <div class="card">
    <div class="card-head"><h2>Agent 与令牌</h2><span class="hint">${agents.length} 个 Agent</span></div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>Agent</th><th>名称</th><th>责任人（owner_id）</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${agentRows || '<tr><td colspan="5" class="muted">暂无 Agent</td></tr>'}</tbody>
    </table></div>
    <div class="section-label mt-4">新增 / 重置 Agent</div>
    ${form(
      '/ui/agents',
      `<div class="grid grid-4">
        <div><label class="field">Agent ID</label><input class="input" type="text" name="id" required placeholder="agent-claude-code"></div>
        <div><label class="field">显示名称</label><input class="input" type="text" name="name" placeholder="claude-code"></div>
        <div><label class="field">责任人 owner_id</label><input class="input" type="text" name="owner_id" required placeholder="user:alice"></div>
        <div><label class="field">令牌（留空自动生成）</label><input class="input" type="text" name="token" placeholder="自动生成"></div>
      </div>
      <div class="row mt-3"><button class="btn btn-primary">${icon('plus')} 保存 Agent 并生成令牌</button><span class="small muted">同一 ID 再次保存即重置令牌</span></div>`,
      { csrf },
    )}
  </div>

  <div class="grid grid-2">
    <div class="card">
      <div class="card-head"><h2>${icon('terminal')} 出网白名单</h2><span class="hint">allow-hosts.txt</span></div>
      ${form(
        '/ui/policies/lists',
        `<label class="field">一行一个主机 token（空 = 拦住所有出网）</label>
         <textarea class="input" name="allow_hosts" placeholder="api.example.com">${esc((state.allowHosts || []).join('\n'))}</textarea>
         <input type="hidden" name="kind" value="hosts">
         <div class="mt-3"><button class="btn">保存白名单</button></div>`,
        { csrf },
      )}
    </div>
    <div class="card">
      <div class="card-head"><h2>${icon('lock')} 受保护目录</h2><span class="hint">protected-paths.json</span></div>
      ${form(
        '/ui/policies/lists',
        `<label class="field">protect：只读目录（一行一个）</label>
         <textarea class="input" name="protect" placeholder="data/business">${esc((state.protectedPaths || []).join('\n'))}</textarea>
         <label class="field">allow：放行的子路径（一行一个）</label>
         <textarea class="input" name="allow" placeholder="data/business/inbox" style="min-height:64px">${esc((state.protectedAllow || []).join('\n'))}</textarea>
         <input type="hidden" name="kind" value="paths">
         <div class="mt-3"><button class="btn">保存保护目录</button></div>`,
        { csrf },
      )}
    </div>
  </div>

  <div class="card">
    <div class="card-head"><h2>${icon('shield')} 审批方式与 AI 审批官</h2><span class="hint">按工具配置：人工审批 / AI 自动审批</span></div>
    <div class="grid grid-2">
      <div>
        <div class="checklist">
          <div class="check pass">${icon('check-circle')}<span><b>人工审批（默认）</b>：审批单进入收件箱，由审批人按四眼原则批准/拒绝；批准后按执行方式（auto/manual/dual）落地。</span></div>
          <div class="check pass">${icon('check-circle')}<span><b>AI 自动审批</b>：由「AI 审批官」按下方条件判定——<b>全部满足才自动批准</b>并走与人工完全相同的受控执行链路；任一不满足即 <b>fail-closed 转人工</b>（AI 不自动拒绝）。</span></div>
          <div class="check pass">${icon('check-circle')}<span><b>可审计</b>：AI 审批官署名固定为 <code>ai-approver</code>，每次自动批准 / 转人工的判定与理由都写入只追加审计。</span></div>
        </div>
      </div>
      <div>
        <div class="section-label">AI 自动审批条件（tools.json → auto_approve）</div>
        ${
          autoApprove.configured
            ? `<table class="kv"><tbody>
                <tr><th>命中数上限</th><td>observed_hits ≤ <b>${esc(autoApprove.maxHits)}</b> 行</td></tr>
                <tr><th>允许影响范围</th><td>${esc((autoApprove.scopes || []).join(' / '))}</td></tr>
                <tr><th>允许触发规则</th><td>${esc((autoApprove.rules || []).join(' / '))}</td></tr>
                <tr><th>执行方式前提</th><td>仅 <code>auto</code>（批准即执行）；manual / dual 一律转人工</td></tr>
                <tr><th>不满足时</th><td>自动转人工审批（不自动拒绝）</td></tr>
              </tbody></table>`
            : `<div class="msg msg-warn mb-0">${icon('alert')}<div>未配置 <code>auto_approve</code>：即使把工具设为 AI 自动审批，也会 <b>fail-closed 转人工</b>。请在 <code>config/tools.json</code> 顶层补充 <code>auto_approve: { max_hits, scopes, rules }</code>。</div></div>`
        }
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-head"><h2>${icon('sliders')} 工具策略</h2><span class="hint">按工具配置审批方式、执行方式与有效期</span></div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>工具</th><th>审批方式 / 执行方式 / TTL</th></tr></thead>
      <tbody>${toolRows || '<tr><td colspan="2" class="muted">暂无登记工具</td></tr>'}</tbody>
    </table></div>
  </div>

  <div class="card">
    <div class="card-head"><h2>${icon('shield')} 内置防护规则</h2><span class="hint">来自 guardrail-kit ${esc(shell.kitVersion || '')}</span></div>
    <div class="table-wrap"><table class="tbl">
      <thead><tr><th>编号</th><th>动作</th><th>规则</th><th>说明</th></tr></thead>
      <tbody>${ruleRows}</tbody>
    </table></div>
  </div>`
  return layout({ title: '策略与接入', user, csrf, active: 'policies', body, flash, shell, page: 'policies' })
}

function mcpConfig(endpoint, token) {
  return JSON.stringify(
    {
      mcpServers: {
        'agent-gate': {
          url: endpoint || 'http://127.0.0.1:8787/mcp',
          headers: { Authorization: `Bearer ${token || '<agent-token>'}` },
        },
      },
    },
    null,
    2,
  )
}

export function pageModeConfirm({ state, stats, target, user, csrf, shell = {} }) {
  const body = `
  <div class="breadcrumb"><a href="/ui/policies">策略与接入</a><span class="sep">/</span><span>确认切换</span></div>
  <div class="page-head">
    <div class="lead">
      <h1>确认切换策略模式：${esc(state.mode)} → ${esc(target)}</h1>
      <div class="sub">切到 enforce 后，命中规则将真正拦截；请先确认下面的「本会拦截」里没有明显误伤。</div>
    </div>
  </div>
  <div class="grid grid-2">
    <div class="card">
      <div class="card-head"><h2>近 7 天 dry-run 观察统计</h2></div>
      <div class="impact-row">
        <div class="impact-tile"><div class="k">本会拦截（deny）</div><div class="v">${esc(stats.deny)} <small>次</small></div></div>
        <div class="impact-tile"><div class="k">本会询问（ask）</div><div class="v">${esc(stats.ask)} <small>次</small></div></div>
        <div class="impact-tile"><div class="k">dry-run 放行总数</div><div class="v">${esc(stats.total)} <small>次</small></div></div>
      </div>
      <div class="msg msg-warn mt-3">${icon('alert')}<div>切到 enforce 后，上述「本会拦截」的调用将被<b>真正拦死</b>。确认没有误伤后再继续。</div></div>
      ${form('/ui/policies/mode', `<input type="hidden" name="mode" value="${esc(target)}"><input type="hidden" name="confirm" value="1"><button class="btn btn-primary btn-lg" data-confirm="确认切换到 ${esc(target)}？">${icon('shield-check')} 确认切换到 ${esc(target)}</button>`, { csrf })}
      <a class="btn btn-ghost mt-2" href="/ui/policies">← 返回策略页</a>
    </div>
    <div class="card">
      <div class="card-head"><h2>切换后会怎样</h2></div>
      <div class="checklist">
        <div class="check pass">${icon('check-circle')}<span><b>deny 规则</b>：调用直接拦截，不执行、不建审批单，返回可行动的下一步</span></div>
        <div class="check pass">${icon('check-circle')}<span><b>ask 规则</b>：生成审批单与影响预览，等待人工批准</span></div>
        <div class="check pass">${icon('check-circle')}<span><b>allow 规则</b>：零摩擦转发下游工具并写审计</span></div>
        <div class="check pass">${icon('check-circle')}<span><b>可随时回退</b>：之后仍可在本页切回 dry-run 观察</span></div>
      </div>
    </div>
  </div>`
  return layout({ title: '确认切换模式', user, csrf, active: 'policies', body, shell, page: 'mode-confirm' })
}

// ── 错误页 ────────────────────────────────────────────────
export function pageError({ status = 400, message = '请求无法处理' }) {
  const title = status === 403 ? '没有权限' : status === 404 ? '页面不存在' : status === 401 ? '需要登录' : '请求无法处理'
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · agent-gate</title>
<link rel="manifest" href="/ui/manifest.webmanifest">
<meta name="theme-color" content="#0B0D11">
<link rel="icon" type="image/svg+xml" href="/ui/static/logo.svg">
<script src="/ui/static/theme.js"></script>
<link rel="stylesheet" href="/ui/static/app.css">
</head>
<body>
<div style="min-height:100vh;display:grid;place-items:center;padding:24px">
  <div class="card" style="max-width:480px;width:100%;text-align:center;padding:32px 28px">
    <div class="empty-ico" style="margin:0 auto 14px;width:44px;height:44px">${icon(status === 403 ? 'lock' : status === 404 ? 'search' : 'alert-circle')}</div>
    <div style="font-size:15px;font-weight:700;margin-bottom:6px">${esc(title)} <span class="muted" style="font-weight:500">· ${esc(status)}</span></div>
    <div class="msg msg-err" style="text-align:left;margin-top:14px">${icon('alert-circle')}<div>${esc(message)}</div></div>
    <div class="row" style="justify-content:center;margin-top:8px">
      <a class="btn btn-primary" href="/ui/">返回控制台</a>
      <a class="btn" href="/ui/login">重新登录</a>
    </div>
  </div>
</div>
</body>
</html>`
}
