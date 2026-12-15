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

import { canonicalJson, chainHash, hashPassword, newSalt, randomToken, sha256Hex, verifyPassword } from './hash.mjs'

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
  expires_at TEXT NOT NULL,
  approval_mode TEXT NOT NULL DEFAULT 'human',
  rule_id TEXT NOT NULL DEFAULT '',
  ai_reason TEXT NOT NULL DEFAULT ''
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
CREATE TABLE IF NOT EXISTS approvers (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_sha256 TEXT PRIMARY KEY,
  approver_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS exec_tokens (
  token_sha256 TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  command_sha256 TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS backup_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL DEFAULT '',
  bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS receipt_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  md_path TEXT NOT NULL DEFAULT '',
  html_path TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  exit_code INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tool_policies (
  tool TEXT PRIMARY KEY,
  execution_mode TEXT NOT NULL DEFAULT 'auto',
  ttl_sec INTEGER NOT NULL DEFAULT 900,
  enabled INTEGER NOT NULL DEFAULT 1,
  approval_mode TEXT NOT NULL DEFAULT 'human'
);
`

/** 给已存在的库补列（M1 → M2 平滑升级）。 */
const MIGRATIONS = [
  ['approval_requests', 'execution_mode', "TEXT NOT NULL DEFAULT 'auto'"],
  ['approval_requests', 'ttl_sec', 'INTEGER NOT NULL DEFAULT 900'],
  ['approval_requests', 'confirmed_by', "TEXT NOT NULL DEFAULT ''"],
  ['approval_requests', 'executed_at', "TEXT NOT NULL DEFAULT ''"],
  ['approval_requests', 'exec_error', "TEXT NOT NULL DEFAULT ''"],
  // M3.2：审批方式（human / ai）+ 触发规则 + AI 判定说明
  ['approval_requests', 'approval_mode', "TEXT NOT NULL DEFAULT 'human'"],
  ['approval_requests', 'rule_id', "TEXT NOT NULL DEFAULT ''"],
  ['approval_requests', 'ai_reason', "TEXT NOT NULL DEFAULT ''"],
  ['tool_policies', 'approval_mode', "TEXT NOT NULL DEFAULT 'human'"],
]

export class Store {
  constructor(dbPath) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode=WAL;')
    this.db.exec('PRAGMA foreign_keys=ON;')
    this.db.exec(SCHEMA)
    for (const [table, column, decl] of MIGRATIONS) {
      const cols = this.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)
      if (!cols.includes(column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`)
    }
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

  listAgents() {
    return this.db.prepare('SELECT * FROM agents ORDER BY id ASC').all()
  }

  /** 只改状态，不动令牌（停用/启用）。 */
  setAgentStatus(id, status) {
    this.db.prepare('UPDATE agents SET status = ? WHERE id = ?').run(String(status), String(id))
    return this.getAgent(id)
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

  /** dry-run 观察期统计：近 N 天「本会拦截 / 本会询问」的次数。 */
  dryRunStats(sinceIso) {
    const rows = this.db
      .prepare("SELECT payload_json FROM audit_events WHERE action = 'dry_run_forward' AND ts >= ?")
      .all(sinceIso)
    let deny = 0
    let ask = 0
    for (const row of rows) {
      try {
        const payload = JSON.parse(row.payload_json || '{}')
        if (payload.verdict === 'deny') deny += 1
        else if (payload.verdict === 'ask') ask += 1
      } catch {
        /* 忽略损坏载荷 */
      }
    }
    return { deny, ask, total: rows.length }
  }

  /** 已执行变更列表（回滚页入口）。 */
  listExecutedApprovals(limit = 100) {
    return this.db
      .prepare("SELECT * FROM approval_requests WHERE status = 'executed' ORDER BY executed_at DESC LIMIT ?")
      .all(Number(limit) || 100)
  }

  countAudit(action, sinceIso = '') {
    if (sinceIso) {
      const row = this.db
        .prepare('SELECT COUNT(*) AS n FROM audit_events WHERE action = ? AND ts >= ?')
        .get(action, sinceIso)
      return Number(row.n)
    }
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM audit_events WHERE action = ?').get(action)
    return Number(row.n)
  }

  countApprovals(status) {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM approval_requests WHERE status = ?').get(status)
    return Number(row.n)
  }

  countExecuted(sinceIso = '') {
    if (sinceIso) {
      const row = this.db
        .prepare("SELECT COUNT(*) AS n FROM approval_requests WHERE status = 'executed' AND executed_at >= ?")
        .get(sinceIso)
      return Number(row.n)
    }
    return this.countApprovals('executed')
  }

  listApprovers() {
    return this.db.prepare('SELECT * FROM approvers ORDER BY id ASC').all()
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
  createApproval({
    id, agentId, tool, args, commandSha256, planPath = '', plan = {},
    createdAt, expiresAt, executionMode = 'auto', ttlSec = 900, approvalMode = 'human', ruleId = '',
  }) {
    this.db
      .prepare(
        `INSERT INTO approval_requests
         (id, agent_id, tool, arguments_json, command_sha256, plan_path, plan_json, status,
          created_at, expires_at, execution_mode, ttl_sec, approval_mode, rule_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, agentId, tool, canonicalJson(args || {}), commandSha256, planPath,
        JSON.stringify(plan), createdAt, expiresAt, executionMode, ttlSec, approvalMode, ruleId)
    return this.getApproval(id)
  }

  /** 状态流转：pending → approved / rejected / expired，以及 confirmed / executed 标记。 */
  updateApproval(id, fields) {
    const allowed = ['status', 'approver_id', 'decided_at', 'confirmed_by', 'executed_at', 'exec_error', 'ai_reason']
    const sets = []
    const params = []
    for (const key of allowed) {
      if (fields[key] !== undefined) {
        sets.push(`${key} = ?`)
        params.push(fields[key])
      }
    }
    if (!sets.length) return this.getApproval(id)
    this.db.prepare(`UPDATE approval_requests SET ${sets.join(', ')} WHERE id = ?`).run(...params, id)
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

  // ── approvers（M2 简单账号 + 口令，M4 换 OIDC）──────────────
  upsertApprover({ id, username, displayName = '', password, status = 'active' }) {
    const existing = this.approverByUsername(username)
    const salt = existing ? existing.password_salt : newSalt()
    const hash = hashPassword(password, salt)
    this.db
      .prepare(
        `INSERT INTO approvers (id, username, display_name, password_salt, password_hash, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET username=excluded.username, display_name=excluded.display_name,
           password_salt=excluded.password_salt, password_hash=excluded.password_hash, status=excluded.status`,
      )
      .run(id, username, displayName, salt, hash, status, new Date().toISOString())
    return this.approverByUsername(username)
  }

  approverByUsername(username) {
    return this.db.prepare('SELECT * FROM approvers WHERE username = ?').get(String(username)) || null
  }

  approverById(id) {
    return this.db.prepare('SELECT * FROM approvers WHERE id = ?').get(String(id)) || null
  }

  verifyApprover(username, password) {
    const row = this.approverByUsername(username)
    if (!row || row.status !== 'active') return null
    return verifyPassword(password, row.password_salt, row.password_hash) ? row : null
  }

  createSession(approverId, ttlSec = 3600) {
    const token = randomToken()
    const now = new Date()
    const expires = new Date(now.getTime() + ttlSec * 1000)
    this.db
      .prepare('INSERT INTO sessions (token_sha256, approver_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha256Hex(token), approverId, now.toISOString(), expires.toISOString())
    return { token, expiresAt: expires.toISOString() }
  }

  sessionByToken(token) {
    if (!token) return null
    const row = this.db.prepare('SELECT * FROM sessions WHERE token_sha256 = ?').get(sha256Hex(token))
    if (!row) return null
    if (new Date(row.expires_at).getTime() < Date.now()) {
      this.db.prepare('DELETE FROM sessions WHERE token_sha256 = ?').run(row.token_sha256)
      return null
    }
    return row
  }

  // ── 一次性执行令牌（绑定 command_sha256 + TTL，防篡改与重放）──
  createExecToken({ requestId, commandSha256, ttlSec = 900 }) {
    const token = randomToken()
    const now = new Date()
    const expires = new Date(now.getTime() + ttlSec * 1000)
    this.db
      .prepare(
        `INSERT INTO exec_tokens (token_sha256, request_id, command_sha256, issued_at, expires_at, used_at)
         VALUES (?, ?, ?, ?, ?, '')`,
      )
      .run(sha256Hex(token), requestId, commandSha256, now.toISOString(), expires.toISOString())
    return { token, expiresAt: expires.toISOString() }
  }

  /** 消费令牌：必须存在、未使用、未过期、request 与命令指纹都匹配。 */
  consumeExecToken(token, requestId, commandSha256) {
    if (!token) return { ok: false, reason: '缺少执行令牌' }
    const row = this.db.prepare('SELECT * FROM exec_tokens WHERE token_sha256 = ?').get(sha256Hex(token))
    if (!row) return { ok: false, reason: '执行令牌不存在' }
    if (row.request_id !== requestId) return { ok: false, reason: '执行令牌与审批单不匹配' }
    if (row.command_sha256 !== commandSha256) return { ok: false, reason: '执行令牌与命令指纹不符（疑似篡改）' }
    if (row.used_at) return { ok: false, reason: '执行令牌已被使用（禁止重放）' }
    if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false, reason: '执行令牌已过期' }
    this.db.prepare('UPDATE exec_tokens SET used_at = ? WHERE token_sha256 = ?').run(new Date().toISOString(), row.token_sha256)
    return { ok: true, row }
  }

  // ── 版本管理（回滚页面数据源）────────────────────────────────
  recordBackupVersion({ requestId, path, sha256 = '', bytes = 0, createdBy = '' }) {
    this.db
      .prepare(
        `INSERT INTO backup_versions (request_id, path, sha256, bytes, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(requestId, path, sha256, Number(bytes) || 0, new Date().toISOString(), createdBy)
  }

  recordReceiptVersion({ requestId, mdPath = '', htmlPath = '', status = '', exitCode = 0 }) {
    this.db
      .prepare(
        `INSERT INTO receipt_versions (request_id, md_path, html_path, status, exit_code, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(requestId, mdPath, htmlPath, status, Number(exitCode) || 0, new Date().toISOString())
  }

  listVersions(requestId) {
    return {
      backups: this.db.prepare('SELECT * FROM backup_versions WHERE request_id = ? ORDER BY id ASC').all(requestId),
      receipts: this.db.prepare('SELECT * FROM receipt_versions WHERE request_id = ? ORDER BY id ASC').all(requestId),
    }
  }

  // ── 工具策略（执行方式与 TTL，按工具配置）────────────────────
  upsertToolPolicy({ tool, executionMode = 'auto', ttlSec = 900, enabled = true, approvalMode = 'human' }) {
    this.db
      .prepare(
        `INSERT INTO tool_policies (tool, execution_mode, ttl_sec, enabled, approval_mode) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(tool) DO UPDATE SET execution_mode=excluded.execution_mode,
           ttl_sec=excluded.ttl_sec, enabled=excluded.enabled, approval_mode=excluded.approval_mode`,
      )
      .run(tool, executionMode, Number(ttlSec) || 900, enabled ? 1 : 0, approvalMode)
    return this.getToolPolicy(tool)
  }

  getToolPolicy(tool) {
    return this.db.prepare('SELECT * FROM tool_policies WHERE tool = ?').get(tool) || null
  }

  nextApprovalSeq(day) {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM approval_requests WHERE id LIKE ?')
      .get(`REQ-${day}-%`)
    return Number(row.n) + 1
  }
}
