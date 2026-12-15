/**
 * 启动入口：装配 store / registry / policy，播种 Agent 身份，然后起 HTTP 网关。
 */
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { assertReady, loadConfig, loadExecEnv } from './config.mjs'
import { loadPolicy } from './policy.mjs'
import { Registry } from './registry.mjs'
import { createGateServer } from './server.mjs'
import { Store } from './store.mjs'
import { VERSION } from './version.mjs'

function seedAgents(store, file) {
  if (!existsSync(file)) {
    process.stderr.write(`[agent-gate] 未找到 Agent 名单 ${file}（网关将拒绝所有调用；参考 config/agents.example.json）\n`)
    return 0
  }
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const agents = raw.agents || []
  for (const item of agents) {
    if (!item.id || !item.token || !item.owner_id) {
      throw new Error(`Agent 条目缺少 id/token/owner_id：${JSON.stringify(item.id || '?')}`)
    }
    store.upsertAgent({
      id: String(item.id),
      name: String(item.name || item.id),
      ownerId: String(item.owner_id),
      token: String(item.token),
      env: String(item.env || 'prod'),
      status: String(item.status || 'active'),
    })
  }
  return agents.length
}

function seedApprovers(store, file) {
  if (!existsSync(file)) {
    process.stderr.write(`[agent-gate] 未找到审批人名单 ${file}（将无法登录审批；参考 config/approvers.example.json）\n`)
    return 0
  }
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const approvers = raw.approvers || []
  for (const item of approvers) {
    if (!item.id || !item.username || !item.password) {
      throw new Error(`审批人条目缺少 id/username/password：${JSON.stringify(item.id || '?')}`)
    }
    store.upsertApprover({
      id: String(item.id),
      username: String(item.username),
      displayName: String(item.display_name || item.username),
      password: String(item.password),
      status: String(item.status || 'active'),
    })
  }
  return approvers.length
}

function seedToolPolicies(store, registry) {
  let count = 0
  for (const name of registry.names()) {
    if (store.getToolPolicy(name)) continue
    const defaults = registry.defaultsFor(name)
    store.upsertToolPolicy({
      tool: name,
      executionMode: defaults.executionMode,
      ttlSec: defaults.ttlSec,
      enabled: true,
      approvalMode: defaults.approvalMode || 'human',
    })
    count += 1
  }
  return count
}

export async function start(overrides = {}) {
  const cfg = loadConfig(overrides)
  assertReady(cfg)
  cfg.execEnv = { ...loadExecEnv(cfg), ...(overrides.execEnv || {}) }
  const store = new Store(cfg.db)
  const registry = Registry.load(cfg.toolsFile)
  const policy = await loadPolicy(cfg, store)
  const seeded = seedAgents(store, cfg.agentsFile)
  const approvers = seedApprovers(store, cfg.approversFile)
  const policies = seedToolPolicies(store, registry)
  const ctx = { cfg, store, registry, policy, version: VERSION }
  const server = createGateServer(ctx)
  await new Promise((resolve, reject) => {
    const onError = (err) => reject(err)
    server.once('error', onError)
    server.listen(cfg.port, cfg.host, () => {
      server.removeListener('error', onError)
      resolve()
    })
  })
  const address = server.address()
  return {
    ctx,
    server,
    port: address.port,
    url: `http://${cfg.host}:${address.port}`,
    seeded,
    approvers,
    policies,
    close: async () => {
      await new Promise((resolve) => server.close(resolve))
      store.close()
    },
  }
}

// 用 pathToFileURL 比较：路径含中文/空格时 import.meta.url 是百分号编码的，
// 直接拼 `file://${argv[1]}` 会永远不相等（CLI 入口静默不执行）。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--version') || process.argv.includes('-v')) {
    process.stdout.write(`agent-gate ${VERSION}\n`)
    process.exit(0)
  }
  start()
    .then((gate) => {
      process.stderr.write(
        `[agent-gate] v${VERSION} 监听 ${gate.url}｜Agent ${gate.seeded} 个｜审批人 ${gate.approvers} 个｜` +
          `规则 ${gate.ctx.policy.rulesVersion}｜` +
          `工具 ${gate.ctx.registry.names().length} 个｜策略 ${gate.ctx.policy.ready ? '就绪' : '故障（fail-closed）'}\n`,
      )
      const shutdown = async () => {
        await gate.close()
        process.exit(0)
      }
      process.on('SIGINT', shutdown)
      process.on('SIGTERM', shutdown)
    })
    .catch((err) => {
      process.stderr.write(`[agent-gate] 启动失败：${String((err && err.message) || err)}\n`)
      process.exit(1)
    })
}
