/**
 * 治理控制台视图（M3）：服务端渲染 HTML，不引入前端框架。
 *
 * 四个页面 + 登录页：
 *   /ui/approvals       审批收件箱（含临近过期/已过期弹窗、重新申请）
 *   /ui/approvals/:id   审批详情（影响预览、批准/拒绝/确认/执行）
 *   /ui/audit           证据与审计流（检索 + 哈希链校验 + HTML 回执入口）
 *   /ui/rollback        回滚与版本管理（备份/回执版本、回滚步骤、留痕）
 *   /ui/policies        策略与 Agent 管理（mode 切换、白名单、受保护目录、执行方式/TTL、Token）
 *
 * 纪律：所有动态内容一律 esc() 转义；回调操作带 CSRF 隐藏字段；表单 POST 后 303 重定向（PRG）。
 */

export function esc(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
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
  return short(parts.length ? parts.join(' · ') : JSON.stringify(obj), 90)
}

export function short(value, max = 72) {
  const text = String(value === undefined || value === null ? '' : value)
  return text.length > max ? `${text.slice(0, max)}…` : text
}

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

const MODE_LABEL = { auto: '自动（批准即执行）', manual: '人工（手动触发执行）', dual: '双重（审批 + 第二人确认）' }
export function modeLabel(mode) {
  return MODE_LABEL[mode] || mode || '—'
}

export const APP_CSS = `
:root{--bg:#f6f8fa;--card:#fff;--fg:#1f2328;--muted:#656d76;--border:#d0d7de;--ok:#1a7f37;--ok-bg:#dafbe1;--warn:#9a6700;--warn-bg:#fff8c5;--err:#cf222e;--err-bg:#ffebe9;--info:#0969da;--info-bg:#ddf4ff}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif}
a{color:var(--info);text-decoration:none}a:hover{text-decoration:underline}
.topbar{display:flex;align-items:center;gap:20px;padding:10px 24px;background:#fff;border-bottom:1px solid var(--border);position:sticky;top:0;z-index:5}
.brand a{font-weight:700;color:var(--fg);font-size:16px}
.brand .tag{font-size:12px;color:var(--muted);margin-left:6px}
nav{display:flex;gap:16px;flex:1}
nav a{padding:4px 8px;border-radius:6px;color:var(--fg)}
nav a.active{background:var(--info-bg);color:var(--info);font-weight:600}
.who{font-size:13px;color:var(--muted);display:flex;align-items:center;gap:8px}
main{max-width:1100px;margin:24px auto;padding:0 20px}
h1{font-size:20px;margin:0 0 16px}
h2{font-size:15px;margin:0 0 12px;padding-bottom:6px;border-bottom:1px solid var(--border)}
.card{background:var(--card);border:1px solid var(--border);border-radius:8px;padding:16px 20px;margin-bottom:16px}
.msg{padding:10px 14px;border-radius:6px;margin-bottom:14px;border:1px solid transparent}
.msg-ok{background:var(--ok-bg);border-color:#aceebb;color:var(--ok)}
.msg-err{background:var(--err-bg);border-color:#ffcecb;color:var(--err)}
.msg-warn{background:var(--warn-bg);border-color:#eac54f;color:var(--warn)}
.msg-info{background:var(--info-bg);border-color:#b6e3ff;color:var(--info)}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:top}
th{color:var(--muted);font-weight:600;white-space:nowrap}
.kv th{width:150px}
code{background:#f6f8fa;padding:1px 5px;border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;word-break:break-all}
pre{background:#f6f8fa;border:1px solid var(--border);border-radius:6px;padding:12px;overflow:auto;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}
.b-ok{background:var(--ok-bg);color:var(--ok)}.b-warn{background:var(--warn-bg);color:var(--warn)}.b-err{background:var(--err-bg);color:var(--err)}.b-info{background:var(--info-bg);color:var(--info)}.b-muted{background:#eaeef2;color:var(--muted)}
.btn{display:inline-block;padding:6px 14px;border-radius:6px;border:1px solid var(--border);background:#f6f8fa;color:var(--fg);font:inherit;cursor:pointer}
.btn:hover{background:#eaeef2}
.btn-primary{background:var(--ok);border-color:var(--ok);color:#fff}.btn-primary:hover{background:#15692f}
.btn-danger{background:#fff;border-color:var(--err);color:var(--err)}.btn-danger:hover{background:var(--err-bg)}
.btn-warn{background:var(--warn);border-color:var(--warn);color:#fff}.btn-warn:hover{background:#7d5300}
.btn-sm{padding:3px 10px;font-size:12px}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.grow{flex:1}
.inline{display:inline}
input[type=text],input[type=password],input[type=number],select,textarea{width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:6px;font:inherit;background:#fff}
textarea{min-height:90px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
label{display:block;font-size:12px;color:var(--muted);margin:10px 0 4px}
.muted{color:var(--muted)}
.popup{border:2px solid #eac54f;background:#fffbe6;border-radius:8px;padding:12px 16px;margin-bottom:14px}
.popup h3{margin:0 0 6px;font-size:14px;color:var(--warn)}
.popup ul{margin:6px 0 0 18px;padding:0}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}
@media(max-width:760px){.grid2{grid-template-columns:1fr}.topbar{flex-wrap:wrap}}
.countdown{font-variant-numeric:tabular-nums;font-weight:600}
footer{max-width:1100px;margin:24px auto;padding:0 20px;color:var(--muted);font-size:12px}
`

