import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import vm from 'node:vm'

const script = new vm.Script(readFileSync(new URL('../public/fullres-pilot.js', import.meta.url), 'utf8'))
const endpoint = 'https://frjl0123456789abcdeffedc.fullres-test.workers.dev/collect'
const start = 1797500000
const end = start + 604800
const ID = /^[a-f0-9]{32}$/

function browser() {
  const cfg = { endpoint, start: String(start), end: String(end) }
  const doc = Object.assign(new EventTarget(), {
    currentScript: { dataset: cfg },
    visibilityState: 'visible', prerendering: false, cookie: 'secret=value',
    referrer: 'https://private.invalid/patient?private=secret',
    scrollingElement: { scrollTop: 0, scrollHeight: 2000, clientHeight: 1000 }
  })
  const location = { origin: 'https://jsonlint.com', pathname: '/', search: '?private=secret' }
  const window = new EventTarget()
  window.top = window
  const nav = {}
  const reads = []
  function guard(obj, names) {
    for (const key of names) Object.defineProperty(obj, key, {
      get() { reads.push(key); throw Error('private data') }
    })
  }
  guard(doc, ['body','title','documentElement','querySelector','getElementById'])
  guard(window, ['localStorage','sessionStorage','fullres','_fullres_page_view_id','history'])
  guard(nav, ['clipboard','userAgent','sendBeacon'])
  guard(location, ['hash','href'])
  const requests = []
  const observers = new Map(), intervals = new Map(), timeouts = new Map()
  let now = start * 1000, seq = 0
  class PerformanceObserver {
    constructor(fn) { this.fn = fn; this.pending = [] }
    observe({ type, buffered }) {
      assert.equal(buffered, true)
      this.type = type
      observers.set(type, this)
    }
    takeRecords() { return this.pending }
    disconnect() { observers.delete(this.type) }
  }
  const ctx = vm.createContext({
    window, document:doc, location, navigator:nav, crypto:webcrypto,
    performance:{}, PerformanceObserver, URL, URLSearchParams,
    Date:{ now:()=>now },
    fetch(url,options) { requests.push([url,options]);return Promise.resolve() },
    setInterval(fn, ms) {
      assert.equal(ms, 30000)
      intervals.set(++seq, fn)
      return seq
    },
    clearInterval(id) { intervals.delete(id) },
    setTimeout(fn,ms) {
      assert.equal(ms,end * 1000 - now)
      timeouts.set(++seq,fn)
      return seq
    },
    clearTimeout(id) { timeouts.delete(id) }
  })
  function fire(target, type, props = {}) {
    target.dispatchEvent(Object.assign(new Event(type), props))
  }
  return {
    cfg, doc, location, nav, window, ctx, requests, intervals, timeouts, observers,
    install() { script.runInContext(ctx) },
    at(second) { now = second * 1000 },
    show(visible) { doc.visibilityState = visible?'visible':'hidden';fire(doc,'visibilitychange') },
    hide(persisted=false) { fire(window, 'pagehide', { persisted }) },
    restore() { fire(window, 'pageshow', { persisted:true }) },
    navigate() { fire(doc,'frnext:navigate') },
    action(detail) { fire(doc,'frnext:action',{detail}) },
    scroll(px) { doc.scrollingElement.scrollTop=px;fire(doc,'scrollend') },
    entries(type,...rows) {
      for (const row of rows) guard(row, ['target','element','url','name','sources'])
      observers.get(type).fn({ getEntries:()=>rows })
    },
    rows() {
      assert.deepEqual(reads,[])
      return requests.map(([url,options])=>{
        assert.equal(url,endpoint)
        assert.deepEqual(JSON.parse(JSON.stringify(options)),{
          method:'POST', mode:'cors', credentials:'omit', redirect:'error',
          referrerPolicy:'no-referrer', keepalive:true,
          headers:{'Content-Type':'text/plain;charset=UTF-8'},body:options.body
        })
        assert.doesNotMatch(options.body,/secret|private|patient|window|input|clipboard|jsonlint|http|userAgent/i)
        const row=JSON.parse(options.body)
        assert.deepEqual(Object.keys(row).sort(),
          'v event_id page_id kind action path_group ref_group lcp_ms inp_ms cls_milli ttfb_ms'.split(' ').sort())
        assert.match(row.event_id,ID)
        assert.match(row.page_id,ID)
        assert.equal(row.v,1)
        for (const key of ['lcp_ms','inp_ms','cls_milli','ttfb_ms']) {
          assert.ok(Number.isInteger(row[key]) && row[key]>=0 && row[key]<=120000)
          if (row.kind!=='vitals') assert.equal(row[key],0)
        }
        return row
      })
    },
    empty() {
      assert.equal(intervals.size+timeouts.size+observers.size,0)
      for (const type of ['visibilitychange','prerenderingchange','frnext:action','frnext:navigate','scrollend'])
        assert.equal(getEventListeners(doc,type).length,0)
      for (const type of ['pagehide','pageshow']) assert.equal(getEventListeners(window,type).length,0)
    }
  }
}

