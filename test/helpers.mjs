/** 测试脚手架：临时目录 + 临时 SQLite + 临时工具/Agent/审批人注册表，起一个真实 HTTP 网关。 */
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
const RUN = join(RECEIPT_DIR, 'examples', 'run')

export const TOKEN = 'test-agent-token-0123456789'
export const OTHER_TOKEN = 'other-agent-token-5555555555'
export const ADMIN = 'test-admin-token-9876543210'
export const OWNER_ID = 'user:alice'
export const SECRET = 'SUPER-SECRET-DB-PASSWORD'

const PREVIEW_CODE = "import json,sys;print(json.load(open(sys.argv[1]))['items'])"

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
      'db.execute': {
        description: 'execute one SQL statement (policy-gated)',
        execution_mode: 'auto',
        ttl_sec: 900,
        argv: ['python3', join(RUN, 'migrate.py'), '{data}'],
        inputSchema: {
          type: 'object',
          properties: {
            sql: { type: 'string' },
            data: { type: 'string', description: 'target data file' },
            ticket_id: { type: 'string' },
          },
          required: ['sql'],
          additionalProperties: false,
        },
        plan: {
          precheck: ['python3', join(RUN, 'precheck.py'), '{data}'],
          preview: ['python3', '-c', PREVIEW_CODE, '{data}'],
          backup: ['python3', join(RUN, 'backup.py'), '{data}', '{__backup_to}'],
          backup_to: '{__backup_to}',
          verify: ['python3', join(RUN, 'verify.py'), '{data}'],
          expect_hits: 1,
          rollback: '按备份文件复制回去',
          scope: 'record-only',
        },
      },
      'db.nocheck': {
        description: 'SQL tool without a plan block (used to prove fail-closed)',
        argv: ['python3', join(ROOT, 'adapters', 'db_exec.py'), '{sql}'],
        inputSchema: {
          type: 'object',
          properties: { sql: { type: 'string' }, data: { type: 'string' } },
          required: ['sql'],
          additionalProperties: false,
        },
      },
      'db.badcheck': {
        description: 'SQL tool whose precheck always fails (used to prove plan fail-closed)',
        argv: ['python3', join(ROOT, 'adapters', 'db_exec.py'), '{sql}'],
        inputSchema: {
          type: 'object',
          properties: { sql: { type: 'string' }, data: { type: 'string' } },
          required: ['sql'],
          additionalProperties: false,
        },
        plan: {
          precheck: ['python3', '-c', 'import sys;sys.exit(4)'],
          backup: ['python3', join(RUN, 'backup.py'), '{data}', '{__backup_to}'],
          backup_to: '{__backup_to}',
          verify: ['python3', join(RUN, 'verify.py'), '{data}'],
          rollback: '按备份文件复制回去',
          scope: 'record-only',
        },
      },
    },
  }
}

export async function startGate(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-gate-'))
  const data = join(dir, 'data.json')
  writeFileSync(data, JSON.stringify({ items: [{ id: 1, name: 'bad name' }] }))

  const agentsFile = join(dir, 'agents.json')
  writeFileSync(
    agentsFile,
    JSON.stringify({
      agents: [
        { id: 'agent-1', name: 'test-agent', owner_id: OWNER_ID, token: TOKEN, env: 'prod', status: 'active' },
        { id: 'agent-2', name: 'disabled', owner_id: 'user:bob', token: 'disabled-token', env: 'prod', status: 'disabled' },
        { id: 'agent-3', name: 'other-agent', owner_id: 'user:carol', token: OTHER_TOKEN, env: 'prod', status: 'active' },
      ],
    }),
  )

  const approversFile = join(dir, 'approvers.json')
  writeFileSync(
    approversFile,
    JSON.stringify({
      approvers: [
        { id: 'ap-bob', username: 'bob', display_name: 'Bob', password: 'bob-password-123' },
        { id: 'ap-carol', username: 'carol', display_name: 'Carol', password: 'carol-password-123' },
        { id: OWNER_ID, username: 'alice-owner', display_name: 'Alice（Agent 责任人）', password: 'alice-password-123' },
      ],
    }),
  )

  const execEnvFile = join(dir, 'exec-env.json')
  writeFileSync(execEnvFile, JSON.stringify({ RECEIPT_TEST_DB_PASSWORD: SECRET }))

  const toolsFile = join(dir, 'tools.json')
  writeFileSync(toolsFile, JSON.stringify(overrides.tools || defaultTools()))

  const gate = await start({
    host: '127.0.0.1',
    port: 0,
    db: join(dir, 'gate.sqlite'),
    agentsFile,
    approversFile,
    toolsFile,
    execEnvFile,
    adminToken: ADMIN,
    guardrailHome: GUARDRAIL_HOME,
    receiptCli: RECEIPT_CLI,
    receiptCwd: RECEIPT_DIR,
    receiptPython: 'python3',
    approvalTtlSec: 900,
    execTimeoutMs: 30000,
    policyMode: 'enforce',
    ...overrides,
  })
  return {
    ...gate,
    dir,
    data,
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

export async function login(gate, username, password) {
  const res = await fetch(`${gate.url}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  const body = await res.json()
  return { status: res.status, body, token: body.token || '' }
}

export async function post(gate, path, body = {}, token = '') {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${gate.url}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}

export async function adminGet(gate, path, token = ADMIN) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${gate.url}${path}`, { headers })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