export const APP_JS = `
document.addEventListener('click', function (e) {
  var el = e.target.closest('[data-confirm]')
  if (el && !window.confirm(el.getAttribute('data-confirm'))) { e.preventDefault(); e.stopPropagation(); return false }
})
function tickCountdowns() {
  var now = Date.now()
  document.querySelectorAll('[data-expires]').forEach(function (el) {
    var target = Date.parse(el.getAttribute('data-expires'))
    if (isNaN(target)) return
    var left = Math.max(0, Math.round((target - now) / 1000))
    var text = left <= 0 ? '已过期' : Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
    el.textContent = text
    el.className = 'countdown ' + (left <= 0 ? 'b-err' : left <= 180 ? 'b-warn' : '')
  })
}
tickCountdowns()
setInterval(tickCountdowns, 1000)
`

function csrfField(csrf) {
  return `<input type="hidden" name="_csrf" value="${esc(csrf)}">`
}

function form(action, inner, { csrf = '', cls = '', confirm = '' } = {}) {
  const extra = confirm ? ` data-confirm="${esc(confirm)}"` : ''
  return `<form method="post" action="${esc(action)}"${cls ? ` class="${esc(cls)}"` : ''}${extra}>${csrfField(csrf)}${inner}</form>`
}

export function layout({ title, user, csrf, active = '', body, flash = '' }) {
  const nav = [
    ['approvals', '/ui/approvals', '审批收件箱'],
    ['audit', '/ui/audit', '证据与审计流'],
    ['rollback', '/ui/rollback', '回滚与版本'],
    ['policies', '/ui/policies', '策略与 Agent'],
  ]
    .map(([key, href, label]) => `<a href="${href}"${active === key ? ' class="active"' : ''}>${label}</a>`)
    .join('')
  const who = user
    ? `<span>${esc(user.display)}</span><form method="post" action="/ui/logout" class="inline">${csrfField(csrf)}<button class="btn btn-sm">退出</button></form>`
    : ''
  const flashHtml = flash ? `<div class="msg msg-${esc(flash.tone || 'info')}">${esc(flash.text)}</div>` : ''
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>agent-gate · ${esc(title)}</title>
<link rel="stylesheet" href="/ui/static/app.css">
</head>
<body>
<header class="topbar">
  <div class="brand"><a href="/ui/approvals">agent-gate</a><span class="tag">MCP 安全网关</span></div>
  <nav>${nav}</nav>
  <div class="who">${who}</div>
</header>
<main>
${flashHtml}
${body}
</main>
<footer>agent-gate 治理控制台 · 本地视图 · 所有操作都会写入只追加审计（哈希链）</footer>
<script src="/ui/static/app.js"></script>
</body>
</html>`
}

export function pageLogin({ error = '' } = {}) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>登录 · agent-gate</title>
<link rel="stylesheet" href="/ui/static/app.css"></head>
<body>
<main style="max-width:420px;margin:60px auto">
  <div class="card">
    <h1 style="margin-bottom:6px">agent-gate 治理控制台</h1>
    <p class="muted" style="margin-top:0">审批人登录（账号 + 口令）</p>
    ${error ? `<div class="msg msg-err">${esc(error)}</div>` : ''}
    <form method="post" action="/ui/login">
      <label>账号</label><input type="text" name="username" autocomplete="username" required autofocus>
      <label>口令</label><input type="password" name="password" autocomplete="current-password" required>
      <div class="row" style="margin-top:16px"><button class="btn btn-primary grow">登录</button></div>
    </form>
    <p class="muted" style="margin-bottom:0;font-size:12px">管理员功能（策略/Agent 管理）请走 <a href="/ui/admin/login">管理员登录</a>。</p>
  </div>
</main>
</body></html>`
}

export function pageAdminLogin({ error = '' } = {}) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>管理员登录 · agent-gate</title>
<link rel="stylesheet" href="/ui/static/app.css"></head>
<body>
<main style="max-width:420px;margin:60px auto">
  <div class="card">
    <h1 style="margin-bottom:6px">管理员登录</h1>
    <p class="muted" style="margin-top:0">使用 <code>AGENT_GATE_ADMIN_TOKEN</code> 进入策略与 Agent 管理。</p>
    ${error ? `<div class="msg msg-err">${esc(error)}</div>` : ''}
    <form method="post" action="/ui/admin/login">
      <label>管理令牌</label><input type="password" name="token" autocomplete="off" required autofocus>
      <div class="row" style="margin-top:16px"><button class="btn btn-primary grow">登录</button></div>
    </form>
    <p class="muted" style="margin-bottom:0;font-size:12px"><a href="/ui/login">← 审批人登录</a></p>
  </div>
