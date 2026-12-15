/* agent-gate 控制台 Service Worker
 *
 * 安全纪律：只缓存静态资源（CSS/JS/图标/manifest），且缓存名带版本号。
 * 绝不缓存控制台页面、审批单、审计记录、回执、/mcp 或任何带会话的内容；
 * 页面导航一律网络优先，离线时返回纯静态提示页（不含业务数据）。
 */
const VERSION = '__AG_VERSION__'
const CACHE = `agent-gate-static-${VERSION}`
const PRECACHE = [
  '/ui/static/app.css',
  '/ui/static/app.js',
  '/ui/static/theme.js',
  '/ui/static/logo.svg',
  '/ui/static/icon-192.png',
  '/ui/static/icon-512.png',
  '/ui/manifest.webmanifest',
]
const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>离线 · agent-gate</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d11;color:#e8ecf2;font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.box{max-width:420px;padding:32px 28px;border:1px solid #1f252e;border-radius:16px;background:#12151b;text-align:center}
h1{font-size:18px;margin:0 0 8px}
p{margin:0 0 14px;color:#a3adbb}
code{background:#171b22;border:1px solid #1f252e;border-radius:6px;padding:2px 6px}
a{color:#818cf8}
</style></head><body><div class="box">
<h1>当前处于离线状态</h1>
<p>控制台页面与审批数据需要连接网关，不会在本地缓存。请恢复网络后重试。</p>
<p><code>agent-gate</code> 网关服务仍会继续记录审计；恢复连接后刷新即可。</p>
<p><a href="/ui/">重新加载</a></p>
</div></body></html>`

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith('agent-gate-static-') && key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // 1) 静态资源：缓存优先（命中直接返回，未命中回落网络并写缓存）
  if (url.pathname.startsWith('/ui/static/') || url.pathname === '/ui/manifest.webmanifest') {
    event.respondWith(
      caches.match(req).then((hit) => {
        if (hit) return hit
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const clone = res.clone()
            caches.open(CACHE).then((cache) => cache.put(req, clone))
          }
          return res
        })
      }),
    )
    return
  }

  // 2) 页面导航：网络优先；离线时只返回静态提示页
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(
        () =>
          new Response(OFFLINE_HTML, {
            headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
          }),
      ),
    )
    return
  }

  // 3) 其他请求（/mcp、/ui/api/*、回执等）一律不拦截、不缓存
})
