/**
 * 哈希链与规范化：审计事件不可篡改的基础。
 *
 * - canonicalJson：键排序后的稳定 JSON，保证同一事件算出同一哈希；
 * - chainHash：prev_hash + 事件内容 → 本事件哈希（与 receipt 的 prev/h 模型一致）；
 * - sha256Hex：令牌与命令指纹。
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
}

export function newSalt() {
  return randomBytes(16).toString('hex')
}

/** 口令散列：scrypt + 每账号独立盐；不存明文，不存可逆值。 */
export function hashPassword(password, salt) {
  return scryptSync(String(password), String(salt), 64).toString('hex')
}

export function verifyPassword(password, salt, expectedHex) {
  try {
    const actual = Buffer.from(hashPassword(password, salt), 'hex')
    const expected = Buffer.from(String(expectedHex), 'hex')
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('hex')
}

export function sha256Hex(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

/**
 * 事件哈希：覆盖除 hash 与 seq 之外的全部字段（含 prev_hash）。
 * seq 由数据库自增分配，不属于事件内容，因此不参与哈希（否则回读校验必然不一致）。
 */
export function chainHash(event) {
  const payload = {}
  for (const key of Object.keys(event)) {
    if (key === 'hash' || key === 'seq') continue
    payload[key] = event[key]
  }
  return sha256Hex(canonicalJson(payload))
}

/**
 * 把 argv 拼成「Python shlex.split 能还原成同一 argv」的字符串。
 * receipt 的 --precheck/--backup 等参数接收字符串后用 shlex.split 切分，
 * 所以这里必须做 shell 级引用，但绝不经过 shell 执行。
 */
export function quoteArgv(argv) {
  return argv
    .map((item) => {
      const text = String(item)
      if (text === '') return "''"
      if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(text)) return text
      return `'${text.replace(/'/g, `'\\''`)}'`
    })
    .join(' ')
}

/** 工具注册表里的 {placeholder} 模板：每个占位符替换成**一个** argv 元素，不拼 shell。 */
export function renderArgv(template, args) {
  const out = []
  for (const item of template) {
    const text = String(item)
    const whole = /^\{([A-Za-z0-9_]+)\}$/.exec(text)
    if (whole) {
      const value = args ? args[whole[1]] : undefined
      if (value === undefined || value === null) continue
      out.push(String(value))
      continue
    }
    out.push(text.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key) => {
      const value = args ? args[key] : undefined
      return value === undefined || value === null ? '' : String(value)
    }))
  }
  return out
}