</main>
</body></html>`
}

function expiryPopup(rows, csrf, canReapply) {
  const soon = rows.filter((r) => r.status === 'pending' && r.expiring_soon)
  const expired = rows.filter((r) => r.status === 'expired')
  if (!soon.length && !expired.length) return ''
  const items = []
  for (const r of soon) {
    items.push(`<li>⏳ <strong>${esc(r.id)}</strong>（${esc(r.tool)}）将在 <span class="countdown b-warn" data-expires="${esc(r.expires_at)}"></span> 后过期 — <a href="/ui/approvals/${esc(r.id)}">立即处理</a></li>`)
  }
  for (const r of expired) {
    items.push(
      `<li>⛔ <strong>${esc(r.id)}</strong>（${esc(r.tool)}）已过期` +
        (canReapply
          ? ` ${form(`/ui/approvals/${r.id}/reapply`, '<button class="btn btn-sm btn-warn">一键重新申请</button>', { csrf })}`
          : '') +
        '</li>',
    )
  }
  return `<div class="popup" role="dialog" aria-label="过期提示"><h3>⏰ 过期提示</h3><ul>${items.join('')}</ul></div>`
}

export function pageApprovals({ approvals, user, csrf, canAdmin = false, flash = '' }) {
  const list = approvals.map((a) => {
    const plan = a.plan || {}
    const hits = `${plan.observed_hits === undefined ? '—' : plan.observed_hits}${plan.expect_hits !== undefined && plan.expect_hits !== 'auto' ? ` / 期望 ${plan.expect_hits}` : ''}`
    const badge = a.status === 'pending' ? 'b-warn' : a.status === 'approved' ? 'b-info' : a.status === 'executed' ? 'b-ok' : a.status === 'rejected' ? 'b-err' : 'b-muted'
    const expiry =
      a.status === 'pending'
        ? `<span class="countdown" data-expires="${esc(a.expires_at)}"></span>${a.expiring_soon ? ' <span class="badge b-warn">即将过期</span>' : ''}`
        : '—'
    return `<tr>
      <td><a href="/ui/approvals/${esc(a.id)}"><code>${esc(a.id)}</code></a></td>
      <td>${esc(a.tool)}</td>
      <td><code>${esc(argsSummary(a.args))}</code></td>
      <td>${esc(modeLabel(a.execution_mode))}</td>
      <td><span class="badge ${badge}">${esc(statusLabel(a.status))}</span></td>
      <td>${esc(hits)}</td>
      <td>${expiry}</td>
      <td><a class="btn btn-sm" href="/ui/approvals/${esc(a.id)}">查看 / 处理</a></td>
    </tr>`
  }).join('')

  const body = `
  ${expiryPopup(approvals, csrf, true)}
  <h1>审批收件箱</h1>
  <div class="card">
    <div class="row" style="margin-bottom:12px">
      <div class="grow muted">共 ${approvals.length} 条审批单。点击「查看 / 处理」看影响预览后批准或拒绝。</div>
      <a class="btn btn-sm" href="/ui/approvals?status=pending">只看待审批</a>
      <a class="btn btn-sm" href="/ui/approvals">全部</a>
    </div>
    <table>
      <thead><tr><th>审批单</th><th>工具</th><th>摘要（参数）</th><th>执行方式</th><th>状态</th><th>命中 / 期望</th><th>有效期</th><th>操作</th></tr></thead>
      <tbody>${list || '<tr><td colspan="8" class="muted">暂无审批单</td></tr>'}</tbody>
    </table>
  </div>
  ${canAdmin ? '<p class="muted">当前为管理员会话：如需审批，请用审批人账号登录。</p>' : ''}`
  return layout({ title: '审批收件箱', user, csrf, active: 'approvals', body, flash })
}

function renderPlan(plan) {
  if (!plan || !Object.keys(plan).length) return '<p class="muted">（无方案内容）</p>'
  const rows = [
    ['意图', plan.intent],
    ['影响范围', plan.scope],
    ['命中 / 期望', `${plan.observed_hits === undefined ? '—' : plan.observed_hits}${plan.expect_hits !== undefined && plan.expect_hits !== 'auto' ? ` / ${plan.expect_hits}` : '（未锁定期望值）'}`],
    ['外部工单', plan.ticket_ref || '—'],
    ['回滚方案', plan.rollback || '—'],
  ]
    .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
    .join('')
  const argv = (arr) => (Array.isArray(arr) && arr.length ? arr.join(' ') : '—')
  return `<table class="kv"><tbody>${rows}</tbody></table>
  <label>预检命令</label><pre>${esc(argv(plan.precheck))}</pre>
  <label>预览命令</label><pre>${esc(argv(plan.preview))}</pre>
  <label>要执行的命令（Agent 不会直接执行；批准后由服务端受控执行）</label><pre>${esc(argv(plan.command))}</pre>`
}

export function pageApprovalDetail({ a, planText, receiptLinks = [], user, csrf, canAct = true, isOwner = false, canConfirm = true, flash = '' }) {
  const pending = a.status === 'pending'
  const approved = a.status === 'approved'
  const dualWaiting = approved && a.execution_mode === 'dual' && !a.confirmed_by
  const manualReady = approved && a.execution_mode === 'manual'
  void manualReady
  const actions = []
  if (pending && canAct) {
    if (isOwner) {
      actions.push('<div class="msg msg-warn">四眼原则：你是该 Agent 的责任人（owner_id），不能审批此单。</div>')
    } else {
      actions.push(
        `<div class="row">
          ${form(`/ui/approvals/${a.id}/approve`, '<button class="btn btn-primary">✓ 批准</button>', { csrf, confirm: '确认批准该变更？批准后将按执行方式处理。' })}
          ${form(`/ui/approvals/${a.id}/reject`, '<button class="btn btn-danger">✗ 拒绝</button>', { csrf, confirm: '确认拒绝该审批单？' })}
        </div>`,
      )
    }
  }
  if (dualWaiting && canAct) {
    if (isOwner) {
      actions.push('<div class="msg msg-warn">四眼原则：你是该 Agent 的责任人，不能确认此单。</div>')
    } else if (!canConfirm) {
      actions.push('<div class="msg msg-info">dual 模式要求确认人与审批人不是同一人；请另一位责任人登录后确认。</div>')
    } else {
      actions.push(
        form(`/ui/approvals/${a.id}/confirm`, '<button class="btn btn-primary">✓ 我已确认，生成执行令牌</button>', {
          csrf,
          confirm: '确认后将成为本次执行的第二责任人，并生成一次性执行令牌。继续？',
        }),
      )
    }
  }
  if (a.status === 'expired') {
    actions.push(
      form(`/ui/approvals/${a.id}/reapply`, '<button class="btn btn-warn">重新申请（不自动延期）</button>', { csrf }),
    )
  }
  if (a.status === 'approved' && a.execution_mode !== 'dual' && !a.exec_token_available) {
    actions.push('<div class="msg msg-info">执行令牌只在批准时显示一次；如果你已离开批准页面，请重新申请。</div>')
  }

  const receipts = receiptLinks
    .map((r) => `<a class="btn btn-sm" href="/ui/receipts/${esc(r)}" target="_blank" rel="noopener">打开 HTML 回执</a>`)
    .join(' ')

  const meta = [
    ['状态', `<span class="badge ${a.status === 'pending' ? 'b-warn' : a.status === 'approved' ? 'b-info' : a.status === 'executed' ? 'b-ok' : a.status === 'rejected' ? 'b-err' : 'b-muted'}">${esc(statusLabel(a.status))}</span>`],
    ['工具', esc(a.tool)],
    ['工具参数', `<code>${esc(JSON.stringify(a.args || {}))}</code>`],
    ['执行方式', esc(modeLabel(a.execution_mode))],
    ['Agent', esc(a.agent_id)],
    ['有效期至', esc(a.expires_at) + (a.status === 'pending' ? '（剩余 <span class="countdown" data-expires="' + esc(a.expires_at) + '"></span>）' : '')],
    ['命令指纹', `<code>${esc(a.command_sha256)}</code>`],
    ['批准人', esc(a.approver_id || '—')],
    ['确认人', esc(a.confirmed_by || '—')],
    ['决策时间', esc(a.decided_at || '—')],
    ['执行时间', esc(a.executed_at || '—')],
    ['执行错误', esc(a.exec_error || '—')],
  ]
    .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`)
    .join('')

  const body = `
  ${a.status === 'pending' && a.expiring_soon ? `<div class="popup"><h3>⏰ 即将过期</h3>该审批单将在 <span class="countdown b-warn" data-expires="${esc(a.expires_at)}"></span> 后过期；过期后需重新申请（不自动延期）。</div>` : ''}
  ${a.status === 'expired' ? '<div class="popup"><h3>⛔ 已过期</h3>该审批单已过期作废；可点击下方「重新申请」生成新单（不自动延期）。</div>' : ''}
  <h1>审批单 <code>${esc(a.id)}</code> <span class="badge ${a.status === 'pending' ? 'b-warn' : a.status === 'approved' ? 'b-info' : a.status === 'executed' ? 'b-ok' : a.status === 'rejected' ? 'b-err' : 'b-muted'}">${esc(statusLabel(a.status))}</span></h1>
  <div class="card"><h2>基本信息</h2><table class="kv"><tbody>${meta}</tbody></table></div>
  <div class="card"><h2>影响预览（只读）</h2>${renderPlan(planText)}</div>
  ${actions.length ? `<div class="card"><h2>审批操作</h2>${actions.join('')}</div>` : ''}
  ${receipts ? `<div class="card"><h2>回执</h2>${receipts} <a class="btn btn-sm" href="/ui/rollback/${esc(a.id)}">回滚与版本管理 →</a></div>` : (a.status === 'executed' ? `<div class="card"><h2>回执</h2><a class="btn btn-sm" href="/ui/rollback/${esc(a.id)}">回滚与版本管理 →</a></div>` : '')}
  <p><a href="/ui/approvals">← 返回审批收件箱</a></p>`
  return layout({ title: `审批单 ${a.id}`, user, csrf, active: 'approvals', body, flash })
}

