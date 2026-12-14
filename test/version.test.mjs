/**
 * 版本一致性与 CLI 入口测试：
 *   · package.json 是单一事实源；CHANGELOG 顶部版本必须一致；
 *   · /healthz、MCP serverInfo、`--version` 运行时都报告同一版本；
 *   · `node src/index.mjs` 真的能启动并响应（修复中文路径下入口守卫不匹配的回归）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { rpc, startGate } from './helpers.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(HERE)
const GUARDRAIL_HOME = join(ROOT, '..', 'guardrail-kit')
const RECEIPT_DIR = join(ROOT, '..', 'receipt')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const VERSION = pkg.version

test('版本号：package.json 为合法 SemVer，且与 CHANGELOG 顶部一致', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/)
  const changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')
  const top = /^##\s+v(\d+\.\d+\.\d+)/m.exec(changelog)
  assert.ok(top, 'CHANGELOG.md 必须有 `## vX.Y.Z` 版本条目')
  assert.equal(top[1], VERSION)
})

test('运行时版本：/healthz 与 MCP initialize 报告同一版本', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const health = await (await fetch(`${gate.url}/healthz`)).json()
  assert.equal(health.version, VERSION)
  const init = await rpc(gate, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  assert.equal(init.body.result.serverInfo.version, VERSION)
})

test('CLI：--version 输出 agent-gate <version> 并以 0 退出', () => {
  const res = spawnSync(process.execPath, ['src/index.mjs', '--version'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(res.status, 0)
  assert.equal(res.stdout.trim(), `agent-gate ${VERSION}`)
})

test('CLI：node src/index.mjs 能真正启动并响应 /healthz（中文路径回归）', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-gate-cli-'))
  const env = {
    ...process.env,
    AGENT_GATE_PORT: '0',
    AGENT_GATE_HOST: '127.0.0.1',
    AGENT_GATE_DB: join(dir, 'gate.sqlite'),
    AGENT_GATE_AGENTS_FILE: join(dir, 'missing-agents.json'),
    AGENT_GATE_APPROVERS_FILE: join(dir, 'missing-approvers.json'),
    // 显式固定内核路径：同进程里其他测试会改写 process.env.GUARDRAIL_HOME
    GUARDRAIL_HOME,
    RECEIPT_CLI: join(RECEIPT_DIR, 'cli.py'),
    RECEIPT_CWD: RECEIPT_DIR,
  }
  const child = spawn(process.execPath, ['src/index.mjs'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`CLI 启动超时：${stderr}`)), 15000)
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
      const match = /监听 (http:\/\/127\.0\.0\.1:\d+)/.exec(stderr)
      if (match) {
        clearTimeout(timer)
        resolve(match[1])
      }
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code !== null && code !== 0) reject(new Error(`CLI 提前退出（${code}）：${stderr}`))
    })
  })
  t.after(async () => {
    child.kill('SIGTERM')
    await new Promise((resolve) => child.once('exit', resolve))
    rmSync(dir, { recursive: true, force: true })
  })
  const health = await (await fetch(`${url}/healthz`)).json()
  assert.equal(health.ok, true)
  assert.equal(health.version, VERSION)
  assert.equal(health.policy_ready, true)
})
