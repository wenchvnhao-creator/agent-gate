/**
 * 版本号单一事实源：一律读 package.json，不在源码里重复硬编码。
 *
 * 运行时可见性：
 *   · CLI：`node src/index.mjs --version`
 *   · HTTP：`GET /healthz` 的 version 字段
 *   · MCP：`initialize` 的 serverInfo.version
 *   · 发布校验：`npm run version:check`
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

export const VERSION = pkg.version
export const PACKAGE_NAME = pkg.name