export function pageActionResult({ title, message, tone = 'ok', token = '', action = '', a, execution = '', user, csrf }) {
  let extra = ''
  if (token) {
    extra = `<div class="msg msg-warn">执行令牌只显示这一次（有效期有限）。请确认变更窗口后再点击执行；离开本页后令牌不可找回，需要重新申请。</div>
      ${form(
        action,
        `<input type="hidden" name="exec_token" value="${esc(token)}"><button class="btn btn-primary" data-confirm="确认执行该变更？">▶ 执行变更</button>`,
        { csrf },
      )}`
  }
  if (execution) {
    extra = `<div class="card"><h2>执行结果</h2>
      <table class="kv"><tbody>
        <tr><th>状态</th><td><span class="badge ${execution.ok ? 'b-ok' : 'b-err'}">${esc(execution.status || (execution.ok ? 'closed' : '未闭环'))}</span></td></tr>
        <tr><th>退出码</th><td>${esc(execution.exitCode)}</td></tr>
        <tr><th>说明</th><td>${esc(execution.message || '—')}</td></tr>
        <tr><th>回执</th><td><code>${esc((execution.receiptPath || '').split('/').pop() || '—')}</code>${execution.htmlReceiptPath ? ` <a class="btn btn-sm" href="/ui/receipts/${esc(execution.htmlReceiptPath.split('/').pop())}" target="_blank" rel="noopener">打开 HTML 回执</a>` : ''}</td></tr>
        <tr><th>备份</th><td><code>${esc((execution.backupSha256 || '').slice(0, 16))}…</code></td></tr>
      </tbody></table>
      <p class="muted">${esc(execution.rollback ? execution.rollback.note : '系统不自动回滚')}</p></div>`
  }
  const body = `<h1>${esc(title)}</h1>
  <div class="msg msg-${esc(tone)}">${esc(message)}</div>
  ${extra}
  <p><a class="btn" href="/ui/approvals/${esc(a)}">查看审批单</a> <a class="btn" href="/ui/approvals">返回收件箱</a></p>`
  return layout({ title, user, csrf, active: 'approvals', body })
}

