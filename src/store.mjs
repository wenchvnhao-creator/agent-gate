/**
 * 中心审计库（node:sqlite，零第三方依赖）。
 *
 * 三条纪律：
 *   1. audit_events **只追加**：数据库层用 BEFORE UPDATE/DELETE 触发器直接 ABORT，
 *      不依赖应用层自觉；
 *   2. 每个事件带 prev_hash / hash 哈希链，verifyChain() 能发现改行、删行、重排；
 *   3. 写审计失败必须让上层 fail-closed（调用方负责拒绝），这里只负责抛错。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { canonicalJson, chainHash, sha256Hex } from './hash.mjs'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  token_sha256 TEXT NOT NULL,
  env TEXT NOT NULL DEFAULT 'prod',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  command_sha256 TEXT NOT NULL,
  plan_path TEXT NOT NULL DEFAULT '',
  plan_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  approver_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  decided_at TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  tool TEXT NOT NULL DEFAULT '',
  rule_id TEXT NOT NULL DEFAULT '',
  request_id TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  prev_hash TEXT NOT NULL DEFAULT '',
  hash TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS approval_requests_no_delete
BEFORE DELETE ON approval_requests
BEGIN SELECT RAISE(ABORT, 'approval_requests is append-only'); END;
`

export class Store {
  constructor(dbPath) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode=WAL;')
    this.db.exec('PRAGMA foreign_keys=ON;')
    this.db.exec(SCHEMA)
  }

  close() {
    this.db.close()
  }

  // ── agents ────────────────────────────────────────────────
  upsertAgent({ id, name, ownerId, token, env = 'prod', status = 'active' }) {
    const stmt = this.db.prepare(
      `INSERT INTO agents (id, name, owner_id, token_sha256, env, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, owner_id=excluded.owner_id,
         token_sha256=excluded.token_sha256, env=excluded.env, status=excluded.status`,
    )
    stmt.run(id, name, ownerId, sha256Hex(token), env, status, new Date().toISOString())
    return this.getAgent(id)
  }

  getAgent(id) {
    const row = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(id)
    return row || null
  }

  /** 令牌 → Agent；未命中返回 null（上层必须 401）。 */
  agentByToken(token) {
    if (!token) return null
    const row = this.db
      .prepare("SELECT * FROM agents WHERE token_sha256 = ? AND status = 'active'")
      .get(sha256Hex(token))
    return row || null
  }

  // ── audit（只追加 + 哈希链）────────────────────────────────
  appendAudit({ ts, agentId, actorId = '', action, tool = '', ruleId = '', requestId = '', payload = {} }) {
    const last = this.db.prepare('SELECT hash FROM audit_events ORDER BY seq DESC LIMIT 1').get()
    const prevHash = last ? last.hash : ''
    const event = {
      ts,
      agent_id: agentId,
      actor_id: actorId,
      action,
      tool,
      rule_id: ruleId,
      request_id: requestId,
      payload_json: canonicalJson(payload),
      prev_hash: prevHash,
    }
    const hash = chainHash(event)
    const info = this.db
      .prepare(
        `INSERT INTO audit_events (ts, agent_id, actor_id, action, tool, rule_id, request_id, payload_json, prev_hash, hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(event.ts, event.agent_id, event.actor_id, event.action, event.tool, event.rule_id, event.request_id,
        event.payload_json, event.prev_hash, hash)
    return { seq: Number(info.lastInsertRowid), hash, prevHash }
  }

  listAudit(limit = 50) {
    return this.db.prepare('SELECT * FROM audit_events ORDER BY seq DESC LIMIT ?').all(limit)
  }

  /** 校验哈希链与结构：返回问题列表（空 = 健康）。 */
  verifyChain() {
    const rows = this.db.prepare('SELECT * FROM audit_events ORDER BY seq ASC').all()
    const problems = []
    let expectedPrev = ''
    for (const row of rows) {
      if (row.prev_hash !== expectedPrev) {
        problems.push(`seq ${row.seq}: prev_hash 与上一行不一致（可能被删除或重排）`)
      }
      if (chainHash(row) !== row.hash) {
        problems.push(`seq ${row.seq}: 内容与哈希不符（可能被改动）`)
      }
      expectedPrev = row.hash
    }
    return { events: rows.length, tail: rows.length ? rows[rows.length - 1].hash : '', problems }
  }

  /** 检索中心审计（网关原生能力，替代对 receipt 事实源的直接检索）。 */
  searchAudit({ agentId = '', action = '', ruleId = '', term = '', since = '', until = '', limit = 50 } = {}) {
    const clauses = []
    const params = []
    if (agentId) { clauses.push('agent_id = ?'); params.push(agentId) }
    if (action) { clauses.push('action = ?'); params.push(action) }
    if (ruleId) { clauses.push('rule_id = ?'); params.push(ruleId) }
    if (term) { clauses.push('(payload_json LIKE ? OR action LIKE ? OR tool LIKE ?)'); params.push(`%${term}%`, `%${term}%`, `%${term}%`) }
    if (since) { clauses.push('ts >= ?'); params.push(since) }
    if (until) { clauses.push('ts <= ?'); params.push(until) }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    return this.db
      .prepare(`SELECT * FROM audit_events ${where} ORDER BY seq DESC LIMIT ?`)
      .all(...params, Number(limit) || 50)
  }

  // ── approvals ─────────────────────────────────────────────
  createApproval({ id, agentId, tool, args, commandSha256, planPath = '', plan = {}, createdAt, expiresAt }) {
    this.db
      .prepare(
        `INSERT INTO approval_requests
         (id, agent_id, tool, arguments_json, command_sha256, plan_path, plan_json, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(id, agentId, tool, canonicalJson(args || {}), commandSha256, planPath,
        JSON.stringify(plan), createdAt, expiresAt)
    return this.getApproval(id)
  }

  getApproval(id) {
    const row = this.db.prepare('SELECT * FROM approval_requests WHERE id = ?').get(id)
    return row || null
  }

  listApprovals(status = '', limit = 50) {
    if (status) {
      return this.db
        .prepare('SELECT * FROM approval_requests WHERE status = ? ORDER BY created_at DESC LIMIT ?')
        .all(status, limit)
    }
    return this.db.prepare('SELECT * FROM approval_requests ORDER BY created_at DESC LIMIT ?').all(limit)
  }

  nextApprovalSeq(day) {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM approval_requests WHERE id LIKE ?')
      .get(`REQ-${day}-%`)
    return Number(row.n) + 1
  }
}
