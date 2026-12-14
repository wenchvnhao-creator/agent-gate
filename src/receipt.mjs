/**
 * 调用 receipt CLI（--json 契约，M0 提供），供网关生成影响预览与受控执行。
 *
 * 约定（M0 验收时确认）：
 *   · stdout 非空 → JSON.parse(stdout)；
 *   · stdout 为空（如前置 Refused 异常）→ 用 stderr 作为错误原因；
 *   · 退出码契约 0/1/2/3 原样透传给调用方判断。
 */
import { spawn } from 'node:child_process'

export function runReceipt(cfg, argv, { timeoutMs, extraEnv } = {}) {
  const limit = timeoutMs || cfg.execTimeoutMs || 60000
  return new Promise((resolve) => {
    const child = spawn(cfg.receiptPython, [cfg.receiptCli, ...argv], {
      cwd: cfg.receiptCwd,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        ...(cfg.execEnv || {}),
        ...(extraEnv || {}),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, limit)
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, exitCode: 2, payload: null, error: `无法启动 receipt：${String(err.message || err)}`, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const exitCode = code === null ? 3 : Number(code)
      let payload = null
      let error = ''
      const text = stdout.trim()
      if (text) {
        try {
          payload = JSON.parse(text)
        } catch (err) {
          error = `receipt 输出不是合法 JSON：${String(err.message || err)}`
        }
      } else {
        error = stderr.trim() || `receipt 退出码 ${exitCode}，无输出`
      }
      resolve({ ok: !error && exitCode === 0, exitCode, payload, error, timedOut, stderr: stderr.trim() })
    })
  })
}

/** 调 receipt plan --json 生成影响预览（只读，不写事实源、不改数据）。 */
export async function receiptPlan(
  cfg,
  { intent, precheckArgv, expectHits, previewArgv, rollback, scope, out, ticketId, by, commandArgv, logDir, cwd },
) {
  const argv = ['plan', '--json', '--intent', intent, '--rollback', rollback, '--scope', scope, '--out', out]
  // 日志目录必须按网关隔离：receipt 的日志文件名是固定的（plan-precheck.out.log），
  // 留空会落到 receipt 仓库共享目录，并发时互相覆盖导致「预检未报告命中数」。
  if (logDir) argv.push('--log-dir', logDir)
  if (cwd) argv.push('--cwd', cwd)
  if (precheckArgv) argv.push('--precheck', precheckArgv)
  if (expectHits !== undefined && expectHits !== null && expectHits !== '') argv.push('--expect-hits', String(expectHits))
  if (previewArgv) argv.push('--preview', previewArgv)
  if (ticketId) argv.push('--ticket-id', ticketId)
  if (by) argv.push('--by', by)
  // 真正要执行的命令只写进方案（receipt plan 不执行它），供审批人看清「会跑什么」
  if (Array.isArray(commandArgv) && commandArgv.length) argv.push('--', ...commandArgv)
  return runReceipt(cfg, argv)
}