export function pageAudit({ events, chain, user, csrf, query = {} }) {
  const rows = events
    .map((e) => {
      const payload = short(e.payload_json || '', 90)
      const req = e.request_id ? `<a href="/ui/approvals/${esc(e.request_id)}"><code>${esc(e.request_id)}</code></a>` : '—'
      return `<tr>
        <td>${esc(e.seq)}</td>
        <td><code>${esc(e.ts)}</code></td>
        <td>${esc(e.agent_id)}</td>
        <td>${esc(e.actor_id || '—')}</td>
        <td><span class="badge ${e.action.startsWith('deny') || e.action.includes('fail') || e.action.includes('rejected') ? 'b-err' : e.action.includes('allow') || e.action.includes('succe') ? 'b-ok' : 'b-info'}">${esc(e.action)}</span></td>
        <td>${esc(e.tool || '—')}</td>
        <td>${esc(e.rule_id || '—')}</td>
        <td>${req}</td>
        <td><code>${esc(payload)}</code></td>
      </tr>`
    })
    .join('')
  const chainBadge = chain.problems.length
    ? `<span class="badge b-err">发现 ${chain.problems.length} 处问题</span>`
    : '<span class="badge b-ok">哈希链健康</span>'
  const problems = chain.problems.length
    ? `<div class="msg msg-err"><strong>哈希链校验未通过：</strong><ul>${chain.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`
    : ''
  const get = (k) => esc(query[k] || '')
  const body = `
  <h1>证据与审计流</h1>
  <div class="card">
    <h2>哈希链校验 ${chainBadge}</h2>
    <table class="kv"><tbody>
      <tr><th>事件总数</th><td>${esc(chain.events)}</td></tr>
      <tr><th>链尾摘要</th><td><code>${esc(chain.tail || '—')}</code></td></tr>
      <tr><th>结论</th><td>${chain.problems.length ? '发现问题（见下）' : '完整：未发现改行、删行或重排'}</td></tr>
    </tbody></table>
  </div>
  ${problems}
  <div class="card">
    <h2>检索</h2>
    <form method="get" action="/ui/audit">
      <div class="grid2">
        <div><label>关键词（动作 / 工具 / 载荷）</label><input type="text" name="term" value="${get('term')}"></div>
        <div><label>动作</label><input type="text" name="action" value="${get('action')}" placeholder="deny / ask / execute_succeeded …"></div>
        <div><label>Agent</label><input type="text" name="agent_id" value="${get('agent_id')}"></div>
        <div><label>规则</label><input type="text" name="rule_id" value="${get('rule_id')}"></div>
        <div><label>起始时间（ISO 8601）</label><input type="text" name="since" value="${get('since')}" placeholder="2026-12-01T00:00:00+08:00"></div>
        <div><label>结束时间（ISO 8601）</label><input type="text" name="until" value="${get('until')}"></div>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn btn-primary">检索</button> <a class="btn" href="/ui/audit">重置</a></div>
    </form>
  </div>
  <div class="card">
    <h2>最近 ${events.length} 条事件</h2>
    <table>
      <thead><tr><th>序号</th><th>时间</th><th>Agent</th><th>操作人</th><th>动作</th><th>工具</th><th>规则</th><th>审批单</th><th>载荷摘要</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="9" class="muted">没有匹配的事件</td></tr>'}</tbody>
    </table>
  </div>`
  return layout({ title: '审计流', user, csrf, active: 'audit', body })
}