test('only exact production top-level pages and a valid single-week destination',()=>{
  for (const mutate of [
    b=>b.window.top={}, b=>b.location.origin='https://jsonlint.com.evil.test',
    b=>b.location.origin='https://www.jsonlint.com', b=>b.location.origin='http://jsonlint.com',
    b=>b.doc.currentScript=null, b=>b.cfg.start='abc', b=>b.cfg.end=String(end+1),
    b=>b.cfg.end=String(end-1), b=>b.at(start-1), b=>b.at(end),
    ...[endpoint+'/',endpoint+'?q=a',endpoint+'#frag',endpoint.replace('https','http'),
        endpoint.replace('.workers.dev','.workers.dev.example.org'), endpoint.replace('frjl','frjl0'),
        endpoint.replace('fullres-test','other.fullres-test'),endpoint.replace('/collect','/ingest')].map(x=>b=>b.cfg.endpoint=x)
  ]) {
    const b=browser();mutate(b);b.install()
    assert.deepEqual(b.rows(),[]);b.empty()
  }
})

test('opt-outs apply at initialization and to in-progress views',()=>{
  for (const mutate of [
    b=>b.nav.globalPrivacyControl=true, b=>b.nav.doNotTrack='1', b=>b.nav.msDoNotTrack=1,
    b=>b.window.doNotTrack='yes', b=>b.doc.cookie='x=1; disableFullresTracking=true',
    b=>b.doc.cookie='disableFullresTracking=1', b=>b.doc.cookie='disableFullresTracking=false; disableFullresTracking=true',
    b=>b.location.search='?x=1&disableFullresTracking=tr%75e',
    b=>b.location.search='?disableFullresTracking=false&disableFullresTracking=true',
    b=>Object.defineProperty(b.doc,'cookie',{get(){throw Error('blocked')}})
  ]) {
    const b=browser();mutate(b);b.install();assert.deepEqual(b.rows(),[]);b.empty()
    const c=browser();c.install();mutate(c);c.action('copy');c.hide()
    assert.deepEqual(c.rows().map(r=>r.kind),['pv']);c.empty()
  }
})

test('deduped installation, privacy projection, page IDs, first party SPA attribution',()=>{
  const b=browser()
  b.doc.cookie='disableFullresTracking=false; unrelated=secret'
  b.install();b.install();b.navigate()
  assert.equal(b.intervals.size,1)
  assert.equal(b.timeouts.size,1)
  b.action({ action:'copy',clipboard:'secret' });b.action('other');b.action('scroll25')
  for (const name of ['validate','format','copy']) b.action(name)
  for (const y of [1,249,250,256,500,750,1000,1000,700,750]) b.scroll(y)
  b.location.search='?secret=secret';b.navigate()
  b.location.pathname='/secret/editor';b.navigate();b.navigate();b.scroll(500)
  b.location.pathname='/';b.navigate()
  const rows=b.rows()
  assert.deepEqual(rows.map(x=>x.action||x.kind),['pv','validate','format','copy','scroll25','scroll50','scroll75','scroll100','pv','scroll50','pv'])
  assert.deepEqual(rows.filter(x=>x.kind==='pv').map(x=>[x.path_group,x.ref_group]),
    [['home','external'],['other','internal'],['home','internal']])
  assert.equal(rows[0].page_id,rows[7].page_id)
  assert.equal(rows[8].page_id,rows[9].page_id)
  assert.equal(new Set(rows.map(r=>r.page_id)).size,3)
  assert.equal(new Set(rows.map(r=>r.event_id)).size,rows.length)
  b.hide();b.empty()
})

