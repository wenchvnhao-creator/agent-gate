#!/usr/bin/env node
/**
 * 一条命令体验 agent-gate：
 *
 *   npm run demo            启动演示实例（首次自动初始化 + 预置演示数据）
 *   npm run demo -- --reset 清空演示数据后重新开始
 *
 * 演示完全隔离：所有数据放在 data/demo/（可用 AGENT_GATE_DEMO_DIR 覆盖），
 * 不会碰你的 config/agents.json、真实数据库或 guardrail-kit 的 state。
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { start } from '../src/index.mjs'
import { VERSION } from '../src/version.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const RESET = process.argv.includes('--reset')
const DEMO_DIR = resolve(process.env.AGENT_GATE_DEMO_DIR || join(ROOT, 'data', 'demo'))
const HOST = process.env.AGENT_GATE_HOST || '127.0.0.1'
const PORT = Number(process.env.AGENT_GATE_PORT || 8787)
const ADMIN_TOKEN = process.env.AGENT_GATE_ADMIN_TOKEN || 'demo-admin-token-9876543210'
const AGENT_TOKEN = 'demo-agent-token-0123456789'
const APPROVER = { username: 'bob', password: 'bob-password-123' }

const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
}

function writeJson(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}

function prepareDemoDir() {
  if (RESET && existsSync(DEMO_DIR)) rmSync(DEMO_DIR, { recursive: true, force: true })
  mkdirSync(join(DEMO_DIR, 'docs'), { recursive: true })

  writeJson(join(DEMO_DIR, 'agents.json'), {
    agents: [
      { id: 'agent-claude-code', name: 'claude-code', owner_id: 'user:alice', token: AGENT_TOKEN, env: 'prod', status: 'active' },
      { id: 'agent-cursor', name: 'cursor', owner_id: 'user:carol', token: 'demo-agent-token-other-555555', env: 'prod', status: 'active' },
    ],
  })
  writeJson(join(DEMO_DIR, 'approvers.json'), {
    approvers: [
      { id: 'ap-bob', username: 'bob', display_name: 'Bob（运维负责人）', password: 'bob-password-123', status: 'active' },
      { id: 'ap-carol', username: 'carol', display_name: 'Carol（数据负责人）', password: 'carol-password-123', status: 'active' },
      { id: 'user:alice', username: 'alice-owner', display_name: 'Alice（Agent 责任人）', password: 'alice-password-123', status: 'active' },
    ],
  })
  writeJson(join(DEMO_DIR, 'exec-env.json'), { DEMO_DB_PASSWORD: 'demo-only-not-a-real-credential' })
  writeFileSync(
    join(DEMO_DIR, 'docs', 'guide.md'),
    '# 演示文档\n\n这个文件用来演示 allow 类调用（只读 fs.read）。\n文档里出现 delete from 这个词，是为了演示「规则不误伤只读 grep 文档」。\n',
  )

  // 隔离一份 guardrail-kit（src + state），避免演示时改动内核仓库的 state
  const kitSource = resolve(process.env.GUARDRAIL_HOME || join(ROOT, '..', 'guardrail-kit'))
  if (!existsSync(join(kitSource, 'src', 'rules.mjs'))) {
    throw new Error(
      `找不到 guardrail-kit：${kitSource}\n` +
        '请把 receipt 与 guardrail-kit 克隆到 agent-gate 的同级目录，或用 GUARDRAIL_HOME 指定路径。',
    )
  }
  const kitTarget = join(DEMO_DIR, 'guardrail-kit')
  if (!existsSync(join(kitTarget, 'src', 'rules.mjs'))) {
    mkdirSync(kitTarget, { recursive: true })
    cpSync(join(kitSource, 'src'), join(kitTarget, 'src'), { recursive: true })
  }
  const stateDir = join(kitTarget, 'state')
  mkdirSync(stateDir, { recursive: true })
  if (!existsSync(join(stateDir, 'mode.json'))) {
    writeJson(join(stateDir, 'mode.json'), { mode: 'enforce', phase: 'normal' })
  }
  if (!existsSync(join(stateDir, 'allow-hosts.txt'))) writeFileSync(join(stateDir, 'allow-hosts.txt'), '')
  if (!existsSync(join(stateDir, 'protected-paths.json'))) writeJson(join(stateDir, 'protected-paths.json'), { protect: [], allow: [] })

  return { kitTarget, docsFile: join(DEMO_DIR, 'docs', 'guide.md') }
}

// ── MCP 调用 ───────────────────────────────────────────────
async function mcp(baseUrl, name, args) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${AGENT_TOKEN}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  })
  const body = await res.json()
  return body.result && body.result.structuredContent ? body.result.structuredContent : body
}

// ── 极简 Cookie 客户端（用于管理员切换审批方式）────────────
function makeClient(baseUrl) {
  const jar = new Map()
  const cookie = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  const absorb = (res) => {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    for (const item of list) {
      const pair = item.split(';')[0]
      const idx = pair.indexOf('=')
      if (idx > 0) jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim())
    }
  }
  return {
    async get(path) {
      const res = await fetch(`${baseUrl}${path}`, { headers: cookie() ? { cookie: cookie() } : {}, redirect: 'manual' })
      absorb(res)
      return { status: res.status, html: await res.text(), location: res.headers.get('location') || '' }
    },
    async postForm(path, form) {
      const res = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie() ? { cookie: cookie() } : {}) },
        body: new URLSearchParams(form).toString(),
        redirect: 'manual',
      })
      absorb(res)
      return { status: res.status, html: await res.text(), location: res.headers.get('location') || '' }
    },
  }
}

async function seed(gate, { docsFile }) {
  const baseUrl = gate.url
  const out = {}

  const ddl = await mcp(baseUrl, 'db.execute', { sql: 'DROP TABLE users' })
  out.denied = ddl.action === 'deny'

  // 默认演示目录在仓库内时使用相对路径，审计/截图里更干净；自定义目录则用绝对路径
  const rel = relative(ROOT, docsFile)
  const docsArg = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : docsFile
  const allow = await mcp(baseUrl, 'fs.read', { path: docsArg })
  out.allowed = allow.action === 'allow'

  const humanAsk = await mcp(baseUrl, 'db.execute', {
    sql: "UPDATE users SET status='migrated' WHERE id = 1",
    ticket_id: 'DEMO-1001',
  })
  out.pendingId = humanAsk.request_id || ''

  // 管理员把 db.execute 临时切到 AI 自动审批，生成一笔 AI 自动批准并闭环的示例
  const admin = makeClient(baseUrl)
  await admin.postForm('/ui/admin/login', { token: ADMIN_TOKEN })
  const policies = await admin.get('/ui/policies')
  const csrf = /name="_csrf" value="([^"]+)"/.exec(policies.html)?.[1] || ''
  await admin.postForm('/ui/tools/db.execute', { _csrf: csrf, approval_mode: 'ai', execution_mode: 'auto', ttl_sec: '900' })
  const aiAsk = await mcp(baseUrl, 'db.execute', {
    sql: "UPDATE orders SET status='archived' WHERE created_at < '2026-01-01'",
    ticket_id: 'DEMO-1002',
  })
  out.aiId = aiAsk.request_id || ''
  out.aiApproved = Boolean(aiAsk.auto_approved)
  // 切回人工审批（默认安全姿态），方便体验人工审批
  await admin.postForm('/ui/tools/db.execute', { _csrf: csrf, approval_mode: 'human', execution_mode: 'auto', ttl_sec: '900' })
  return out
}

function banner(url, seeded) {
  const line = '─'.repeat(62)
  console.log('')
  console.log(C.cyan(`┌─ agent-gate ${VERSION} 演示${' '.repeat(Math.max(0, 40 - String(VERSION).length))}${line.slice(0, 20)}┐`))
  console.log(`│ ${C.bold('控制台')}    ${C.green(url)}`)
  console.log(`│ ${C.bold('审批人')}    bob / bob-password-123${C.dim('（carol / carol-password-123；alice-owner 用来演示四眼原则）')}`)
  console.log(`│ ${C.bold('管理员')}    登录页切「管理员登录」Tab，令牌 ${C.yellow(ADMIN_TOKEN)}`)
  console.log(`│ ${C.bold('MCP 端点')}  ${url}/mcp  ·  Bearer ${AGENT_TOKEN}`)
  if (seeded) {
    console.log(`│ ${C.bold('演示数据')}  ${C.dim('待审批（人工）')} ${seeded.pendingId || '—'}  ·  ${C.dim('AI 自动批准并闭环')} ${seeded.aiId || '—'}  ·  拦截/放行各 1 条`)
  }
  console.log(`│ ${C.dim('重新初始化：npm run demo -- --reset    停止：Ctrl+C')}`)
  console.log(C.cyan(`└${line}┘`))
  console.log('')
}

async function main() {
  const { kitTarget, docsFile } = prepareDemoDir()
  const dbFile = join(DEMO_DIR, 'gate.sqlite')
  const freshDb = !existsSync(dbFile)

  let gate
  try {
    gate = await start({
      host: HOST,
      port: PORT,
      db: dbFile,
      agentsFile: join(DEMO_DIR, 'agents.json'),
      approversFile: join(DEMO_DIR, 'approvers.json'),
      guardrailHome: kitTarget,
      execEnvFile: join(DEMO_DIR, 'exec-env.json'),
      adminToken: ADMIN_TOKEN,
    })
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`端口 ${PORT} 已被占用：请先停止占用进程，或用 AGENT_GATE_PORT=8788 npm run demo`)
    } else {
      console.error(`启动失败：${String((err && err.message) || err)}`)
    }
    process.exit(1)
  }

  let seeded = null
  if (freshDb || RESET || gate.ctx.store.listAudit(1).length === 0) {
    seeded = await seed(gate, { docsFile })
  }
  banner(gate.url, seeded)

  await new Promise((resolvePromise) => {
    process.once('SIGINT', resolvePromise)
    process.once('SIGTERM', resolvePromise)
  })
  await gate.close()
  console.log('\n演示已停止。')
}

main().catch((err) => {
  console.error(String((err && err.stack) || err))
  process.exit(1)
})