export function pageRollbackList({ rows, user, csrf }) {
  const body = `
  <h1>回滚与版本管理</h1>
  <div class="msg msg-info">系统<b>不自动回滚</b>：每次受控执行都会留存备份版本与回执版本，回滚需由人确认后人工执行并留痕。</div>
  <div class="card">
    <h2>已执行变更</h2>
    <table>
      <thead><tr><th>审批单</th><th>工具</th><th>执行时间</th><th>回执版本</th><th>备份版本</th><th>操作</th></tr></thead>
      <tbody>${
        rows
          .map(
            (r) => `<tr>
          <td><a href="/ui/rollback/${esc(r.id)}"><code>${esc(r.id)}</code></a></td>
          <td>${esc(r.tool)}</td>
          <td><code>${esc(r.executed_at || '—')}</code></td>
          <td>${esc(r.receipts)}</td>
          <td>${esc(r.backups)}</td>
          <td><a class="btn btn-sm" href="/ui/rollback/${esc(r.id)}">查看回滚包</a></td>
        </tr>`,
          )
          .join('') || '<tr><td colspan="6" class="muted">暂无已执行变更</td></tr>'
      }</tbody>
    </table>
  </div>`
  return layout({ title: '回滚与版本管理', user, csrf, active: 'rollback', body })
}

