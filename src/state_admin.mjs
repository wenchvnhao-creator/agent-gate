/**
 * 策略控制台对 guardrail-kit 状态的读写（M3）。
 *
 * 只动 guardrail-kit/state/ 下的三个文件：
 *   mode.json / allow-hosts.txt / protected-paths.json
 * 写前校验类型与取值；失败即抛错，由上层返回 400/500。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function stateDir(cfg) {
  return join(cfg.guardrailHome, 'state')
}

export function readGuardrailState(cfg) {
  const dir = stateDir(cfg)
  const out = { mode: 'enforce', phase: 'normal', allowHosts: [], protectedPaths: [], protectedAllow: [] }
  if (!existsSync(dir)) return out
  try {
    const raw = JSON.parse(readFileSync(join(dir, 'mode.json'), 'utf8'))
    if (raw && (raw.mode === 'dry-run' || raw.mode === 'enforce')) out.mode = raw.mode
    if (raw && (raw.phase === 'normal' || raw.phase === 'freeze')) out.phase = raw.phase
  } catch {
    /* 缺失/损坏：按 enforce 展示（与 guardrail-kit fail-closed 语义一致） */
  }
  try {
    out.allowHosts = readFileSync(join(dir, 'allow-hosts.txt'), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.replace(/#.*$/, '').trim())
      .filter(Boolean)
  } catch {
    out.allowHosts = []
  }
  try {
    const raw = JSON.parse(readFileSync(join(dir, 'protected-paths.json'), 'utf8'))
    if (Array.isArray(raw.protect)) out.protectedPaths = raw.protect.filter((x) => typeof x === 'string' && x)
    if (Array.isArray(raw.allow)) out.protectedAllow = raw.allow.filter((x) => typeof x === 'string' && x)
  } catch {
    out.protectedPaths = []
    out.protectedAllow = []
  }
  return out
}

export function writeMode(cfg, mode) {
  if (mode !== 'dry-run' && mode !== 'enforce') {
    throw Object.assign(new Error('mode 只能是 dry-run 或 enforce'), { statusCode: 400 })
  }
  const dir = stateDir(cfg)
  mkdirSync(dir, { recursive: true })
  const current = readGuardrailState(cfg)
  writeFileSync(join(dir, 'mode.json'), JSON.stringify({ mode, phase: current.phase || 'normal' }, null, 2) + '\n')
  return readGuardrailState(cfg)
}

export function writeAllowHosts(cfg, text) {
  const dir = stateDir(cfg)
  mkdirSync(dir, { recursive: true })
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter(Boolean)
  writeFileSync(join(dir, 'allow-hosts.txt'), lines.length ? lines.join('\n') + '\n' : '')
  return lines
}

export function writeProtectedPaths(cfg, { protect = [], allow = [] }) {
  const clean = (list) => String(list || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  const payload = { protect: clean(protect), allow: clean(allow) }
  const dir = stateDir(cfg)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'protected-paths.json'), JSON.stringify(payload, null, 2) + '\n')
  return payload
}
