/**
 * 运行配置：全部来自环境变量，带安全默认值。
 *
 * 纪律：
 *   · 监听地址默认 127.0.0.1（不裸奔到公网）；
 *   · 管理面（/approvals、/audit）没有 AGENT_GATE_ADMIN_TOKEN 就直接 403；
 *   · 内核路径（guardrail-kit / receipt）可覆盖，便于容器与测试。
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = dirname(HERE)

function env(name, fallback) {
  const value = process.env[name]
  return value === undefined || value === '' ? fallback : value
}

export function loadConfig(overrides = {}) {
  const cfg = {
    host: env('AGENT_GATE_HOST', '127.0.0.1'),
    port: Number(env('AGENT_GATE_PORT', '8787')),
    db: resolve(env('AGENT_GATE_DB', join(ROOT, 'data', 'agent-gate.sqlite'))),
    adminToken: env('AGENT_GATE_ADMIN_TOKEN', ''),
    toolsFile: resolve(env('AGENT_GATE_TOOLS_FILE', join(ROOT, 'config', 'tools.json'))),
    agentsFile: resolve(env('AGENT_GATE_AGENTS_FILE', join(ROOT, 'config', 'agents.json'))),
    guardrailHome: resolve(env('GUARDRAIL_HOME', join(ROOT, '..', 'guardrail-kit'))),
    receiptCli: resolve(env('RECEIPT_CLI', join(ROOT, '..', 'receipt', 'cli.py'))),
    receiptPython: env('RECEIPT_PYTHON', 'python3'),
    receiptCwd: resolve(env('RECEIPT_CWD', join(ROOT, '..', 'receipt'))),
    approvalTtlSec: Number(env('AGENT_GATE_APPROVAL_TTL_SEC', '900')),
    execTimeoutMs: Number(env('AGENT_GATE_EXEC_TIMEOUT_MS', '60000')),
    policyMode: env('AGENT_GATE_POLICY_MODE', ''),
    maxBodyBytes: Number(env('AGENT_GATE_MAX_BODY_BYTES', String(1024 * 1024))),
    ...overrides,
  }
  return cfg
}

export function assertReady(cfg) {
  const problems = []
  if (!existsSync(cfg.guardrailHome)) problems.push(`找不到 guardrail-kit：${cfg.guardrailHome}（设置 GUARDRAIL_HOME）`)
  if (!existsSync(cfg.receiptCli)) problems.push(`找不到 receipt CLI：${cfg.receiptCli}（设置 RECEIPT_CLI）`)
  if (!existsSync(cfg.toolsFile)) problems.push(`找不到工具注册表：${cfg.toolsFile}（设置 AGENT_GATE_TOOLS_FILE）`)
  if (problems.length) {
    const err = new Error(`agent-gate 配置不完整：\n  - ${problems.join('\n  - ')}`)
    err.code = 'EGATECONFIG'
    throw err
  }
  return true
}