export function pageRollbackDetail({ pkg, user, csrf, flash = '' }) {
  const backups = (pkg.backup_versions || [])
    .map(
      (b) => `<tr>
      <td>${esc(b.id)}</td>
      <td><code>${esc(b.path)}</code></td>
      <td><code>${esc(b.sha256)}</code></td>
      <td>${esc(b.bytes)}</td>
      <td><code>${esc(b.created_at)}</code></td>
      <td>${esc(b.created_by || '—')}</td>
    </tr>`,
    )
    .join('')
  const receipts = (pkg.receipt_versions || [])
    .map(
      (r) => `<tr>
      <td>${esc(r.id)}</td>
      <td><code>${esc(r.md_path.split('/').pop() || '—')}</code></td>
      <td><code>${esc(r.html_path.split('/').pop() || '—')}</code>${r.html_path ? ` <a class="btn btn-sm" href="/ui/receipts/${esc(r.html_path.split('/').pop())}" target="_blank" rel="noopener">打开</a>` : ''}</td>
      <td>${esc(r.status)}</td>
      <td>${esc(r.exit_code)}</td>
      <td><code>${esc(r.created_at)}</code></td>
    </tr>`,
    )
    .join('')
  const tpl = (pkg.rollback && pkg.rollback.command_template ? pkg.rollback.command_template : []).join('\n')
  const body = `
  <h1>回滚包 · <code>${esc(pkg.request_id)}</code></h1>
  <div class="msg msg-warn"><strong>系统不自动回滚。</strong>${esc(pkg.note || '')} 回滚动作由人执行，完成后请在下方「回滚留痕」登记。</div>
  <div class="card"><h2>变更信息</h2>
    <table class="kv"><tbody>
      <tr><th>工具</th><td>${esc(pkg.tool)}</td></tr>
      <tr><th>状态</th><td>${esc(statusLabel(pkg.status))}</td></tr>
      <tr><th>执行方式</th><td>${esc(modeLabel(pkg.execution_mode))}</td></tr>
      <tr><th>批准人</th><td>${esc(pkg.approver_id || '—')}</td></tr>
      <tr><th>确认人</th><td>${esc(pkg.confirmed_by || '—')}</td></tr>
      <tr><th>执行时间</th><td><code>${esc(pkg.executed_at || '—')}</code></td></tr>
      <tr><th>备份路径</th><td><code>${esc(pkg.rollback.backup_path || '—')}</code></td></tr>
      <tr><th>回滚说明</th><td>${esc(pkg.rollback.text || '—')}</td></tr>
    </tbody></table>
  </div>
  <div class="card"><h2>备份版本</h2>
    <table><thead><tr><th>#</th><th>路径</th><th>SHA-256</th><th>字节</th><th>时间</th><th>执行人</th></tr></thead>
    <tbody>${backups || '<tr><td colspan="6" class="muted">暂无备份版本</td></tr>'}</tbody></table>
  </div>
  <div class="card"><h2>回执版本</h2>
    <table><thead><tr><th>#</th><th>Markdown</th><th>HTML</th><th>状态</th><th>退出码</th><th>时间</th></tr></thead>
    <tbody>${receipts || '<tr><td colspan="6" class="muted">暂无回执版本</td></tr>'}</tbody></table>
  </div>
  <div class="card"><h2>回滚命令模板（人工执行，系统不代跑）</h2><pre>${esc(tpl)}</pre>
    <div class="row">
      <a class="btn" href="/ui/rollback/${esc(pkg.request_id)}/package?confirm=yes" data-confirm="回滚包包含备份路径与回滚命令模板；确认下载？">⬇ 下载回滚包（需二次确认）</a>
    </div>
  </div>
  <div class="card"><h2>回滚留痕</h2>
    ${form(
      `/ui/rollback/${pkg.request_id}/ack`,
      `<label>回滚备注（做了什么、结果如何）</label><textarea name="note" placeholder="例：已按备份 CSV 还原 2 行，回读一致"></textarea>
       <label>使用的备份路径</label><input type="text" name="backup_path" value="${esc(pkg.rollback.backup_path || '')}">
       <div class="row" style="margin-top:12px"><button class="btn btn-warn" data-confirm="确认已人工完成回滚并记录留痕？">✓ 记录回滚留痕</button></div>`,
      { csrf },
    )}
  </div>
  <p><a href="/ui/rollback">← 返回回滚列表</a></p>`
  return layout({ title: `回滚包 ${pkg.request_id}`, user, csrf, active: 'rollback', body, flash })
}

