/**
 * 单元测试：哈希链 / 只追加约束 / argv 引用 / 工具注册表。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { canonicalJson, chainHash, quoteArgv, renderArgv, sha256Hex } from '../src/hash.mjs'
import { Registry } from '../src/registry.mjs'
import { Store } from '../src/store.mjs'

test('canonicalJson：键顺序不影响结果', () => {
  const a = canonicalJson({ b: 1, a: { y: 2, x: 3 } })
  const b = canonicalJson({ a: { x: 3, y: 2 }, b: 1 })
  assert.equal(a, b)
})

test('chainHash：排除 hash 与 seq，包含 prev_hash', () => {
  const base = { ts: 't', agent_id: 'a', action: 'deny', prev_hash: 'p' }
  const h1 = chainHash(base)
  const h2 = chainHash({ ...base, hash: 'x', seq: 42 })
  assert.equal(h1, h2)
  const h3 = chainHash({ ...base, prev_hash: 'other' })
  assert.notEqual(h1, h3)
  assert.equal(h1.length, 64)
})

test('quoteArgv：python shlex.split 能原样还原', () => {
  const argv = ['python3', '-c', "print('a b');import sys", '--flag', 'a$b`c', '', 'x=y', "it's"]
  const quoted = quoteArgv(argv)
  const res = spawnSync('python3', ['-c', 'import shlex,sys,json;print(json.dumps(shlex.split(sys.argv[1])))', quoted], {
    encoding: 'utf8',
  })
  assert.equal(res.status, 0, res.stderr)
  assert.deepEqual(JSON.parse(res.stdout), argv)
})

test('renderArgv：整占位符→一个元素，内嵌占位符→替换，缺参→跳过', () => {
  assert.deepEqual(renderArgv(['/bin/echo', '{msg}'], { msg: 'a b c' }), ['/bin/echo', 'a b c'])
  assert.deepEqual(renderArgv(['run', '--sql={sql}'], { sql: 'x' }), ['run', '--sql=x'])
  assert.deepEqual(renderArgv(['run', '{missing}', 'tail'], {}), ['run', 'tail'])
})

test('Store：审计只追加（UPDATE/DELETE 被数据库层拒绝）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-store-'))
  const store = new Store(join(dir, 'g.sqlite'))
  try {
    store.appendAudit({ ts: 't1', agentId: 'a', action: 'deny' })
    assert.throws(() => store.db.prepare('UPDATE audit_events SET action = ?').run('allow'), /append-only/)
    assert.throws(() => store.db.prepare('DELETE FROM audit_events').run(), /append-only/)
    assert.equal(store.listAudit(10).length, 1)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Store：哈希链健康 + 伪造插入会被 verifyChain 发现', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-chain-'))
  const store = new Store(join(dir, 'g.sqlite'))
  try {
    store.appendAudit({ ts: 't1', agentId: 'a', action: 'deny' })
    store.appendAudit({ ts: 't2', agentId: 'a', action: 'allow' })
    const healthy = store.verifyChain()
    assert.deepEqual(healthy.problems, [])
    assert.equal(healthy.events, 2)
    assert.equal(healthy.tail.length, 64)

    // 绕过应用层直接插入一条 prev_hash/hash 自洽但与链不符的记录
    store.db
      .prepare(
        `INSERT INTO audit_events (ts, agent_id, actor_id, action, tool, rule_id, request_id, payload_json, prev_hash, hash)
         VALUES ('t3','evil','', 'allow','','','','{}','bogus-prev','bogus-hash')`,
      )
      .run()
    const broken = store.verifyChain()
    assert.ok(broken.problems.length >= 1)
    assert.match(broken.problems.join('|'), /prev_hash|哈希/)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Store：Agent 令牌按 sha256 存储，停用后不可用', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-agent-'))
  const store = new Store(join(dir, 'g.sqlite'))
  try {
    store.upsertAgent({ id: 'a1', name: 'a1', ownerId: 'user:x', token: 'secret-token' })
    const row = store.getAgent('a1')
    assert.notEqual(row.token_sha256, 'secret-token')
    assert.equal(row.token_sha256, sha256Hex('secret-token'))
    assert.equal(store.agentByToken('secret-token').id, 'a1')
    assert.equal(store.agentByToken('wrong'), null)
    store.upsertAgent({ id: 'a1', name: 'a1', ownerId: 'user:x', token: 'secret-token', status: 'disabled' })
    assert.equal(store.agentByToken('secret-token'), null)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Store：审批单序号按天递增', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-approval-'))
  const store = new Store(join(dir, 'g.sqlite'))
  try {
    assert.equal(store.nextApprovalSeq('20261214'), 1)
    store.createApproval({
      id: 'REQ-20261214-001', agentId: 'a1', tool: 'db.execute', args: { sql: 'x' },
      commandSha256: 'c'.repeat(64), planPath: '/tmp/p.md', plan: { ready: true },
      createdAt: 'now', expiresAt: 'later',
    })
    assert.equal(store.nextApprovalSeq('20261214'), 2)
    assert.equal(store.getApproval('REQ-20261214-001').status, 'pending')
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Store：一次性执行令牌防重放、防篡改、过期', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-token-'))
  const store = new Store(join(dir, 'g.sqlite'))
  try {
    const fp = 'a'.repeat(64)
    const token = store.createExecToken({ requestId: 'REQ-1', commandSha256: fp, ttlSec: 60 })
    assert.equal(store.consumeExecToken('unknown', 'REQ-1', fp).ok, false)
    assert.equal(store.consumeExecToken(token.token, 'REQ-2', fp).ok, false)
    assert.equal(store.consumeExecToken(token.token, 'REQ-1', 'b'.repeat(64)).ok, false)
    assert.equal(store.consumeExecToken(token.token, 'REQ-1', fp).ok, true)
    const replay = store.consumeExecToken(token.token, 'REQ-1', fp)
    assert.equal(replay.ok, false)
    assert.match(replay.reason, /已被使用/)

    const expired = store.createExecToken({ requestId: 'REQ-2', commandSha256: fp, ttlSec: -1 })
    const out = store.consumeExecToken(expired.token, 'REQ-2', fp)
    assert.equal(out.ok, false)
    assert.match(out.reason, /过期/)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Registry：渲染 argv/plan，未登记返回 null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-reg-'))
  const file = join(dir, 'tools.json')
  writeFileSync(
    file,
    JSON.stringify({
      tools: {
        'db.execute': {
          argv: ['python3', 'exec.py', '{sql}'],
          plan: { precheck: ['python3', 'pre.py', '{sql}'], preview: ['python3', 'prev.py', '{sql}'], expect_hits: 3, rollback: 'r', scope: 'record-only' },
        },
        'fs.read': { argv: ['/bin/cat', '{path}'] },
      },
    }),
  )
  const reg = Registry.load(file)
  try {
    assert.deepEqual(reg.argvFor('db.execute', { sql: 'UPDATE t SET a=1 WHERE id=1' }), ['python3', 'exec.py', 'UPDATE t SET a=1 WHERE id=1'])
    assert.equal(reg.argvFor('nope', {}), null)
    const plan = reg.planFor('db.execute', { sql: 'x' })
    assert.deepEqual(plan.precheck, ['python3', 'pre.py', 'x'])
    assert.equal(plan.expectHits, 3)
    assert.equal(reg.planFor('fs.read', { path: '/x' }), null)
    assert.equal(reg.inputSchema('fs.read').additionalProperties, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Registry：非法注册表直接报错（缺 argv / argv 非字符串）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-reg-bad-'))
  try {
    const noArgv = join(dir, 'a.json')
    writeFileSync(noArgv, JSON.stringify({ tools: { bad: { description: 'x' } } }))
    assert.throws(() => Registry.load(noArgv), /argv/)
    const badType = join(dir, 'b.json')
    writeFileSync(badType, JSON.stringify({ tools: { bad: { argv: ['ok', 42] } } }))
    assert.throws(() => Registry.load(badType), /字符串数组/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
