/* agent-gate 控制台交互（无框架、无构建）：主题切换 / 倒计时 / 复制 / 沙盒演练 / 轻量轮询 */
(function () {
  'use strict'

  function $(sel, root) { return (root || document).querySelector(sel) }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)) }

  // ── 主题切换 ────────────────────────────────────────────
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme)
    try { localStorage.setItem('ag-theme', theme) } catch (e) {}
    $all('[data-theme-toggle]').forEach(function (el) {
      el.setAttribute('aria-label', theme === 'dark' ? '切换到浅色主题' : '切换到深色主题')
      el.setAttribute('title', theme === 'dark' ? '切换到浅色主题' : '切换到深色主题')
    })
  }
  applyTheme(document.documentElement.getAttribute('data-theme') || 'light')
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-theme-toggle]')
    if (!btn) return
    var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
    applyTheme(cur === 'dark' ? 'light' : 'dark')
  })

  // ── 表单二次确认 ────────────────────────────────────────
  document.addEventListener('submit', function (e) {
    var form = e.target
    if (form && form.getAttribute && form.getAttribute('data-confirm')) {
      if (!window.confirm(form.getAttribute('data-confirm'))) e.preventDefault()
    }
  })
  document.addEventListener('click', function (e) {
    var el = e.target.closest('a[data-confirm]')
    if (el && !window.confirm(el.getAttribute('data-confirm'))) {
      e.preventDefault()
      e.stopPropagation()
    }
  })

  // ── 倒计时（文本 + 进度条）───────────────────────────────
  function pad(n) { return n < 10 ? '0' + n : '' + n }
  function fmt(sec) {
    if (sec <= 0) return '已过期'
    if (sec < 3600) return Math.floor(sec / 60) + ':' + pad(sec % 60)
    var h = Math.floor(sec / 3600)
    return h + ':' + pad(Math.floor((sec % 3600) / 60)) + ':' + pad(sec % 60)
  }
  function tick() {
    var now = Date.now()
    $all('[data-expires]').forEach(function (el) {
      var target = Date.parse(el.getAttribute('data-expires'))
      if (isNaN(target)) return
      var total = parseFloat(el.getAttribute('data-total') || '0')
      var left = Math.max(0, Math.round((target - now) / 1000))
      var tone = left <= 0 ? 'expired' : left <= 180 ? 'warn' : 'ok'
      if (el.hasAttribute('data-countdown')) {
        el.textContent = fmt(left)
        el.classList.remove('warn', 'danger', 'ok')
        el.classList.add(tone === 'warn' ? 'warn' : tone === 'expired' ? 'danger' : 'ok')
      }
      var bar = el.closest ? el.closest('.timer-bar') : null
      if (bar && bar.firstElementChild) {
        var ratio = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0
        bar.firstElementChild.style.width = Math.round(ratio * 100) + '%'
        bar.classList.remove('warn', 'danger')
        if (tone === 'warn') bar.classList.add('warn')
        if (tone === 'expired') bar.classList.add('danger')
      }
      var block = el.closest ? el.closest('.count-block') : null
      if (block) {
        block.classList.remove('warn', 'danger', 'ok')
        block.classList.add(tone === 'warn' ? 'warn' : tone === 'expired' ? 'danger' : 'ok')
      }
    })
  }
  tick()
  setInterval(tick, 1000)

  // ── 一键复制 ────────────────────────────────────────────
  function markCopied(btn, label, ok) {
    if (!btn) return
    var old = btn.textContent
    btn.textContent = label
    btn.classList.toggle('done', Boolean(ok))
    setTimeout(function () {
      btn.textContent = old === '已复制' || btn.textContent === label ? '复制' : old
      btn.classList.remove('done')
    }, 1800)
  }
  function manualCopy(text, btn) {
    // 非安全上下文（非 localhost 的 http）：没有 Clipboard API，选中文本让用户手动复制
    try {
      var ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.focus()
      ta.select()
      markCopied(btn, '已选中，请按 ⌘/Ctrl+C', false)
      setTimeout(function () { if (ta.parentNode) ta.parentNode.removeChild(ta) }, 1500)
    } catch (e) {
      markCopied(btn, '复制失败', false)
    }
  }
  function copyText(text, btn) {
    if (!text) return
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { markCopied(btn, '已复制', true) },
        function () { manualCopy(text, btn) },
      )
      return
    }
    manualCopy(text, btn)
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-copy]')
    if (!btn) return
    var text = btn.getAttribute('data-copy') || ''
    if (!text && btn.getAttribute('data-copy-el')) {
      var el = $(btn.getAttribute('data-copy-el'))
      if (el) text = el.textContent
    }
    copyText(text, btn)
  })

  // ── Toast ───────────────────────────────────────────────
  function toast(msg, tone) {
    var wrap = $('.toast-wrap')
    if (!wrap) {
      wrap = document.createElement('div')
      wrap.className = 'toast-wrap'
      document.body.appendChild(wrap)
    }
    var el = document.createElement('div')
    el.className = 'toast ' + (tone || '')
    el.textContent = msg
    wrap.appendChild(el)
    setTimeout(function () { el.remove() }, 4200)
  }
  window.AG = { toast: toast }

  // ── 沙盒演练（首页）───────────────────────────────────
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-sandbox]')
    if (!btn) return
    var action = btn.getAttribute('data-sandbox')
    var csrfMeta = $('meta[name="csrf"]')
    var csrf = csrfMeta ? csrfMeta.getAttribute('content') : ''
    btn.disabled = true
    fetch('/ui/api/sandbox', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: action, _csrf: csrf }),
    })
      .then(function (r) { return r.json() })
      .then(function (data) {
        btn.disabled = false
        if (data && data.ok) {
          toast(data.message || '演练完成', 'ok')
          setTimeout(function () { window.location.reload() }, 650)
        } else {
          toast((data && data.error) || '演练失败', 'err')
        }
      })
      .catch(function () {
        btn.disabled = false
        toast('演练请求失败', 'err')
      })
  })

  // ── 标题：待审批数（桌面标签页/任务栏一眼可见）─────────
  function updateTitle(pending) {
    var base = document.title.replace(/^\(\d+\)\s*/, '')
    document.title = pending > 0 ? '(' + pending + ') ' + base : base
  }

  // ── 顶部/首页数字轻量轮询 ───────────────────────────────
  var liveRoot = $('#live-root')
  if (liveRoot && window.fetch) {
    var initialPending = parseInt(liveRoot.getAttribute('data-pending') || '-1', 10)
    if (initialPending >= 0) updateTitle(initialPending)
    setInterval(function () {
      if (document.hidden) return
      fetch('/ui/api/summary', { headers: { accept: 'application/json' } })
        .then(function (r) { return r.ok ? r.json() : null })
        .then(function (s) {
          if (!s) return
          $all('[data-live]').forEach(function (el) {
            var key = el.getAttribute('data-live')
            if (s[key] !== undefined) el.textContent = s[key]
          })
          if (typeof s.pending === 'number') updateTitle(s.pending)
          if (initialPending >= 0 && s.pending > initialPending && liveRoot.getAttribute('data-page') === 'dashboard') {
            window.location.reload()
          }
        })
        .catch(function () {})
    }, 8000)
  }

  // ── 桌面快捷键（g 总览 / a 审批 / u 审计 / r 回滚 / p 策略 / t 主题 / ? 帮助）──
  if (liveRoot) {
    document.addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      var t = e.target
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      var key = e.key
      if (key === '?') {
        toast('快捷键：g 总览 · a 审批 · u 审计 · r 回滚 · p 策略 · t 主题', '')
        return
      }
      if (key === 't') {
        var btn = $('[data-theme-toggle]')
        if (btn) btn.click()
        return
      }
      var map = { g: '/ui/', a: '/ui/approvals', u: '/ui/audit', r: '/ui/rollback', p: '/ui/policies' }
      if (map[key]) {
        e.preventDefault()
        if (window.location.pathname !== map[key]) window.location.href = map[key]
      }
    })
  }

  // ── PWA：注册 Service Worker（仅静态资源缓存；页面/审批/审计不缓存）──
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/ui/sw.js', { scope: '/ui/' }).catch(function () {})
    })
  }
})()