test('visibility, prerender, restore and expiry do not leak or multiply timers',()=>{
  const b=browser()
  b.doc.prerendering=true;b.doc.referrer=''
  b.install();b.action('validate')
  assert.equal(b.rows().length,0);assert.equal(b.intervals.size,0)
  b.doc.prerendering=false;b.show(true);b.show(true)
  const tick=[...b.intervals.values()][0]
  assert.equal(b.intervals.size,1);tick()
  b.show(false);tick();b.action('copy');b.hide(true)
  assert.equal(b.intervals.size,0)
  b.show(true);b.restore();b.restore()
  assert.equal(b.intervals.size,1)
  const tick2=[...b.intervals.values()][0]
  tick2()
  b.at(end);tick2();b.action('copy');b.hide()
  assert.deepEqual(b.rows().map(r=>r.kind),['pv','ping','vitals','ping'])
  assert.equal(b.rows()[0].ref_group,'direct')
  b.empty()
  const c=browser();c.install();[...c.timeouts.values()][0]();c.empty()
  assert.equal(c.rows().length,1)
})

test('one bounded document metric sample, independent of SPA rerenders',()=>{
  const b=browser()
  b.doc.referrer='https://jsonlint.com/secret'
  b.install()
  b.entries('navigation',{ responseStart:311.01, activationStart:22 })
  b.entries('largest-contentful-paint',{ startTime:440 })
  b.observers.get('largest-contentful-paint').pending.push({startTime:1756.6})
  b.entries('layout-shift',{startTime:501,value:.08},{startTime:1400,value:.075},
    {startTime:1700,value:.4,hadRecentInput:true},{startTime:4000,value:.14})
  b.ctx.performance.interactionCount=56
  b.entries('event',{ interactionId:3, duration:240 },{interactionId:3,duration:190},
    {interactionId:5,duration:110},{interactionId:7,duration:77},{interactionId:0,duration:300})
  b.location.pathname='/secret';b.navigate();b.show(false);b.show(true);b.hide()
  const [first,second,last]=b.rows()
  assert.equal(first.ref_group,'internal')
  assert.notEqual(first.page_id,second.page_id)
  assert.deepEqual(last,{...first,kind:'vitals',event_id:last.event_id,lcp_ms:1757,cls_milli:155,ttfb_ms:289,inp_ms:110})
  assert.equal(b.rows().length,3);b.empty()
})

test('missing APIs, blocked fetch, rejected promises and broken metrics never break the host',async()=>{
  for (const fetch of [undefined,()=>{throw Error('blocked')},()=>Promise.reject(Error('blocked'))]) {
    const b=browser();b.ctx.fetch=fetch;b.ctx.PerformanceObserver=undefined
    b.install();b.action('format');b.hide();b.empty()
  }
  const b=browser();b.install()
  b.entries('navigation',{ responseStart:Infinity })
  b.entries('largest-contentful-paint',{startTime:-1})
  b.entries('layout-shift',{startTime:12,value:123456})
  b.entries('event',{interactionId:1,duration:NaN})
  b.hide()
  const last=b.rows().at(-1)
  assert.deepEqual([last.lcp_ms,last.inp_ms,last.cls_milli,last.ttfb_ms],[0,0,0,0])
  b.empty()
  await new Promise(resolve=>setImmediate(resolve))
})
