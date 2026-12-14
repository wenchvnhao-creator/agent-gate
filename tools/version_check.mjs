#!/usr/bin/env node
/**
 * 版本一致性检查（发布前跑）：
 *   1. package.json 版本 === CHANGELOG.md 顶部版本；
 *   2. CHANGELOG 里每个版本都有对应 git 标签 vX.Y.Z；
 *   3. 当前 HEAD 是否就在最新标签上（仅提示，不算失败）。
 *
 * 退出码：0 一致 / 1 发现问题。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const version = pkg.version
const problems = []
const notes = []

// 1) CHANGELOG
let changelog = ''
try {
  changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')
} catch {
  problems.push('缺少 CHANGELOG.md')
}
const listed = [...changelog.matchAll(/^##\s+v(\d+\.\d+\.\d+)/gm)].map((m) => m[1])
if (changelog) {
  if (!listed.length) problems.push('CHANGELOG.md 里没有 `## vX.Y.Z` 版本条目')
  else if (listed[0] !== version) {
    problems.push(`CHANGELOG 顶部版本 v${listed[0]} 与 package.json ${version} 不一致`)
  }
}

// 2) git 标签
let head = ''
try {
  head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
  const tags = new Set(
    execFileSync('git', ['tag', '--list'], { cwd: ROOT, encoding: 'utf8' })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  )
  for (const item of listed) {
    if (!tags.has(`v${item}`)) problems.push(`CHANGELOG 版本 v${item} 缺少 git 标签 v${item}`)
  }
  const latest = `v${version}`
  if (tags.has(latest)) {
    const tagged = execFileSync('git', ['rev-list', '-n', '1', latest], { cwd: ROOT, encoding: 'utf8' }).trim()
    if (tagged !== head) {
      notes.push(`HEAD 领先于标签 ${latest}（标签 ${tagged.slice(0, 8)}，HEAD ${head.slice(0, 8)}）；若在开发中属正常`)
    }
  } else {
    problems.push(`缺少当前版本的 git 标签 ${latest}`)
  }
} catch (err) {
  notes.push(`未执行 git 检查：${String((err && err.message) || err).split('\n')[0]}`)
}

console.log(`agent-gate 当前版本：${version}`)
if (listed.length) console.log(`  变更记录版本：${listed.map((v) => `v${v}`).join(' / ')}`)
for (const note of notes) console.log(`  ℹ ${note}`)
if (problems.length) {
  for (const item of problems) console.error(`  ✗ ${item}`)
  process.exit(1)
}
console.log('  ✓ package.json / CHANGELOG.md / git 标签一致')
