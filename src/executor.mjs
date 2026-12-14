/**
 * 下游执行器：allow 之后真正转发工具调用。
 *
 * 纪律：
 *   · argv 逐元素传递，**绝不经过 shell**（与 receipt 的执行模型一致）；
 *   · 超时按失败处理；
 *   · 输出截断，避免把大结果整块塞进 MCP 响应与审计。
 */
import { spawn } from 'node:child_process'

const MAX_OUTPUT = 8000

function clip(text) {
  const value = String(text || '')
  return value.length > MAX_OUTPUT ? `${value.slice(0, MAX_OUTPUT)}…（已截断）` : value
}

export function execute(argv, { cwd, timeoutMs = 60000, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd: cwd || process.cwd(),
      env: env ? { ...process.env, ...env } : process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, exitCode: 127, stdout: '', stderr: `无法启动下游工具：${String(err.message || err)}`, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const exitCode = code === null ? 3 : Number(code)
      resolve({
        ok: exitCode === 0 && !timedOut,
        exitCode,
        stdout: clip(stdout),
        stderr: clip(stderr),
        timedOut,
      })
    })
  })
}