export function pagePolicies({ state, stats, agents, tools, user, csrf, flash = '' }) {
  const modeBadge = state.mode === 'enforce' ? '<span class="badge b-ok">enforce（执行拦截）</span>' : '<span class="badge b-warn">dry-run（只记不拦）</span>'
  const agentRows = agents
    .map(
      (a) => `<tr>
      <td><code>${esc(a.id)}</code></td><td>${esc(a.name)}</td><td>${esc(a.owner_id)}</td>
      <td>${a.status === 'active' ? '<span class="badge b-ok">active</span>' : '<span class="badge b-muted">disabled</span>'}</td>
      <td>${form(`/ui/agents/${a.id}/toggle`, `<button class="btn btn-sm">${a.status === 'active' ? '停用' : '启用'}</button>`, { csrf })}</td>
    </tr>`,
    )
    .join('')
  const toolRows = tools
    .map(
      (t) => `<tr>
      <td><code>${esc(t.tool)}</code></td>
      <td>${form(
        `/ui/tools/${encodeURIComponent(t.tool)}`,
        `<div class="row">
          <select name="execution_mode" style="width:auto">
            <option value="auto"${t.execution_mode === 'auto' ? ' selected' : ''}>auto</option>
            <option value="manual"${t.execution_mode === 'manual' ? ' selected' : ''}>manual</option>
            <option value="dual"${t.execution_mode === 'dual' ? ' selected' : ''}>dual</option>
          </select>
          <input type="number" name="ttl_sec" value="${esc(t.ttl_sec)}" min="30" step="30" style="width:110px">
          <button class="btn btn-sm">保存</button>
        </div>`,
        { csrf },
      )}</td>
    </tr>`,
    )
    .join('')
  const body = `
  <h1>策略与 Agent 管理</h1>
  <div class="card"><h2>策略模式</h2>
    <table class="kv"><tbody>
      <tr><th>当前模式</th><td>${modeBadge}</td></tr>
      <tr><th>阶段</th><td>${esc(state.phase)}</td></tr>
      <tr><th>近 7 天「本会拦截」</th><td>dry-run 观察期统计：deny <b>${stats.deny}</b> 次，ask <b>${stats.ask}</b> 次（共记录 ${stats.total} 次 dry-run 放行）</td></tr>
    </tbody></table>
    <div class="row" style="margin-top:12px">
      ${state.mode === 'enforce'
        ? form('/ui/policies/mode', '<input type="hidden" name="mode" value="dry-run"><button class="btn">切到 dry-run（仅观察）</button>', { csrf, confirm: '切到 dry-run 后命中规则只记审计、不拦截。确认？' })
        : `<a class="btn btn-primary" href="/ui/policies/mode?to=enforce">切到 enforce（需二次确认）</a>`}
    </div>
  </div>
  <div class="grid2">
    <div class="card"><h2>出网白名单（allow-hosts.txt）</h2>
      ${form('/ui/policies/lists', `<label>一行一个主机 token（空 = 全部拦截）</label><textarea name="allow_hosts">${esc((state.allowHosts || []).join('\n'))}</textarea><input type="hidden" name="kind" value="hosts"><div style="margin-top:10px"><button class="btn">保存白名单</button></div>`, { csrf })}
    </div>
    <div class="card"><h2>受保护目录（protected-paths.json）</h2>
      ${form('/ui/policies/lists', `<label>protect：只读目录（一行一个）</label><textarea name="protect">${esc((state.protectedPaths || []).join('\n'))}</textarea><label>allow：放行的子路径（一行一个）</label><textarea name="allow">${esc((state.protectedAllow || []).join('\n'))}</textarea><input type="hidden" name="kind" value="paths"><div style="margin-top:10px"><button class="btn">保存保护目录</button></div>`, { csrf })}
    </div>
  </div>
  <div class="card"><h2>Agent 与令牌</h2>
    <table><thead><tr><th>Agent</th><th>名称</th><th>责任人</th><th>状态</th><th>操作</th></tr></thead><tbody>${agentRows || '<tr><td colspan="5" class="muted">暂无 Agent</td></tr>'}</tbody></table>
    <h2 style="margin-top:16px">新增 / 重置 Agent</h2>
    ${form('/ui/agents', `<div class="grid2"><div><label>Agent ID</label><input type="text" name="id" required placeholder="agent-new"></div><div><label>名称</label><input type="text" name="name" placeholder="new-agent"></div><div><label>责任人 owner_id</label><input type="text" name="owner_id" required placeholder="user:alice"></div><div><label>令牌（留空自动生成）</label><input type="text" name="token" placeholder="自动生成"></div></div><div style="margin-top:10px"><button class="btn btn-primary">保存 Agent</button></div>`, { csrf })}
    <p class="muted">令牌只在保存后显示一次；系统只保存 sha256。</p>
  </div>
  <div class="card"><h2>工具策略（执行方式与 TTL）</h2>
    <table><thead><tr><th>工具</th><th>执行方式 / TTL（秒）</th></tr></thead><tbody>${toolRows || '<tr><td colspan="2" class="muted">暂无登记工具</td></tr>'}</tbody></table>
  </div>`
  return layout({ title: '策略与 Agent 管理', user, csrf, active: 'policies', body, flash })
}

export function pageModeConfirm({ state, stats, target, user, csrf }) {
  const body = `
  <h1>确认切换策略模式：${esc(state.mode)} → ${esc(target)}</h1>
  <div class="card">
    <h2>近 7 天 dry-run 观察统计</h2>
    <table class="kv"><tbody>
      <tr><th>本会拦截（deny）</th><td><b>${stats.deny}</b> 次</td></tr>
      <tr><th>本会询问（ask）</th><td><b>${stats.ask}</b> 次</td></tr>
      <tr><th>dry-run 放行总数</th><td>${stats.total} 次</td></tr>
    </tbody></table>
    <div class="msg msg-warn" style="margin-top:12px">切到 enforce 后，命中规则将<b>真正拦截</b>。请确认以上「本会拦截」中没有明显误伤。</div>
    ${form('/ui/policies/mode', `<input type="hidden" name="mode" value="${esc(target)}"><input type="hidden" name="confirm" value="1"><button class="btn btn-primary" data-confirm="确认切换到 ${esc(target)}？">确认切换到 ${esc(target)}</button>`, { csrf })}
    <p><a href="/ui/policies">← 返回策略页</a></p>
  </div>`
  return layout({ title: '确认切换模式', user, csrf, active: 'policies', body })
}

export function pageError({ status = 400, message = '请求无法处理' }) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>错误 · agent-gate</title><link rel="stylesheet" href="/ui/static/app.css"></head>
<body><main style="max-width:560px;margin:60px auto"><div class="card"><h1>${esc(status)}</h1><div class="msg msg-err">${esc(message)}</div><p><a href="/ui/approvals">返回控制台</a></p></div></main></body></html>`
}
