/** 测试脚手架：临时目录 + 临时 SQLite + 临时工具/Agent 注册表，起一个真实 HTTP 网关。 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { start } from '../src/index.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = dirname(HERE)
export const GUARDRAIL_HOME = join(ROOT, '..', 'guardrail-kit')
export const RECEIPT_DIR = join(ROOT, '..', 'receipt')
export const RECEIPT_CLI = join(RECEIPT_DIR, 'cli.py')

export const TOKEN = 'test-agent-token-0123456789'
export const ADMIN = 'test-admin-token-9876543210'
export const OTHER_TOKEN = 'other-agent-token-5555555555'

export function defaultTools() {
  return {
    tools: {
      'fs.read': {
        description: 'read a file',
        argv: ['/bin/cat', '{path}'],
        inputSchema: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
          additionalProperties: false,
        },
      },
      'db.execute': {
        description: 'execute one SQL statement',
        argv: ['python3', join(ROOT, 'adapters', 'db_exec.py'), '{sql}'],
        inputSchema: {
          type: 'object',
          properties: { sql: { type: 'string' }, ticket_id: { type: 'string' } },
          required: ['sql'],
          additionalProperties: false,
        },
        plan: {
          precheck: ['python3', join(ROOT, 'adapters', 'precheck.py'), '{sql}'],
          preview: ['python3', join(ROOT, 'adapters', 'preview.py'), '{sql}'],
          expect_hits: 'auto',
          rollback: '按备份 CSV 还原',
          scope: 'record-only',
        },
      },
      bash: {
        description: 'run a shell-ish command (argv template, no shell)',
        argv: ['/bin/echo', '{command}'],
        inputSchema: {
          type: 'object',
          properties: { command: { type: 'string' } },
          required: ['command'],
          additionalProperties: false,
        },
      },
      'db.nocheck': {
        description: 'SQL tool without a plan block (used to prove fail-closed)',
        argv: ['python3', join(ROOT, 'adapters', 'db_exec.py'), '{sql}'],
        inputSchema: {
          type: 'object',
          properties: { sql: { type: 'string' } },
          required: ['sql'],
          additionalProperties: false,
        },
      },
      'db.badcheck': {
        description: 'SQL tool whose precheck always fails (used to prove plan fail-closed)',
        argv: ['python3', join(ROOT, 'adapters', 'db_exec.py'), '{sql}'],
        inputSchema: {
          type: 'object',
          properties: { sql: { type: 'string' } },
          required: ['sql'],
          additionalProperties: false,
        },
        plan: {
          precheck: ['python3', '-c', 'import sys;sys.exit(4)'],
          rollback: '按备份 CSV 还原',
          scope: 'record-only',
        },
      },
    },
  }
}

export async function startGate(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-gate-'))
  const agentsFile = join(dir, 'agents.json')
  writeFileSync(
    agentsFile,
    JSON.stringify({
      agents: [
        { id: 'agent-1', name: 'test-agent', owner_id: 'user:alice', token: TOKEN, env: 'prod', status: 'active' },
        { id: 'agent-2', name: 'disabled', owner_id: 'user:bob', token: 'disabled-token', env: 'prod', status: 'disabled' },
        { id: 'agent-3', name: 'other-agent', owner_id: 'user:carol', token: OTHER_TOKEN, env: 'prod', status: 'active' },
      ],
    }),
  )
  const toolsFile = join(dir, 'tools.json')
  writeFileSync(toolsFile, JSON.stringify(overrides.tools || defaultTools()))
  const gate = await start({
    host: '127.0.0.1',
    port: 0,
    db: join(dir, 'gate.sqlite'),
    agentsFile,
    toolsFile,
    adminToken: ADMIN,
    guardrailHome: GUARDRAIL_HOME,
    receiptCli: RECEIPT_CLI,
    receiptCwd: RECEIPT_DIR,
    receiptPython: 'python3',
    approvalTtlSec: 900,
    execTimeoutMs: 20000,
    policyMode: 'enforce',
    ...overrides,
  })
  return {
    ...gate,
    dir,
    token: TOKEN,
    adminToken: ADMIN,
    cleanup: async () => {
      await gate.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export async function rpc(gate, message, token = TOKEN) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${gate.url}/mcp`, { method: 'POST', headers, body: JSON.stringify(message) })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = { raw: text }
  }
  return { status: res.status, body: json }
}

export async function callTool(gate, name, args, token = TOKEN) {
  const res = await rpc(gate, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token)
  const payload = res.body && res.body.result ? res.body.result.structuredContent : null
  return { status: res.status, error: res.body && res.body.error ? res.body.error : null, payload, raw: res.body }
}

export async function adminGet(gate, path, token = ADMIN) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${gate.url}${path}`, { headers })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
