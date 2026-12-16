// Fullres Next • JSONLint pilot. No identifier survives a document reload.
;(() => {
  'use strict'
  const doc = document
  const installed = Symbol.for('frnext.jsonlint.v1')
  const config = doc.currentScript?.dataset
  if (!config || doc[installed] || window.top !== window || location.origin !== 'https://jsonlint.com') return
  const { endpoint, start, end } = config
  if (!/^https:\/\/frjl[0-9a-f]{20}\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev\/collect$/.test(endpoint) ||
      !/^\d{10}$/.test(start) || !/^\d{10}$/.test(end) || end - start !== 604800) return

  const listeners = []
  const observers = []
  let timer, expiry, page, lastPath, firstPage, closed = false, suspended = false
  const thresholds = new Set()

  function listen(target, type, fn) {
    target.addEventListener(type, fn)
    listeners.push(() => target.removeEventListener(type, fn))
  }

  function stop() {
    closed = true
    clearTimeout(expiry)
    clearInterval(timer)
    for (const remove of listeners.splice(0)) remove()
    for (const [observer] of observers.splice(0)) observer.disconnect()
  }

  function eligible() {
    if (closed) return false
    try {
      const now = Date.now()
      const dnt = [navigator.doNotTrack, navigator.msDoNotTrack, window.doNotTrack]
      if (now >= start * 1000 && now < end * 1000 && !navigator.globalPrivacyControl &&
          !dnt.some(x => /^(1|yes|true)$/i.test(x)) &&
          !/(?:^|;\s*)disableFullresTracking=(?!false(?:;|$))/.test(doc.cookie) &&
          location.search.length <= 8192 &&
          new URLSearchParams(location.search).getAll('disableFullresTracking').every(x => x === 'false')) return true
    } catch {}
    stop()
    return false
  }

  function id() {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    return Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('')
  }

  function send(kind, action = '', view = page, metrics) {
    if (!view || !eligible()) return
    try {
      const body = JSON.stringify({
        v: 1, event_id: id(), page_id: view.id, kind, action,
        path_group: view.path, ref_group: view.source,
        lcp_ms: metrics?.lcp || 0, inp_ms: metrics?.inp || 0,
        cls_milli: metrics?.cls || 0, ttfb_ms: metrics?.ttfb || 0
      })
      fetch(endpoint, {
        method: 'POST', mode: 'cors', credentials: 'omit', redirect: 'error',
        referrerPolicy: 'no-referrer', keepalive: true,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body
      }).catch(() => {})
    } catch {}
  }

  // A single document sample, attributed to the first view. Read only numeric
  // performance fields. Never serialize an entry, DOM element, name or URL.
  const vitals = {}
  const bounded = n => Number.isFinite(n) && n >= 0 && n <= 120000 ? Math.round(n) : 0
  function observe(type, accept) {
    try {
      const observer = new PerformanceObserver(list => accept(list.getEntries()))
      observer.observe({ type, buffered: true, ...(type === 'event' ? { durationThreshold: 16 } : {}) })
      observers.push([observer, accept])
    } catch {}
  }
  function measure() {
    observe('navigation', entries => {
      for (const e of entries) vitals.ttfb = bounded(e.responseStart - (e.activationStart || 0))
    })
    observe('largest-contentful-paint', entries => {
      for (const e of entries) vitals.lcp = bounded(e.startTime)
    })
    let score = 0, since = 0, last = 0
    observe('layout-shift', entries => {
      for (const e of entries) {
        if (e.hadRecentInput || !Number.isFinite(e.value) || e.value < 0) continue
        if (!score || e.startTime - last >= 1000 || e.startTime - since >= 5000) {
          since = e.startTime
          score = 0
        }
        last = e.startTime
        score += e.value
        vitals.cls = Math.max(vitals.cls || 0, bounded(score * 1000))
      }
    })
    // Approximate INP with the ten slowest interactions. Missing timing is zero.
    const slow = []
    observe('event', entries => {
      for (const e of entries) {
        if (!e.interactionId) continue
        const ms = bounded(e.duration)
        const prior = slow.find(x => x.id === e.interactionId)
        if (prior) prior.ms = Math.max(prior.ms, ms)
        else slow.push({ id: e.interactionId, ms })
        slow.sort((a, b) => b.ms - a.ms)
        if (slow.length > 10) slow.pop()
      }
      const skip = Math.floor((performance.interactionCount || 0) / 50)
      if (slow.length) vitals.inp = slow[Math.min(skip, slow.length - 1)].ms
    })
  }

  function flush() {
    if (!firstPage) return
    for (const [observer, accept] of observers.splice(0)) {
      try { accept(observer.takeRecords()) } catch {}
      observer.disconnect()
    }
    send('vitals', '', firstPage, vitals)
    firstPage = undefined
  }

  function visible() {
    return !suspended && !doc.prerendering && doc.visibilityState === 'visible'
  }

  function navigate() {
    if (!eligible() || !visible() || lastPath === location.pathname) return
    try {
      const initial = !page
      let source = 'internal'
      if (initial) {
        source = 'direct'
        if (doc.referrer) source = new URL(doc.referrer).origin === location.origin ? 'internal' : 'external'
      }
      page = { id: id(), path: location.pathname === '/' ? 'home' : 'other', source }
      lastPath = location.pathname
      thresholds.clear()
      send('pv')
      if (initial && !closed) {
        firstPage = page
        measure()
      }
      clearInterval(timer)
      if (!closed) timer = setInterval(() => { if (visible()) send('ping') }, 30000)
    } catch { stop() }
  }

  function visibility() {
    if (!eligible()) return
    if (!visible()) {
      clearInterval(timer)
      timer = undefined
      flush()
      return
    }
    navigate()
    if (!closed && page && timer === undefined) {
      timer = setInterval(() => { if (visible()) send('ping') }, 30000)
    }
  }

  if (!eligible()) return
  doc[installed] = true
  expiry = setTimeout(stop, end * 1000 - Date.now())
  listen(doc, 'frnext:navigate', navigate)
  listen(doc, 'frnext:action', e => {
    if (visible() && ['validate', 'format', 'copy'].includes(e.detail)) send('event', e.detail)
  })
  listen(doc, 'scrollend', e => {
    if (!visible() || !page || e.target !== doc) return
    const root = doc.scrollingElement
    if (!root || root.scrollHeight <= root.clientHeight) return
    const percent = root.scrollTop * 100 / (root.scrollHeight - root.clientHeight)
    const mark = [100, 75, 50, 25].find(n => percent >= n)
    if (mark && !thresholds.has(mark)) {
      thresholds.add(mark)
      send('event', 'scroll' + mark)
    }
  })
  listen(doc, 'visibilitychange', visibility)
  listen(doc, 'prerenderingchange', visibility)
  listen(window, 'pagehide', e => {
    suspended = true
    visibility()
    if (!e.persisted) stop()
  })
  listen(window, 'pageshow', () => {
    suspended = false
    visibility()
  })
  visibility()
})()
