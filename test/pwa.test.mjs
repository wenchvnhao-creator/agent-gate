/**
 * 鸿蒙 PC / 桌面客户端 PWA 能力：manifest、图标、Service Worker、桌面快捷键、打印样式。
 * 约束：SW 只缓存静态资源，绝不缓存审批/审计/回执页面与 /mcp。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createBrowser, startGate } from './helpers.mjs'

async function getRaw(url) {
  const res = await fetch(url)
  const buf = Buffer.from(await res.arrayBuffer())
  return { status: res.status, type: res.headers.get('content-type') || '', buf, text: buf.toString('utf8') }
}

test('PWA manifest：名称/作用域/standalone/图标/快捷方式齐全且可达', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())

  const res = await fetch(`${gate.url}/ui/manifest.webmanifest`)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') || '', /manifest\+json/)
  const manifest = await res.json()
  assert.match(manifest.name, /agent-gate/)
  assert.equal(manifest.start_url, '/ui/')
  assert.equal(manifest.scope, '/ui/')
  assert.equal(manifest.display, 'standalone')
  assert.ok(manifest.theme_color && manifest.background_color)

  const sizes = manifest.icons.map((i) => i.sizes)
  assert.ok(sizes.includes('192x192'))
  assert.ok(sizes.includes('512x512'))
  assert.ok(manifest.icons.some((i) => (i.purpose || '').includes('maskable')))
  for (const icon of manifest.icons) {
    const r = await getRaw(`${gate.url}${icon.src}`)
    assert.equal(r.status, 200, `${icon.src} 应可访问`)
    assert.match(r.type, /image\/png/)
    assert.ok(r.buf.length > 2000, `${icon.src} 不应为空`)
  }

  const shortcuts = manifest.shortcuts.map((s) => s.url)
  assert.ok(shortcuts.some((u) => u.startsWith('/ui/approvals')))
  assert.ok(shortcuts.some((u) => u === '/ui/audit'))
  assert.ok(shortcuts.some((u) => u === '/ui/rollback'))
})

test('Service Worker：版本化缓存、只缓存静态资源、页面离线提示页', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())

  const sw = await getRaw(`${gate.url}/ui/sw.js`)
  assert.equal(sw.status, 200)
  assert.match(sw.type, /javascript/)
  assert.match(sw.text, /agent-gate-static-/)
  assert.match(sw.text, new RegExp(gate.ctx.cfg && gate.version ? gate.version.replace(/\./g, '\\.') : '0\\.'))
  assert.match(sw.text, /\/ui\/static\/app\.css/)
  assert.match(sw.text, /\/ui\/static\/icon-512\.png/)
  assert.match(sw.text, /req\.mode === 'navigate'/)
  assert.match(sw.text, /OFFLINE_HTML/)
  assert.match(sw.text, /不需要在本地缓存|不会在本地缓存|不会在本地缓存/)
  // 安全约束：页面与 API 不进缓存（只在 /ui/static/ 与 manifest 分支写入缓存）
  assert.doesNotMatch(sw.text, /cache\.put\(req[\s\S]*\/ui\/approvals/)
})

test('HTML 接入 PWA：manifest / theme-color / apple-touch-icon / 快捷键提示', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())
  const browser = createBrowser(gate)

  const login = await browser.get('/ui/login')
  assert.match(login.html, /rel="manifest" href="\/ui\/manifest\.webmanifest"/)
  assert.match(login.html, /name="theme-color"/)
  assert.match(login.html, /rel="apple-touch-icon"/)

  await browser.post('/ui/login', { username: 'bob', password: 'bob-password-123' })
  const dash = await browser.get('/ui/')
  assert.match(dash.html, /rel="manifest" href="\/ui\/manifest\.webmanifest"/)
  assert.match(dash.html, /name="theme-color"/)
  assert.match(dash.html, /桌面快捷键/)
  assert.match(dash.html, /<code>g<\/code> 总览/)
})

test('客户端资源：快捷键 / Service Worker 注册 / 打印样式 / 图标', async (t) => {
  const gate = await startGate({ isolateState: true })
  t.after(() => gate.cleanup())

  const js = await getRaw(`${gate.url}/ui/static/app.js`)
  assert.equal(js.status, 200)
  assert.match(js.text, /serviceWorker\.register\('\/ui\/sw\.js'/)
  assert.match(js.text, /addEventListener\('keydown'/)
  assert.match(js.text, /g: '\/ui\/', a: '\/ui\/approvals'/)
  assert.match(js.text, /updateTitle/)

  const css = await getRaw(`${gate.url}/ui/static/app.css`)
  assert.match(css.text, /@media print/)
  assert.match(css.text, /\.sidebar, \.topbar/)

  const icon = await getRaw(`${gate.url}/ui/static/icon-512.png`)
  assert.equal(icon.status, 200)
  assert.match(icon.type, /image\/png/)
  assert.ok(icon.buf.length > 10000)

  const logo = await getRaw(`${gate.url}/ui/static/logo.svg`)
  assert.equal(logo.status, 200)
  assert.match(logo.text, /<svg/)
})
