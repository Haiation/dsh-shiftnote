// Offline harness for lib/client.js (error auto-paste watcher, scratchpad note
// with to-dos, header task capsule + work slip). Uses a tiny fake DOM + hooks
// runtime; no dependencies. Run with `node scripts/test-client.cjs`.
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const assert = require('assert')

const ROOT = path.resolve(__dirname, '..')
const src = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let passed = 0
function ok(name) { passed++; console.log('  ok ' + passed + ' - ' + name) }
function section(name) { console.log('\n# ' + name) }

// ---------------------------------------------------------------- fake DOM --
const observers = []
const winListeners = { error: [], unhandledrejection: [] }
const storage = new Map()

class El {
  constructor(tag, attrs, children) {
    this.nodeType = 1
    this.tag = tag
    this.attrs = attrs || {}
    this.children = []
    this.parentNode = null
    this.visible = true
    for (const c of children || []) this.append(c)
  }
  append(child) {
    const node = typeof child === 'string' ? { nodeType: 3, textContent: child, parentNode: null } : child
    node.parentNode = this
    this.children.push(node)
    return node
  }
  getAttribute(name) { return name in this.attrs ? String(this.attrs[name]) : null }
  setAttribute(name, value) { this.attrs[name] = String(value) }
  get tagName() { return String(this.tag).toUpperCase() }
  get textContent() { let out = ''; for (const c of this.children) out += c.textContent; return out }
  get isConnected() { let p = this; while (p) { if (p === document.body) return true; p = p.parentNode } return false }
  getClientRects() {
    if (!this.isConnected) return []
    let p = this
    while (p && p.nodeType === 1) { if (p.visible === false) return []; p = p.parentNode }
    return [{}]
  }
  getBoundingClientRect() {
    if (this.rect) return this.rect
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
  }
  focus() { document.activeElement = this }
  select() {}
  setSelectionRange() {}
  _matchesOne(sel) {
    let m
    if ((m = /^\[class\*="([^"]+)"\]$/.exec(sel))) return (this.getAttribute('class') || '').includes(m[1])
    if ((m = /^\[role="([^"]+)"\]$/.exec(sel))) return this.getAttribute('role') === m[1]
    if (sel === '[class]') return this.getAttribute('class') !== null
    if ((m = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(sel))) {
      const value = this.getAttribute(m[1])
      return m[2] === undefined ? value !== null : value === m[2]
    }
    throw new Error('unsupported selector: ' + sel)
  }
  matches(sel) { return sel.split(',').some((s) => this._matchesOne(s.trim())) }
  closest(sel) { let p = this; while (p && p.nodeType === 1) { if (p.matches(sel)) return p; p = p.parentNode } return null }
  querySelectorAll(sel) {
    const out = []
    const walk = (n) => { for (const c of n.children || []) { if (c.nodeType === 1) { if (c.matches(sel)) out.push(c); walk(c) } } }
    walk(this)
    return out
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
}

const document = {
  documentElement: { lang: 'zh-CN', clientWidth: 1280, clientHeight: 720 },
  body: new El('body', {}, []),
  baseURI: 'http://127.0.0.1:2705/',
  activeElement: null,
  createElement(tag) { return new El(tag, {}, []) },
  querySelectorAll(sel) {
    const out = []
    if (this.body.matches(sel)) out.push(this.body)
    return out.concat(this.body.querySelectorAll(sel))
  },
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null },
}

class FakeMutationObserver {
  constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this) }
  observe(target, opts) { this.target = target; this.opts = opts; this.disconnected = false }
  disconnect() { this.disconnected = true }
}
function emitAdded(nodes) {
  for (const ob of observers.slice()) if (!ob.disconnected) ob.cb([{ addedNodes: nodes }])
}

// --------------------------------------------------------------- fake React --
function makeReact() {
  const slots = []
  const effects = []
  let i = 0
  let pending = false
  let props = null
  let vnode = null
  let unmounted = false
  let Component = null
  const react = {
    Fragment: 'Fragment',
    createElement(type, p, ...children) {
      const vnode = { type, props: Object.assign({}, p || {}, { children }) }
      // The header capsule/popover read DOM rects, and the note editor reads
      // selectionEnd and restores focus/caret after inserting a skeleton.
      // Hand those refs a tiny fake element so tests can exercise both paths.
      if (p && p.ref && typeof p.ref === 'object' && p.ref.current == null &&
          (p['data-dsh-shiftnote-task-dock'] || p['data-dsh-shiftnote-task-dock-pop'] || p.className === 'dsh-sp-textarea')) {
        p.ref.current = new El(p.className === 'dsh-sp-textarea' ? 'textarea' : 'ref', { class: p.className || '' }, [])
      }
      return vnode
    },
    createPortal(node, container) { return { type: 'portal', props: { container, children: node } } },
    useState(init) {
      const k = i++
      if (!(k in slots)) slots[k] = { value: typeof init === 'function' ? init() : init }
      const set = (v) => {
        const cur = slots[k].value
        const next = typeof v === 'function' ? v(cur) : v
        if (!Object.is(next, cur)) { slots[k].value = next; pending = true }
      }
      return [slots[k].value, set]
    },
    useRef(init) { const k = i++; if (!(k in slots)) slots[k] = { current: init }; return slots[k] },
    useEffect(fn, deps) {
      // Run effects eagerly (in hook order) so nested function components
      // re-executed by walk() get the same lifecycle semantics as a render.
      const k = i++
      const prev = slots[k]
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))
      if (!changed) return
      if (prev && typeof prev.cleanup === 'function') { try { prev.cleanup() } catch (error) {} }
      let cleanup
      try { cleanup = fn() } catch (error) { cleanup = undefined }
      slots[k] = { deps, cleanup }
    },
    useCallback(fn) { return fn },
  }
  function render(nextProps) {
    if (unmounted) return vnode
    if (nextProps) props = nextProps
    pending = false
    i = 0
    effects.length = 0
    vnode = Component(props)
    return vnode
  }
  return {
    react,
    resetHooks() { i = 0 },
    mount(C, p) { Component = C; props = p; render(); return vnode },
    rerender(p) { if (p) props = p; render() },
    click(button) { assert(button && button.props && typeof button.props.onClick === 'function', 'button has onClick'); button.props.onClick() },
    unmount() { unmounted = true; for (const s of slots) if (s && typeof s.cleanup === 'function') s.cleanup() },
    get pending() { return pending },
    get vnode() { return vnode },
  }
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) { for (const n of node) walk(n, visit); return }
  if (typeof node.type === 'function') {
    // expand nested function components (body wrapper, icons) so tests can
    // inspect the rendered tree; their hooks go through the active runtime.
    if (typeof activeReset === 'function') activeReset()
    walk(node.type(node.props), visit)
    return
  }
  if (node.props) {
    visit(node)
    walk(node.props.children, visit)
  }
}
function find(vnode, pred) { const hits = []; walk(vnode, (n) => { if (pred(n)) hits.push(n) }); return hits }

// ------------------------------------------------------------ load the bundle --
let registered = null
let activeReact = null
let activeReset = null
const reactDelegating = {
  Fragment: 'Fragment',
  createElement(...a) { return activeReact.createElement(...a) },
  createPortal(...a) { return activeReact.createPortal(...a) },
  useState(...a) { return activeReact.useState(...a) },
  useRef(...a) { return activeReact.useRef(...a) },
  useEffect(...a) { return activeReact.useEffect(...a) },
  useCallback(fn) { return fn },
}
const hostSync = []
const clipboardWrites = []
let fakeHandoffSlot = { revision: 0, snapshot: null }
function resetFakeHandoff() { fakeHandoffSlot = { revision: 0, snapshot: null } }
function fakeHandoffStatus() {
  const snapshot = fakeHandoffSlot.snapshot
  if (!snapshot) return { state: 'empty', autoResume: false, ttlMs: 0, savedAt: 0, renewedAt: null, expiresAt: 0, remainingMs: 0 }
  const now = Date.now()
  const ttlMs = snapshot.ttlMs || 24 * 60 * 60 * 1000
  const anchorAt = snapshot.renewedAt || snapshot.savedAt
  const expiresAt = Number.isSafeInteger(snapshot.expiresAt) && snapshot.expiresAt > anchorAt
    ? snapshot.expiresAt
    : anchorAt + ttlMs
  const remainingMs = expiresAt - now
  const state = anchorAt > now + 5 * 60000 ? 'clock' : now >= expiresAt ? 'expired' : 'active'
  return {
    state, autoResume: state === 'active',
    ttlMs, savedAt: snapshot.savedAt, renewedAt: snapshot.renewedAt || null,
    expiresAt, remainingMs,
  }
}
function sameFakeSnapshot(left, right) {
  if (!left || !right) return false
  return ['id', 'text', 'fromSessionId', 'savedAt', 'generatedAt', 'stamp'].every((key) => left[key] === right[key]) &&
    left.ttlMs === right.ttlMs
}
function fakeHandoffResponse(method, body) {
  const reply = (status, data) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(data) })
  const current = () => ({ ok: true, revision: fakeHandoffSlot.revision, snapshot: fakeHandoffSlot.snapshot, status: fakeHandoffStatus() })
  const conflict = (error) => reply(409, { ok: false, error, revision: fakeHandoffSlot.revision, snapshot: fakeHandoffSlot.snapshot, status: fakeHandoffStatus() })
  if (!method || method === 'GET') return reply(200, current())
  if (method !== 'POST' || !body || typeof body !== 'object') return reply(400, { ok: false })
  if (body.action === 'publish' && body.snapshot && typeof body.snapshot.id === 'string') {
    if (fakeHandoffSlot.snapshot && fakeHandoffSlot.snapshot.id === body.snapshot.id) {
      if (sameFakeSnapshot(fakeHandoffSlot.snapshot, body.snapshot)) return reply(200, current())
      return conflict('handoff conflict')
    }
    if (body.expectedRevision !== fakeHandoffSlot.revision) return conflict('handoff conflict')
    const now = Date.now()
    const ttlMs = body.snapshot.ttlMs || 24 * 60 * 60 * 1000
    fakeHandoffSlot = {
      revision: fakeHandoffSlot.revision + 1,
      snapshot: { ...JSON.parse(JSON.stringify(body.snapshot)), renewedAt: now, expiresAt: now + ttlMs },
    }
    return reply(200, current())
  }
  if (body.action === 'clear' && typeof body.snapshotId === 'string') {
    if (fakeHandoffSlot.snapshot === null) return reply(200, current())
    if (body.expectedRevision !== fakeHandoffSlot.revision || fakeHandoffSlot.snapshot.id !== body.snapshotId) {
      return conflict('handoff conflict')
    }
    fakeHandoffSlot = { revision: fakeHandoffSlot.revision + 1, snapshot: null }
    return reply(200, current())
  }
  if (body.action === 'renew' && typeof body.snapshotId === 'string') {
    let snapshot = fakeHandoffSlot.snapshot
    if (!snapshot || body.expectedRevision !== fakeHandoffSlot.revision || snapshot.id !== body.snapshotId) return conflict('handoff conflict')
    const before = fakeHandoffStatus()
    if (before.state !== 'active') return conflict('handoff not renewable')
    const now = Date.now()
    snapshot = {
      ...snapshot,
      ttlMs: snapshot.ttlMs || before.ttlMs,
      renewedAt: now,
      expiresAt: before.expiresAt + 24 * 60 * 60 * 1000,
    }
    fakeHandoffSlot = { revision: fakeHandoffSlot.revision + 1, snapshot: JSON.parse(JSON.stringify(snapshot)) }
    return reply(200, current())
  }
  return reply(400, { ok: false })
}
const windowObj = {
  __ModuleLoader__: { load(def) { registered = def } },
  innerWidth: 1280,
  innerHeight: 720,
  location: { href: 'http://127.0.0.1:2705/' },
  localStorage: {
    getItem(k) { return storage.has(k) ? storage.get(k) : null },
    setItem(k, v) { storage.set(k, String(v)) },
    removeItem(k) { storage.delete(k) },
  },
  addEventListener(type, fn) { (winListeners[type] || (winListeners[type] = [])).push(fn) },
  removeEventListener(type, fn) { const a = winListeners[type] || []; const idx = a.indexOf(fn); if (idx !== -1) a.splice(idx, 1) },
}
const sandbox = {
  window: windowObj,
  document,
  navigator: {
    clipboard: {
      writeText(text) { clipboardWrites.push(String(text)); return Promise.resolve() },
    },
  },
  MutationObserver: FakeMutationObserver,
  setTimeout, clearTimeout, setInterval, clearInterval,
  console, WeakSet, Promise,
  URL,
  fetch(path, options) {
    let body = null
    try { body = JSON.parse(options && options.body ? options.body : 'null') } catch (error) { body = options && options.body }
    const pathname = String(path).split('?')[0]
    hostSync.push({ path: pathname, url: String(path), method: options && options.method, body })
    if (pathname === '/dsh-shiftnote/handoff') return fakeHandoffResponse(options && options.method, body)
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) })
  },
}
vm.runInNewContext(src, sandbox, { filename: 'lib/client.js' })
assert(registered && registered.id === 'dsh-shiftnote', 'client module registered')

let dictionaries = null
let headerComponent = null
const headerComponents = {}
let tabBodyComponent = null
let tabTypeOptions = null
const fakeCtx = {
  effect(fn) { try { return fn() } catch (e) { return undefined } },
  locale: {
    register(ns, dicts) { dictionaries = dicts; return () => {} },
    bind(ns) { return (key, params) => { let text = dictionaries.zh[key]; if (text === undefined) text = key; if (params) text = text.replace(/\{(\w+)\}/g, (m, k) => params[k] !== undefined ? String(params[k]) : m); return text } },
  },
  sidebarRightTabs: { register(options) { tabTypeOptions = options; return () => {} } },
  slots: {
    inject(name, fn) { return fn() },
    register(opts, component) {
      if (opts.name === 'conversation.session.header.utilities') {
        headerComponents[opts.id] = component
        if (opts.id === 'dsh-shiftnote-error-watch') headerComponent = component
      }
      if (opts.name === 'sidebar.right.pane.tab') tabBodyComponent = component
      return () => {}
    },
  },
}
const exportsObj = registered.factory((name) => reactDelegating)
exportsObj.apply(fakeCtx)
assert.strictEqual(headerComponents['dsh-shiftnote-error-watch'], undefined, 'error auto-paste watcher is not registered')
assert(typeof headerComponents['dsh-shiftnote-task-card'] === 'function', 'task card component registered')
assert(typeof tabBodyComponent === 'function', 'scratchpad tab body component registered')
assert(tabTypeOptions && tabTypeOptions.id === 'dsh-shiftnote' && tabTypeOptions.keepMounted === true, 'sidebar tab type registered (keepMounted)')

// Fresh runtime factory for a mounted watcher with a live draft store.
function mountWatcher(opts) {
  const store = { draft: opts.draft || '', calls: [] }
  const rt = makeReact()
  activeReact = rt.react
  activeReset = rt.resetHooks
  const t = (key, params) => { let text = dictionaries.zh[key]; if (text === undefined) text = key; if (params) text = text.replace(/\{(\w+)\}/g, (m, k) => params[k] !== undefined ? String(params[k]) : m); return text }
  const baseProps = {
    t,
    sessionId: opts.sessionId || 's1',
    inputActions: { setDraft(next) { store.calls.push(next); store.draft = next } },
    useInput(sel) { return sel({ draft: store.draft }) },
  }
  rt.mount(headerComponent, baseProps)
  const settle = () => { rt.rerender(Object.assign({}, baseProps, { useInput: (sel) => sel({ draft: store.draft }) })) }
  return { rt, store, settle, baseProps }
}
function button(rt) { return find(rt.vnode, (n) => n.type === 'button')[0] }
function row({ title, message, code, hidden, maxTokens } = {}) {
  const kids = []
  if (title !== undefined) kids.push(new El('span', { class: 'LOmM4q_turnErrorTitle' }, [title]))
  if (message !== undefined) kids.push(new El('span', { class: 'LOmM4q_turnErrorMessage' }, [message]))
  if (code !== undefined) kids.push(new El('code', { class: 'LOmM4q_turnErrorCode' }, [code]))
  if (maxTokens !== undefined) kids.push(new El('span', { class: 'LOmM4q_maxTokensTitle' }, [maxTokens]))
  const r = new El('div', { class: 'LOmM4q_turnErrorRow', role: 'status' }, kids)
  if (hidden) r.visible = false
  return r
}
function toast(text, { success = false, hidden = false, role = 'alert' } = {}) {
  const kids = []
  if (success) kids.push(new El('span', { class: 'IeL-4W_icon IeL-4W_success' }))
  kids.push(new El('span', { class: 'IeL-4W_text' }, [text]))
  const t = new El('div', Object.assign({ class: 'IeL-4W_toast' }, role ? { role } : {}), kids)
  if (hidden) t.visible = false
  return t
}
function attach(node) { document.body.append(node); return node }
function detach(node) {
  if (!node || !node.parentNode) return
  const i = node.parentNode.children.indexOf(node)
  if (i !== -1) node.parentNode.children.splice(i, 1)
}

// ------------------------------------------------ client UI test utilities --
function tZh(key, params) {
  let text = dictionaries.zh[key]
  if (text === undefined) text = key
  if (params) text = text.replace(/\{(\w+)\}/g, (m, k) => params[k] !== undefined ? String(params[k]) : m)
  return text
}
function byClass(vnode, cls) {
  return find(vnode, (n) => typeof n.props.className === 'string' && n.props.className.split(/\s+/).includes(cls))
}
function vtext(node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(vtext).join('')
  if (node.props) return vtext(node.props.children)
  return ''
}
function buttonByText(rt, text) {
  return find(rt.vnode, (n) => n.type === 'button' && vtext(n).includes(text))[0]
}
function byData(rt, attr) {
  return find(rt.vnode, (n) => n.props && n.props[attr] !== undefined)[0]
}
function keyEvent(key) {
  return { key, preventDefault() {}, nativeEvent: { isComposing: false, keyCode: key === 'Enter' ? 13 : 27 } }
}

// Mount the real scratchpad tab body (Note) against the fake hooks runtime.
function mountNote(opts) {
  opts = opts || {}
  const store = { draft: opts.draft || '', calls: [] }
  const rt = makeReact(); activeReact = rt.react; activeReset = rt.resetHooks
  const baseProps = {
    t: tZh,
    sessionId: opts.sessionId || 's1',
    inputActions: { setDraft(next) { store.calls.push(next); store.draft = next } },
    useInput(sel) { return sel({ draft: store.draft }) },
    useTabInfo() { return { tab: { visible: opts.visible !== false } } },
  }
  rt.mount(tabBodyComponent, baseProps)
  // Body is a thin wrapper around Note; settle re-renders and re-executes the
  // nested function components (hooks + effects) like a committed React pass.
  const settle = () => { rt.rerender(baseProps); walk(rt.vnode, () => {}) }
  settle()
  return { rt, store, baseProps, settle }
}

// Flush the real async fetch queue used by the host handoff slot. The fake
// React runtime is deliberately synchronous, so each resolved promise needs a
// committed rerender before the next queued operation can observe its result.
async function flushNote(note, rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await sleep(0)
    note.settle()
  }
}

// Mount the header capsule + popover against a controllable session/chat state.
function mountTaskCard(opts) {
  opts = opts || {}
  const state = { running: opts.running !== false, snapshot: opts.snapshot || null }
  const rt = makeReact(); activeReact = rt.react; activeReset = rt.resetHooks
  const baseProps = {
    t: tZh,
    sessionId: opts.sessionId || 's1',
    useSession(sel) { return sel({ running: state.running }) },
    useChat(sel) { return sel(state.snapshot) },
  }
  rt.mount(headerComponents['dsh-shiftnote-task-card'], baseProps)
  const settle = () => { rt.rerender(baseProps); walk(rt.vnode, () => {}) }
  return { rt, state, baseProps, settle }
}
function dockCapsule(rt) { return find(rt.vnode, (n) => n.props && n.props['data-dsh-shiftnote-task-dock'])[0] }
function dockPop(rt) { return byClass(rt.vnode, 'dsh-sp-pop')[0] }
function fireWin(type, event) { for (const fn of (winListeners[type] || []).slice()) fn(event || {}) }
function argsOf(obj) {
  return { has: (key) => key in obj, text: (key) => (typeof obj[key] === 'string' ? obj[key] : undefined) }
}
function pad2(n) { return String(n).padStart(2, '0') }
function dayText(timestamp) {
  const d = new Date(timestamp)
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

async function main() {
  section('bundle + registration')
  ok('client module loads and registers a header utilities component')
  {
    const missing = Object.keys(dictionaries.zh).filter((k) => typeof dictionaries.en[k] !== 'string')
    assert.deepStrictEqual(missing, [], 'en dictionary covers every zh key')
    ok('zh / en dictionaries carry the same keys (to-dos + task card included)')
  }

  // The upstream error-watcher cases are omitted: this fork has no auto-paste watcher.
  section('scratchpad to-dos: add / toggle / edit / delete / persistence')
  {
    storage.clear(); hostSync.length = 0
    const { rt, settle } = mountNote({ sessionId: 's1' })
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todos-empty').length, 1, 'empty to-do state shown')
    assert(vtext(byClass(rt.vnode, 'dsh-sp-todos-empty')[0]).includes('还没有待办'), 'empty hint text')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '0/0', 'counter starts at 0/0')

    // typing shows the add button; Enter while an IME is composing must not add
    let input = byClass(rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onChange({ target: { value: ' 买牛奶 ' } })
    settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo-addbtn').length, 1, 'add button appears once text is typed')
    input = byClass(rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onKeyDown({ key: 'Enter', preventDefault() {}, nativeEvent: { isComposing: true, keyCode: 229 } })
    settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo').length, 0, 'IME-composing Enter is ignored')

    // normal Enter adds, trimming the text and clearing the draft
    input = byClass(rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onKeyDown(keyEvent('Enter'))
    settle()
    let items = byClass(rt.vnode, 'dsh-sp-todo')
    assert.strictEqual(items.length, 1, 'one to-do added')
    assert(vtext(items[0]).includes('买牛奶'), 'to-do text added (trimmed)')
    assert(items[0].props['data-todo-id'], 'to-do has an id')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo-input')[0].props.value, '', 'draft cleared after add')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '0/1', 'counter 0/1')
    let stored = JSON.parse(storage.get('dsh-shiftnote.v1.s1'))
    assert.strictEqual(stored.todos.length, 1, 'to-do stored in localStorage')
    assert.strictEqual(stored.todos[0].text, '买牛奶')
    assert.strictEqual(stored.todos[0].done, false)
    let last = hostSync[hostSync.length - 1]
    assert(last && last.path === '/dsh-shiftnote/state', 'host mirror POSTed to the state route')
    assert.strictEqual(last.body.sessionId, 's1')
    assert.strictEqual(last.body.todos.length, 1)
    assert.strictEqual(last.body.todos[0].text, '买牛奶')
    assert.strictEqual(last.body.todos[0].done, false)

    // a second to-do via the add button
    byClass(rt.vnode, 'dsh-sp-todo-input')[0].props.onChange({ target: { value: '写周报' } })
    settle()
    rt.click(byClass(rt.vnode, 'dsh-sp-todo-addbtn')[0])
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert.strictEqual(items.length, 2, 'second to-do added with the button')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '0/2')

    // check box toggles done
    const checkBtn = find(items[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-check'))[0]
    assert(checkBtn && checkBtn.props.role === 'checkbox', 'to-do has a checkbox role')
    rt.click(checkBtn)
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert(items[0].props.className.includes('is-done'), 'first to-do marked done')
    const checkAfter = find(items[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-check'))[0]
    assert.strictEqual(checkAfter.props['aria-checked'], true, 'aria-checked true')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '1/2', 'counter 1/2')
    stored = JSON.parse(storage.get('dsh-shiftnote.v1.s1'))
    assert.strictEqual(stored.todos[0].done, true, 'toggle persisted')
    assert.strictEqual(hostSync[hostSync.length - 1].body.todos[0].done, true, 'toggle mirrored to host')

    // clicking the text toggles too; all done shows the completion badge
    const textBtn = find(items[1], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-text'))[0]
    rt.click(textBtn)
    settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todos-count').length, 0, 'counter is replaced by the all-done badge')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-all')[0]), '全部勾选', 'all-checked badge avoids claiming real-world completion')
    rt.click(find(byClass(rt.vnode, 'dsh-sp-todo')[1], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-text'))[0])
    settle()
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '1/2', 'toggling back restores 1/2')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todos-all').length, 0, 'all-done badge disappears')

    // delete the done item
    rt.click(find(byClass(rt.vnode, 'dsh-sp-todo')[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-del'))[0])
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert.strictEqual(items.length, 1, 'to-do deleted')
    assert(vtext(items[0]).includes('写周报'), 'remaining to-do is the second one')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '0/1')
    stored = JSON.parse(storage.get('dsh-shiftnote.v1.s1'))
    assert.strictEqual(stored.todos.length, 1, 'deletion persisted')

    // edit: Enter commits, Escape cancels
    rt.click(find(items[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-editbtn'))[0])
    settle()
    let editInput = byClass(rt.vnode, 'dsh-sp-todo-edit')[0]
    assert(editInput && editInput.props.value === '写周报', 'edit input prefilled')
    editInput.props.onChange({ target: { value: '写周报（终稿）' } })
    settle()
    byClass(rt.vnode, 'dsh-sp-todo-edit')[0].props.onKeyDown(keyEvent('Enter'))
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert(vtext(items[0]).includes('写周报（终稿）'), 'Enter commits the edit')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo-edit').length, 0, 'edit input closes')
    stored = JSON.parse(storage.get('dsh-shiftnote.v1.s1'))
    assert.strictEqual(stored.todos[0].text, '写周报（终稿）', 'edit persisted')
    assert.strictEqual(hostSync[hostSync.length - 1].body.todos[0].text, '写周报（终稿）', 'edit mirrored to host')

    rt.click(find(items[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-editbtn'))[0])
    settle()
    byClass(rt.vnode, 'dsh-sp-todo-edit')[0].props.onChange({ target: { value: '不应保存' } })
    settle()
    byClass(rt.vnode, 'dsh-sp-todo-edit')[0].props.onKeyDown(keyEvent('Escape'))
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert(vtext(items[0]).includes('写周报（终稿）'), 'Escape cancels the edit')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo-edit').length, 0, 'edit input closes on Escape')
    stored = JSON.parse(storage.get('dsh-shiftnote.v1.s1'))
    assert.strictEqual(stored.todos[0].text, '写周报（终稿）', 'cancelled edit not persisted')

    // clearing the note keeps the to-do list
    byClass(rt.vnode, 'dsh-sp-textarea')[0].props.onChange({ target: { value: '记得买牛奶' } })
    settle()
    await sleep(800)
    rt.click(buttonByText(rt, '清空'))
    settle()
    assert(buttonByText(rt, '确认清空'), 'clear asks for confirmation first')
    rt.click(buttonByText(rt, '确认清空'))
    settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, '', 'note cleared after confirming')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo').length, 1, 'to-dos survive clearing the note')
    stored = JSON.parse(storage.get('dsh-shiftnote.v1.s1'))
    assert.strictEqual(stored.text, '', 'note cleared in storage')
    assert.strictEqual(stored.todos.length, 1, 'to-dos kept in storage')
    rt.unmount()
    ok('to-dos: add (Enter/button), IME-safe, toggle, all-done, delete, edit/cancel, clear keeps to-dos, mirrored to host')
  }

  section('scratchpad to-dos: seeded data normalized, all-done on load')
  {
    storage.clear(); hostSync.length = 0
    storage.set('dsh-shiftnote.v1.s9', JSON.stringify({
      text: '今日重点',
      updatedAt: 1700000000000,
      todos: [
        { id: 'a', text: ' 完成  发布 ', done: true },
        { id: 'b', text: '   ', done: false },
        { id: 'c', text: '复测', done: true },
      ],
    }))
    const { rt } = mountNote({ sessionId: 's9' })
    await sleep(40)
    const items = byClass(rt.vnode, 'dsh-sp-todo')
    assert.strictEqual(items.length, 2, 'blank to-do dropped')
    assert(items[0].props.className.includes('is-done') && items[1].props.className.includes('is-done'), 'done state restored')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-all')[0]), '全部勾选', 'all-checked badge on load')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, '今日重点', 'note restored')
    const sync = hostSync.filter((c) => c.body && c.body.sessionId === 's9').pop()
    assert(sync && sync.body.todos.length === 2 && sync.body.todos[0].text === '完成 发布', 'normalized to-dos mirrored to host on mount')
    rt.unmount()
    ok('stored to-dos are normalized (blank dropped, whitespace folded), all-done shown, state mirrored on mount')
  }

  section('task dock: header capsule, popover, drag/snap/reset, Esc/outside, done hold')
  {
    storage.clear(); hostSync.length = 0
    const idle = mountTaskCard({ running: false, snapshot: null })
    assert.strictEqual(idle.rt.vnode, null, 'nothing rendered while idle')
    idle.rt.unmount()

    const { rt, state, settle } = mountTaskCard({ running: true, snapshot: null })
    settle()
    let cap = dockCapsule(rt)
    assert(cap && cap.type === 'button', 'capsule button rendered while running')
    assert(cap.props.className.includes('is-running'), 'running capsule class')
    assert(cap.props['aria-expanded'] === 'false', 'collapsed by default')
    const capText = vtext(cap)
    assert(capText.includes('本轮运行中') && capText.includes('00:00'), 'capsule shows neutral busy label + elapsed: ' + capText)
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-tc').length, 0, 'no old floating task card')
    cap.props.ref.current.rect = { left: 700, top: 20, right: 820, bottom: 48, width: 118, height: 28 }

    rt.click(cap); settle()
    let pop = dockPop(rt)
    assert(pop, 'popover rendered on click')
    assert.strictEqual(pop.props.role, 'dialog', 'dialog role')
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '500px', top: '56px', width: '320px' }, 'anchored under the capsule, right-aligned: ' + JSON.stringify(pop.props.style))
    assert.strictEqual(pop.props['data-dock-x'], '500')
    cap = dockCapsule(rt)
    assert.strictEqual(cap.props['aria-expanded'], 'true', 'expanded state exposed')
    let tiles = byClass(pop, 'dsh-sp-pop-stat')
    assert.strictEqual(tiles.length, 4, 'four live stats')
    assert.deepEqual(tiles.map((n) => n.props['data-stat']), ['elapsed', 'steps', 'calls', 'chars'], 'stat keys')
    assert.deepEqual(tiles.map((n) => vtext(byClass(n, 'dsh-sp-pop-stat-v')[0])), ['00:00', '0', '0', '0'], 'initial stats')
    assert(vtext(byClass(pop, 'dsh-sp-pop-hint')[0]).includes('不等于任务验收'), 'hint explains counts are not acceptance evidence')
    assert.strictEqual(byClass(pop, 'dsh-sp-pop-foot').length, 0, 'no drag hint while docked')

    // live stats: running calls + streaming partial reply
    state.snapshot = { legacy: { nodes: [], runningCalls: [{ name: 'web_search', step: 2 }, { name: 'read', step: 2 }], partial: { step: 2, blocks: [{ kind: 'text', text: '好的，我来处理。' }, { kind: 'tool', name: 'web_search' }] } } }
    settle()
    pop = dockPop(rt)
    tiles = byClass(pop, 'dsh-sp-pop-stat')
    assert.deepEqual(tiles.map((n) => vtext(byClass(n, 'dsh-sp-pop-stat-v')[0])), ['00:00', '1', '2', '8'], 'live steps / calls / chars: ' + tiles.map((n) => vtext(n)).join('|'))
    state.snapshot = null
    settle()

    // Escape closes and returns focus to the capsule
    fireWin('keydown', { key: 'Escape', preventDefault() {} })
    settle()
    assert.strictEqual(dockPop(rt), undefined, 'Esc closes')
    assert.strictEqual(dockCapsule(rt).props['aria-expanded'], 'false', 'collapsed after Esc')
    assert.strictEqual(dockCapsule(rt).props.ref.current, document.activeElement, 'focus handed back to capsule')

    // click again, then mousedown outside closes
    rt.click(dockCapsule(rt)); settle()
    assert(dockPop(rt), 'reopened')
    fireWin('mousedown', { target: new El('div', {}, []) }); settle()
    assert.strictEqual(dockPop(rt), undefined, 'outside mousedown closes')
    rt.click(dockCapsule(rt)); settle()

    // drag to the middle -> snaps to the top edge midpoint
    pop = dockPop(rt)
    let head = byClass(pop, 'dsh-sp-pop-head')[0]
    head.props.onMouseDown({ button: 0, clientX: 600, clientY: 100, target: head, preventDefault() {} })
    settle()
    assert(dockPop(rt).props.className.includes('is-dragging'), 'dragging class')
    fireWin('mousemove', { clientX: 660, clientY: 140 })
    settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '560px', top: '96px', width: '320px' }, 'follows the pointer: ' + JSON.stringify(pop.props.style))
    fireWin('mouseup', {})
    settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '480px', top: '12px', width: '320px' }, 'snapped to the nearest edge: ' + JSON.stringify(pop.props.style))
    assert.strictEqual(storage.get('dsh-shiftnote.v1.task-dock-pos'), '{"x":480,"y":12}', 'snapped position persisted')
    assert.strictEqual(byClass(pop, 'dsh-sp-pop-foot').length, 1, 'drag hint shown when free-floating')
    assert.strictEqual(byClass(pop, 'dsh-sp-pop-ico').length, 2, 'reset button appears when free-floating')

    // drag far past the bottom-right -> clamped, snaps to that corner
    head = byClass(pop, 'dsh-sp-pop-head')[0]
    head.props.onMouseDown({ button: 0, clientX: 700, clientY: 100, target: head, preventDefault() {} })
    settle()
    fireWin('mousemove', { clientX: 1500, clientY: 800 })
    settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '948px', top: '490px', width: '320px' }, 'clamped to viewport: ' + JSON.stringify(pop.props.style))
    fireWin('mouseup', {})
    settle()
    pop = dockPop(rt)
    assert.strictEqual(pop.props['data-dock-x'], '948')
    assert.strictEqual(pop.props['data-dock-y'], '490')
    assert.strictEqual(storage.get('dsh-shiftnote.v1.task-dock-pos'), '{"x":948,"y":490}', 'corner snap persisted')

    // reset button docks it back under the capsule
    rt.click(byClass(pop, 'dsh-sp-pop-ico')[0]); settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '500px', top: '56px', width: '320px' }, 'reset returns under the capsule')
    assert.strictEqual(storage.get('dsh-shiftnote.v1.task-dock-pos'), undefined, 'reset clears the saved position')
    assert.strictEqual(byClass(pop, 'dsh-sp-pop-ico').length, 1, 'reset button hidden when docked again')

    // drag again then double-click the header to reset
    head = byClass(pop, 'dsh-sp-pop-head')[0]
    head.props.onMouseDown({ button: 0, clientX: 600, clientY: 100, target: head, preventDefault() {} })
    settle(); fireWin('mousemove', { clientX: 700, clientY: 200 }); settle(); fireWin('mouseup', {}); settle()
    pop = dockPop(rt)
    assert(pop.props['data-dock-x'] !== '500', 'moved away before double-click')
    byClass(pop, 'dsh-sp-pop-head')[0].props.onDoubleClick()
    settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '500px', top: '56px', width: '320px' }, 'double-click resets to the capsule')
    assert.strictEqual(storage.get('dsh-shiftnote.v1.task-dock-pos'), undefined, 'double-click clears the saved position')

    // close button
    rt.click(byClass(pop, 'dsh-sp-pop-ico')[0]); settle()
    assert.strictEqual(dockPop(rt), undefined, 'close button closes')

    // run ends -> capsule turns into a brief done check, then fades out
    state.snapshot = { legacy: { nodes: [{ seq: 1, kind: 'assistant', step: 1, blocks: [{ kind: 'text', text: '搞定。' }] }], runningCalls: [], partial: null } }
    state.running = false
    settle(); settle()
    cap = dockCapsule(rt)
    assert(cap && cap.props['data-dsh-shiftnote-task-dock'] === 'done', 'done capsule shown briefly')
    assert(cap.props.className.includes('is-done') && vtext(cap).includes('本轮已结束'), 'neutral done label: ' + vtext(cap))
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-pop').length, 0, 'popover is gone after the run')
    assert(storage.get('dsh-shiftnote.v1.receipt.s1'), 'work slip stored when the run ended')
    await sleep(4700)
    settle()
    assert.strictEqual(rt.vnode, null, 'done capsule fades out after the hold time')
    rt.unmount()
    for (const type of ['resize', 'keydown', 'mousedown', 'mousemove', 'mouseup']) assert.strictEqual((winListeners[type] || []).length, 0, type + ' listener removed on unmount')
    ok('capsule in header (no overlay); popover anchored/drag/snap/persist/reset/double-click; Esc/outside/close; done check auto-fades; listeners cleaned')
  }

  section('work slip data: current run only, tool classification, empty run ignored')
  {
    storage.clear(); hostSync.length = 0
    const before = { seq: 5, kind: 'assistant', step: 1, blocks: [{ kind: 'text', text: '上一轮的旧回答，不该计入小票' }] }
    const { rt, state, settle } = mountTaskCard({ running: true, snapshot: { legacy: { nodes: [before], runningCalls: [], partial: null } } })
    settle()
    const patch = '*** Begin Patch\n*** Update File: docs/a.md\n@@\n-old\n+new\n*** Add File: docs/b.md\n+hello\n*** End Patch'
    const nodes = [before,
      { seq: 6, kind: 'assistant', step: 2, blocks: [{ kind: 'text', text: '先读一下文件，然后改掉它。' }] },
      { seq: 7, kind: 'tool-result', name: 'read', args: argsOf({ file_path: 'C:\\repo\\src\\app.js' }) },
      { seq: 8, kind: 'tool-result', name: 'read', args: argsOf({ file_path: 'README.md' }) },
      { seq: 9, kind: 'tool-result', name: 'edit', args: argsOf({ file_path: 'src/app.js', old_string: 'a', new_string: 'b' }) },
      { seq: 10, kind: 'tool-result', name: 'apply_patch', call: { name: 'apply_patch', argsRaw: JSON.stringify({ input: patch }) } },
      { seq: 11, kind: 'tool-result', name: 'pwsh', args: argsOf({ command: 'npm test\nsecond line ignored' }) },
      { seq: 12, kind: 'tool-result', name: 'pwsh', call: { name: 'pwsh', argsRaw: JSON.stringify({ command: 'npm run build' }) } },
      { seq: 13, kind: 'tool-result', name: 'grep', args: argsOf({ pattern: 'foo' }) },
      { seq: 14, kind: 'tool-result', name: 'web_search', args: argsOf({ query: 'x' }) },
      { seq: 15, kind: 'tool-result', name: 'todo_write', call: { name: 'todo_write', argsRaw: '{}' } },
      { seq: 16, kind: 'tool-result', name: 'pwsh', args: argsOf({ command: 'false' }), isError: true },
      { seq: 17, kind: 'turn-error', message: 'boom' },
      { seq: 18, kind: 'assistant', step: 3, blocks: [{ kind: 'text', text: '搞定。' }, { kind: 'tool', name: 'x' }] },
    ]
    state.snapshot = { legacy: { nodes, runningCalls: [], partial: null } }
    settle()
    state.running = false
    settle(); settle()
    const slip = JSON.parse(storage.get('dsh-shiftnote.v1.receipt.s1'))
    assert(slip, 'slip stored')
    assert.strictEqual(slip.steps, 2, 'steps: ' + slip.steps)
    assert.strictEqual(slip.calls, 10, 'calls: ' + slip.calls)
    assert.strictEqual(slip.chars, 16, 'chars: ' + slip.chars)
    assert.strictEqual(slip.errors, 2, 'errors: ' + slip.errors)
    assert.deepEqual(slip.readFiles, ['app.js', 'README.md'], 'read files: ' + JSON.stringify(slip.readFiles))
    assert.deepEqual(slip.changedFiles, ['app.js', 'a.md', 'b.md'], 'changed files: ' + JSON.stringify(slip.changedFiles))
    assert.deepEqual(slip.commands, ['npm test', 'npm run build', 'false'], 'commands: ' + JSON.stringify(slip.commands))
    assert.strictEqual(slip.web, 1)
    assert.strictEqual(slip.searches, 1)
    assert.strictEqual(slip.other, 1)
    assert(slip.endedAt >= slip.startedAt && slip.durationMs === slip.endedAt - slip.startedAt, 'duration derived from the run clock')
    assert.strictEqual(slip.appendedAt, 0, 'fresh slip is not logged yet')
    assert(vtext(dockCapsule(rt)).includes('本轮已结束'), 'done capsule')
    await sleep(4700); settle()
    assert.strictEqual(rt.vnode, null, 'capsule gone after hold')

    // a new run clears the old slip; an empty run leaves no slip
    state.running = true
    settle()
    assert.strictEqual(storage.get('dsh-shiftnote.v1.receipt.s1'), undefined, 'old slip cleared when a new run starts')
    assert(dockCapsule(rt).props.className.includes('is-running'), 'capsule back to running')
    state.running = false
    settle(); settle()
    assert.strictEqual(storage.get('dsh-shiftnote.v1.receipt.s1'), undefined, 'empty run leaves no slip')
    assert.strictEqual(rt.vnode, null, 'no done capsule without a slip')
    rt.unmount()
    ok('receipt counts only the current run: steps, calls, chars, read/changed files (incl. apply_patch), commands, searches, other, errors; new run replaces; empty run ignored')
  }

  section('work slip in the scratchpad: stats, 记到便签, undo, dismiss, live hand-off')
  {
    storage.clear(); hostSync.length = 0
    const endedAt = new Date(2026, 11, 25, 22, 31).getTime()
    const baseReceipt = { v: 1, sessionId: 's1', startedAt: endedAt - 372000, endedAt, durationMs: 372000, steps: 18, calls: 24, chars: 512, errors: 1, readFiles: ['app.js', 'README.md'], changedFiles: ['report.md', 'data.csv'], commands: ['npm test', 'npm run build'], web: 2, searches: 3, other: 1, appendedAt: 0, appendedText: '', beforeText: '' }
    const original = '周五前：\n· 写周报'
    storage.set('dsh-shiftnote.v1.s1', JSON.stringify({ text: original, updatedAt: 1700000000000, todos: [{ id: 't1', text: '写周报', done: false }] }))
    storage.set('dsh-shiftnote.v1.receipt.s1', JSON.stringify(baseReceipt))
    const { rt, settle } = mountNote({ sessionId: 's1' })
    settle()
    let slipEl = byClass(rt.vnode, 'dsh-sp-receipt')[0]
    assert(slipEl && slipEl.props['data-state'] === 'pending', 'pending slip shown at the top of the scratchpad')
    const cardV = byClass(rt.vnode, 'dsh-sp-card')[0]
    const cardKids = cardV.props.children.filter(Boolean)
    const slipIndex = cardKids.findIndex((child) => child.props && child.props.onLog)
    const editorIndex = cardKids.findIndex((child) => child.props && child.props.className === 'dsh-sp-editor')
    assert(slipIndex !== -1 && slipIndex < editorIndex, 'slip is rendered above the editor inside the sheet')
    let text = vtext(slipEl)
    for (const piece of ['本轮运行痕迹', '6 分 12 秒', '18 步', '24 次工具调用', '输出约 512 字', '读取记录 2 个文件', 'app.js、README.md', '写入记录涉及 2 个文件', 'report.md、data.csv', '执行记录 2 条命令', '查询资料 2 次', '搜索记录 3 次', '其他工具 1 次', '工具报错记录 1 次']) {
      assert(text.includes(piece), 'slip text missing ' + piece + ' in: ' + text)
    }
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, original, 'note untouched before logging')

    const expectedBlock = '〔运行痕迹 · ' + dayText(endedAt) + '〕\n以下仅为界面观察到的调用计数，不是验收结果。\n用时 6 分 12 秒 · 18 步 · 24 次工具调用 · 输出约 512 字\n读取记录 2 个文件：app.js、README.md\n写入记录涉及 2 个文件：report.md、data.csv\n执行记录 2 条命令 · 查询资料 2 次 · 搜索记录 3 次 · 其他工具 1 次 · 工具报错记录 1 次'
    const expectedText = original + '\n\n' + expectedBlock

    // 记到便签
    rt.click(buttonByText(rt, '记入交班笺')); settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, expectedText, 'work log appended to the end of the note')
    let stored = JSON.parse(storage.get('dsh-shiftnote.v1.s1'))
    assert.strictEqual(stored.text, expectedText, 'appended note persisted')
    assert.strictEqual(stored.todos.length, 1, 'to-dos untouched')
    let storedSlip = JSON.parse(storage.get('dsh-shiftnote.v1.receipt.s1'))
    assert(storedSlip.appendedAt > 0 && storedSlip.appendedText === expectedBlock && storedSlip.beforeText === original, 'slip remembers what it appended')
    slipEl = byClass(rt.vnode, 'dsh-sp-receipt')[0]
    assert.strictEqual(slipEl.props['data-state'], 'logged', 'slip switches to logged state')
    assert(vtext(byClass(slipEl, 'dsh-sp-rc-logged')[0]).includes('已记入笔记'), 'logged label')
    assert(buttonByText(rt, '撤销'), 'undo available')
    const lastSync = hostSync[hostSync.length - 1]
    assert(lastSync && lastSync.body && lastSync.body.text === expectedText, 'appended note mirrored to the host')

    // 撤销
    rt.click(buttonByText(rt, '撤销')); settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, original, 'undo restores the original note')
    stored = JSON.parse(storage.get('dsh-shiftnote.v1.s1'))
    assert.strictEqual(stored.text, original, 'undo persisted')
    storedSlip = JSON.parse(storage.get('dsh-shiftnote.v1.receipt.s1'))
    assert(storedSlip.appendedAt === 0 && storedSlip.appendedText === '', 'slip back to pending after undo')
    slipEl = byClass(rt.vnode, 'dsh-sp-receipt')[0]
    assert.strictEqual(slipEl.props['data-state'], 'pending', 'pending actions shown again')
    assert(buttonByText(rt, '记入交班笺'), 'log button back')

    // 记到便签 again, then dismiss with ×: the note keeps the log
    rt.click(buttonByText(rt, '记入交班笺')); settle()
    rt.click(byClass(byClass(rt.vnode, 'dsh-sp-receipt')[0], 'is-ico')[0]); settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-receipt').length, 0, 'dismissed slip removed')
    assert.strictEqual(storage.get('dsh-shiftnote.v1.receipt.s1'), undefined, 'dismissed slip cleared from storage')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, expectedText, 'dismissing keeps the logged note')
    rt.unmount()

    // a slip on an empty note: log, undo, then ignore
    storage.clear(); hostSync.length = 0
    storage.set('dsh-shiftnote.v1.receipt.s2', JSON.stringify(Object.assign({}, baseReceipt, { sessionId: 's2', endedAt: endedAt + 60000 })))
    const m2 = mountNote({ sessionId: 's2' }); m2.settle()
    assert.strictEqual(byClass(m2.rt.vnode, 'dsh-sp-textarea')[0].props.value, '', 'empty note')
    m2.rt.click(buttonByText(m2.rt, '记入交班笺')); m2.settle()
    const emptyLogged = byClass(m2.rt.vnode, 'dsh-sp-textarea')[0].props.value
    assert(emptyLogged.startsWith('〔运行痕迹 · '), 'log block starts the empty note without leading blank lines: ' + JSON.stringify(emptyLogged.slice(0, 20)))
    m2.rt.click(buttonByText(m2.rt, '撤销')); m2.settle()
    assert.strictEqual(byClass(m2.rt.vnode, 'dsh-sp-textarea')[0].props.value, '', 'undo returns the empty note to empty')
    m2.rt.click(buttonByText(m2.rt, '忽略')); m2.settle()
    assert.strictEqual(byClass(m2.rt.vnode, 'dsh-sp-receipt').length, 0, 'ignore removes the slip')
    assert.strictEqual(storage.get('dsh-shiftnote.v1.receipt.s2'), undefined, 'ignore clears the slip from storage')
    m2.rt.unmount()

    // live hand-off: a finished run reaches an already-open scratchpad
    storage.clear(); hostSync.length = 0
    const note = mountNote({ sessionId: 's7' })
    assert.strictEqual(byClass(note.rt.vnode, 'dsh-sp-receipt').length, 0, 'no slip before a run finishes')
    const card = mountTaskCard({ sessionId: 's7', running: true, snapshot: { legacy: { nodes: [], runningCalls: [], partial: null } } })
    card.settle()
    card.state.snapshot = { legacy: { nodes: [
      { seq: 1, kind: 'assistant', step: 1, blocks: [{ kind: 'text', text: '完成了。' }] },
      { seq: 2, kind: 'tool-result', name: 'write', args: argsOf({ file_path: 'notes/out.md' }) },
    ], runningCalls: [], partial: null } }
    card.state.running = false
    card.settle(); card.settle()
    activeReact = note.rt.react; activeReset = note.rt.resetHooks
    note.settle()
    const liveSlip = byClass(note.rt.vnode, 'dsh-sp-receipt')[0]
    assert(liveSlip && liveSlip.props['data-state'] === 'pending', 'slip appears in the open scratchpad without a reload')
    note.rt.click(buttonByText(note.rt, '记入交班笺')); note.settle()
    const liveText = byClass(note.rt.vnode, 'dsh-sp-textarea')[0].props.value
    for (const piece of ['1 步', '1 次工具调用', '输出约 4 字', '写入记录涉及 1 个文件：out.md']) assert(liveText.includes(piece), 'live-logged note missing ' + piece + ': ' + liveText)
    card.rt.unmount(); note.rt.unmount()
    ok('slip at the top of the scratchpad; 记到便签 appends a work log; 撤销 restores; ×/忽略 dismiss; also works on an empty note and arrives live from a finishing run')
  }

  section('shiftnote handoff: explicit save, insert-only draft, and stale acknowledgement')
  {
    const LAST = 'dsh-shiftnote.v1.last-handoff'
    const ORIGIN = 'dsh-shiftnote.v1.origin'
    storage.clear(); hostSync.length = 0; clipboardWrites.length = 0; resetFakeHandoff()
    const a = mountNote({ sessionId: 'origin' })
    await flushNote(a)
    let area = byClass(a.rt.vnode, 'dsh-sp-textarea')[0]
    area.props.onChange({ target: { value: '状态：第一版\n待验证：真实加载' } })
    a.settle(); await sleep(800); a.settle()
    assert(storage.has(ORIGIN), 'origin note persisted')
    a.rt.click(byData(a.rt, 'data-dsh-shiftnote-handoff-open')); a.settle()
    let modal = byData(a.rt, 'data-dsh-shiftnote-handoff')
    assert.strictEqual(modal.props['data-dsh-shiftnote-handoff'], 'current')
    const preview = vtext(byData(a.rt, 'data-dsh-shiftnote-handoff-text'))
    assert(preview.includes('状态：第一版') && preview.includes('待验证：真实加载'), 'preview contains the human note')
    assert(preview.includes('不是对当前环境的实时验证'), 'preview labels its evidence boundary')
    assert.strictEqual(storage.get(LAST), undefined, 'opening a handoff preview must not save it')
    assert.strictEqual(clipboardWrites.length, 0, 'opening does not write the clipboard')
    assert.strictEqual(a.store.calls.length, 0, 'opening does not touch the composer')
    ok('opening only previews; it neither saves, copies nor inserts')

    a.rt.click(byData(a.rt, 'data-dsh-shiftnote-handoff-copy')); a.settle()
    await flushNote(a)
    assert.strictEqual(clipboardWrites.length, 1, 'copy writes once to clipboard')
    assert.strictEqual(clipboardWrites[0], preview, 'copied text is exactly the preview')
    assert.strictEqual(a.store.calls.length, 0, 'copy never inserts or sends')
    assert.strictEqual(storage.get(LAST), undefined, 'new snapshots are never written to the legacy local slot')
    const first = fakeHandoffSlot.snapshot
    assert(first && fakeHandoffSlot.revision === 1, 'copy publishes the snapshot to the host slot')
    assert.strictEqual(first.fromSessionId, 'origin')
    assert.match(first.stamp, /^sn1:\d+:[0-9a-f]{16}$/)
    assert(first.savedAt > 0 && first.generatedAt > 0)
    assert.strictEqual(first.text, preview)
    ok('copy is the explicit save point and stays clipboard-only')

    a.rt.click(byData(a.rt, 'data-dsh-shiftnote-handoff-close')); a.settle()
    assert.strictEqual(byData(a.rt, 'data-dsh-shiftnote-handoff'), undefined, 'close dismisses preview')
    area = byClass(a.rt.vnode, 'dsh-sp-textarea')[0]
    area.props.onChange({ target: { value: '状态：已修改，旧交班单应失效\n待验证：真实加载' } })
    a.settle()
    a.rt.click(byData(a.rt, 'data-dsh-shiftnote-handoff-open')); a.settle()
    modal = byData(a.rt, 'data-dsh-shiftnote-handoff')
    const preview2 = vtext(byData(a.rt, 'data-dsh-shiftnote-handoff-text'))
    assert(preview2.includes('已修改') && preview2 !== preview, 'fresh preview regenerated from current note')
    a.rt.click(byData(a.rt, 'data-dsh-shiftnote-handoff-insert')); a.settle()
    await flushNote(a)
    assert.strictEqual(a.store.calls.length, 1, 'insert calls setDraft once')
    assert.strictEqual(a.store.draft, preview2, 'insert fills the draft, never sends it')
    assert.strictEqual(clipboardWrites.length, 1, 'insert does not also copy')
    const published = hostSync.filter((call) => call.path === '/dsh-shiftnote/handoff' && call.body && call.body.action === 'publish').pop().body.snapshot
    assert.notStrictEqual(published.stamp, first.stamp, 'insert records a fresh fingerprint for the current preview')
    assert.strictEqual(published.text, preview2)
    assert.strictEqual(fakeHandoffSlot.snapshot, null, 'publishing then clearing consumes the current handoff')
    assert.strictEqual(fakeHandoffSlot.revision, 3, 'publish and consumed clear are two acknowledged revisions')
    ok('insert publishes then consumes the current host slot; the draft is the only destination')

    // A saved snapshot that will be inserted later is first copied explicitly.
    // This is the non-consuming save path a different session can recover.
    a.rt.click(byData(a.rt, 'data-dsh-shiftnote-handoff-open')); a.settle()
    a.rt.click(byData(a.rt, 'data-dsh-shiftnote-handoff-copy')); a.settle()
    await flushNote(a)
    const second = fakeHandoffSlot.snapshot
    assert(second && second.text === preview2 && fakeHandoffSlot.revision === 4, 'copy saves without consuming')
    assert.strictEqual(clipboardWrites.length, 2)
    a.rt.click(byData(a.rt, 'data-dsh-shiftnote-handoff-close')); a.settle()

    // Simulate continuing in another session: the upstream guard now sees the
    // origin's edited note + todos mismatch the saved handoff fingerprint.
    storage.set(ORIGIN, JSON.stringify({ text: '状态：源会话又改了\n待继续：隔离加载', updatedAt: Date.now(), todos: [{ id: 't1', text: '核对结果', done: false }] }))
    const b = mountNote({ sessionId: 'next' })
    await flushNote(b)
    const resume = byData(b.rt, 'data-dsh-shiftnote-handoff-resume')
    assert(resume, 'saved handoff appears as a resume banner in a fresh session')
    assert.strictEqual(resume.props['data-dsh-shiftnote-handoff-health'], 'stale')
    assert.strictEqual(resume.props.role, 'alert')
    assert(vtext(resume).includes('来源手记或待办已更新'), 'changed source is named in the banner')
    b.rt.click(byData(b.rt, 'data-dsh-shiftnote-handoff-use')); b.settle()
    modal = byData(b.rt, 'data-dsh-shiftnote-handoff')
    assert.strictEqual(modal.props['data-dsh-shiftnote-handoff'], 'saved')
    assert.strictEqual(byData(b.rt, 'data-dsh-shiftnote-handoff-stale').props['data-dsh-shiftnote-handoff-stale'], 'blocked')
    assert.strictEqual(byData(b.rt, 'data-dsh-shiftnote-handoff-copy').props.disabled, true)
    assert.strictEqual(byData(b.rt, 'data-dsh-shiftnote-handoff-insert').props.disabled, true, 'fresh empty session still disables stale insert until acknowledged')
    assert.strictEqual(clipboardWrites.length, 2)
    assert.strictEqual(b.store.calls.length, 0)
    ok('changed source makes saved handoff stale and blocks copy/insert before acknowledgement')

    b.rt.click(byData(b.rt, 'data-dsh-shiftnote-handoff-ack')); b.settle()
    assert.strictEqual(byData(b.rt, 'data-dsh-shiftnote-handoff-stale').props['data-dsh-shiftnote-handoff-stale'], 'acknowledged')
    assert.strictEqual(byData(b.rt, 'data-dsh-shiftnote-handoff-copy').props.disabled, false)
    const insert = byData(b.rt, 'data-dsh-shiftnote-handoff-insert')
    assert.strictEqual(insert.props.disabled, false, 'acknowledgement unlocks insert into an empty new session')
    assert.strictEqual(b.store.calls.length, 0, 'acknowledgement alone never writes the draft')
    ok('explicit acknowledgement unlocks actions without copying or inserting')

    b.rt.click(insert); b.settle()
    await flushNote(b)
    assert.strictEqual(b.store.calls.length, 1)
    assert.strictEqual(b.store.draft, second.text, 'inserts the exact saved snapshot, not a silently regenerated one')
    assert.strictEqual(fakeHandoffSlot.snapshot, null, 'one-shot saved handoff is consumed on the host after insertion')
    a.rt.unmount(); b.rt.unmount()
    ok('acknowledged stale handoff inserts explicitly labelled old snapshot and consumes the slot')
  }

  // Pure expiry/fingerprint boundaries live in scripts/test-handoff.cjs.
  section('chat snapshot compatibility: 0.3.x legacy shape and 0.4.x keyed nodes')
  {
    const compat = exportsObj.__compat
    assert(compat && typeof compat.adaptChatSnapshot === 'function', 'compat adapter exposed for tests')
    assert.strictEqual(compat.adaptChatSnapshot(null), null, 'null snapshot stays null')
    const oldLegacy = { nodes: [], runningCalls: [], partial: null }
    assert.strictEqual(compat.adaptChatSnapshot({ legacy: oldLegacy }), oldLegacy, 'legacy snapshots pass through untouched')
    const bare = { nodes: [], runningCalls: [], partial: null }
    assert.strictEqual(compat.adaptChatSnapshot(bare), bare, 'legacy-like bare snapshots pass through')
    // 0.4.0-rc.1 ChatSnapshot: no `legacy`; nodes is a keyed store whose
    // `values()` yields every materialised row (hidden ones included, unordered).
    const storeOf = (list) => {
      const map = new Map(list.map((n) => [n.kind + ':' + n.anchorSeq, n]))
      return { get(key) { return map.get(key) }, values() { return map.values() } }
    }
    const newShape = (list) => ({
      order: list.map((n) => n.kind + ':' + n.anchorSeq),
      nodes: storeOf(list),
      locations: {},
      navigation: {},
      timeline: {},
    })

    storage.clear(); hostSync.length = 0
    const beforeNode = {
      kind: 'assistant-step', anchorSeq: 5, visibility: 'visible',
      data: { status: 'settled', turn: 1, step: 1, blocks: [{ kind: 'text', text: '旧的' }], finalNode: { kind: 'assistant', seq: 5, step: 1, blocks: [{ kind: 'text', text: '上一轮旧回答' }] } },
    }
    const initial = newShape([beforeNode])
    const { rt, state, settle } = mountTaskCard({ running: true, snapshot: initial })
    settle()

    // ---- live: streaming assistant-step + preparing/started tool heads
    const runningNodes = [
      { kind: 'user', anchorSeq: 9, visibility: 'visible', data: {} },
      { kind: 'assistant-step', anchorSeq: 10, visibility: 'visible', data: { status: 'running', turn: 2, step: 2, blocks: [{ kind: 'text', text: '好的，我来处理。' }, { kind: 'tool', name: 'web_search' }] } },
      { kind: 'tool-call', anchorSeq: 11, visibility: 'visible', data: { root: { phase: 'preparing', callId: 'c1', name: 'read', turn: 2, step: 2, time: 1, subCalls: [], args: {} } } },
      { kind: 'tool-call', anchorSeq: 12, visibility: 'visible', data: { root: { phase: 'start', callId: 'c2', name: 'web_search', turn: 2, step: 2, time: 2, subCalls: [], args: {}, argsRaw: '{"query":"x"}' } } },
      { kind: 'tool-call', anchorSeq: 13, visibility: 'hidden', data: { root: { phase: 'start', callId: 'c3', name: 'read', turn: 2, step: 2, time: 3, subCalls: [], args: {}, argsRaw: '{}' } } },
      { kind: 'assistant-step', anchorSeq: 20, visibility: 'hidden', data: { status: 'running', turn: 2, step: 3, blocks: [{ kind: 'text', text: '隐藏的流式内容' }] } },
      { kind: 'turn-tail', anchorSeq: 14, visibility: 'visible', data: { turn: 2 } },
      beforeNode,
    ]
    const runningSnap = newShape(runningNodes)
    state.snapshot = runningSnap; settle()
    const adaptedRunning = compat.adaptChatSnapshot(runningSnap)
    assert.strictEqual(compat.adaptChatSnapshot(runningSnap), adaptedRunning, 'adapter result cached per snapshot object (selector stays reference-stable)')
    assert.strictEqual(adaptedRunning.nodes.length, 1, 'running snapshot: only durable prior nodes in nodes[]')
    assert.strictEqual(adaptedRunning.nodes[0].seq, 5, 'prior assistant node kept')
    assert.strictEqual(adaptedRunning.runningCalls.length, 2, 'two visible running tool heads; hidden one ignored')
    assert.deepStrictEqual(Array.from(adaptedRunning.runningCalls, (c) => c.name), ['read', 'web_search'], 'running calls follow the store order')
    assert(adaptedRunning.partial && adaptedRunning.partial.step === 2, 'visible streaming step picked (hidden one ignored)')
    assert.strictEqual(adaptedRunning.partial.blocks[0].text, '好的，我来处理。', 'streaming text preserved')
    const live = compat.collectRun(adaptedRunning, 5, true)
    assert.deepStrictEqual(
      { steps: live.steps, calls: live.calls, chars: live.chars, errors: live.errors },
      { steps: 1, calls: 2, chars: 8, errors: 0 },
      'live stats from keyed snapshot: ' + JSON.stringify({ steps: live.steps, calls: live.calls, chars: live.chars, errors: live.errors })
    )
    rt.click(dockCapsule(rt)); settle()
    let pop = dockPop(rt)
    assert(pop, 'popover opens on a keyed snapshot')
    assert.deepStrictEqual(
      byClass(pop, 'dsh-sp-pop-stat').map((n) => vtext(byClass(n, 'dsh-sp-pop-stat-v')[0])),
      ['00:00', '1', '2', '8'],
      'popover tiles read the keyed snapshot'
    )

    // ---- settled: durable assistant/tool/turn-error rows; hidden rows and subcalls
    const patch = '*** Begin Patch\n*** Update File: docs/a.md\n@@\n-old\n+new\n*** Add File: docs/b.md\n+hello\n*** End Patch'
    const finalNodes = [
      { kind: 'turn-error', anchorSeq: 17, visibility: 'visible', data: { seq: 17, time: 9, turn: 2, step: 2, message: 'boom', code: 'AUTH' } },
      { kind: 'tool-call', anchorSeq: 16, visibility: 'visible', data: { root: { kind: 'tool-result', seq: 16, time: 8, callId: 'c6', name: 'pwsh', args: argsOf({ command: 'npm test' }), call: { name: 'pwsh', argsRaw: '{"command":"npm test"}' }, callTime: 1, content: [], isError: false, subCalls: [] } } },
      { kind: 'assistant-step', anchorSeq: 12, visibility: 'visible', data: { status: 'settled', turn: 2, step: 2, blocks: [{ kind: 'text', text: '读完了，开始改。' }], finalNode: { kind: 'assistant', seq: 12, step: 2, blocks: [{ kind: 'text', text: '读完了，开始改。' }] } } },
      { kind: 'tool-call', anchorSeq: 13, visibility: 'visible', data: { root: { kind: 'tool-result', seq: 13, time: 4, callId: 'c1', name: 'read', args: argsOf({ file_path: 'C:\\repo\\src\\app.js' }), call: { name: 'read', argsRaw: '{"file_path":"C:\\\\repo\\\\src\\\\app.js"}' }, callTime: 2, content: [], isError: false, subCalls: [{ phase: 'start', callId: 'sub1', name: 'grep', turn: 2, step: 2, time: 2, subCalls: [], args: {}, argsRaw: '{}' }] } } },
      { kind: 'tool-call', anchorSeq: 14, visibility: 'visible', data: { root: { kind: 'tool-result', seq: 14, time: 5, callId: 'c4', name: 'web_fetch', args: argsOf({ url: 'https://example.com' }), call: { name: 'web_fetch', argsRaw: '{"url":"https://example.com"}' }, callTime: 3, content: [], isError: true, subCalls: [] } } },
      { kind: 'tool-call', anchorSeq: 15, visibility: 'visible', data: { root: { kind: 'tool-result', seq: 15, time: 6, callId: 'c5', name: 'apply_patch', args: argsOf({ input: patch }), call: { name: 'apply_patch', argsRaw: JSON.stringify({ input: patch }) }, callTime: 4, content: [], isError: false, subCalls: [] } } },
      { kind: 'tool-call', anchorSeq: 18, visibility: 'hidden', data: { root: { kind: 'tool-result', seq: 18, time: 10, callId: 'c7', name: 'read', args: argsOf({ file_path: 'hidden.js' }), call: null, callTime: 5, content: [], isError: false, subCalls: [] } } },
      { kind: 'assistant-step', anchorSeq: 19, visibility: 'hidden', data: { status: 'settled', turn: 2, step: 3, blocks: [{ kind: 'text', text: '隐藏的收尾' }], finalNode: { kind: 'assistant', seq: 19, step: 3, blocks: [{ kind: 'text', text: '隐藏的收尾' }] } } },
      beforeNode,
    ]
    const finalSnap = newShape(finalNodes)
    state.snapshot = finalSnap
    state.running = false
    settle(); settle()
    const adaptedFinal = compat.adaptChatSnapshot(finalSnap)
    assert.deepStrictEqual(Array.from(adaptedFinal.nodes, (n) => n.seq), [5, 12, 13, 14, 15, 16, 17, 19], 'adapted nodes sorted by seq; hidden settled assistant kept, hidden tool ignored')
    assert.strictEqual(adaptedFinal.runningCalls.length, 0, 'no running calls once settled')
    assert.strictEqual(adaptedFinal.partial, null, 'no partial once settled')
    const stored = JSON.parse(storage.get('dsh-shiftnote.v1.receipt.s1'))
    assert(stored, 'work slip written for the keyed-snapshot run')
    assert.deepStrictEqual(
      { steps: stored.steps, calls: stored.calls, chars: stored.chars, errors: stored.errors, readFiles: stored.readFiles, changedFiles: stored.changedFiles, commands: stored.commands, web: stored.web, searches: stored.searches, other: stored.other },
      { steps: 2, calls: 4, chars: 13, errors: 2, readFiles: ['app.js'], changedFiles: ['a.md', 'b.md'], commands: ['npm test'], web: 1, searches: 0, other: 0 },
      'receipt counters from keyed snapshot: ' + JSON.stringify(stored)
    )
    assert(stored.readFiles.indexOf('hidden.js') < 0, 'hidden tool result does not enter the slip')
    assert(dockCapsule(rt) && dockCapsule(rt).props['data-dsh-shiftnote-task-dock'] === 'done', 'done capsule shown after the keyed-snapshot run')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-pop').length, 0, 'popover closed after the run')
    rt.unmount()
    ok('0.4.x keyed snapshot: adapter (running partial + preparing/started calls + settled rows + hidden rules + caching) and end-to-end work slip match the legacy shape')
  }

  section('personal handoff template: validate, persist, apply, reset')
  {
    const p = exportsObj.__test
    const KEY = p.HANDOFF_TEMPLATE_KEY
    storage.clear()
    assert.strictEqual(p.validateHandoffTemplate(' \r\n ').reason, 'empty')
    assert.strictEqual(p.validateHandoffTemplate('{{title}}\n\n{{guard}}').reason, 'no-content')
    assert.strictEqual(p.validateHandoffTemplate('{{title}} {{未知字段}} {{note}}').reason, 'unknown')
    assert.deepStrictEqual(Array.from(p.validateHandoffTemplate('{{title}} {{未知字段}} {{note}}').unknown), ['未知字段'])
    assert.strictEqual(p.validateHandoffTemplate('{{title}}' + 'x'.repeat(6000)).reason, 'long')
    assert.strictEqual(p.validateHandoffTemplate('{{title}}\n{{guard}}\n{{receipt}}').ok, true)

    const custom = '## 此刻\n{{title}}\n\n> {{guard}}\n\n先核对留痕：\n{{receipt}}\n\n尚未交棒：\n{{todos}}\n\n现场原文：\n{{note}}'
    const saved = p.saveHandoffTemplate(custom.replace(/\n/g, '\r\n'))
    assert.strictEqual(saved.ok, true)
    assert.strictEqual(saved.custom, custom)
    assert.strictEqual(storage.get(KEY), custom, 'normalized custom layout stored')
    assert.strictEqual(p.readHandoffTemplate(), custom)
    assert.strictEqual(p.saveHandoffTemplate('{{title}} only').ok, false)
    assert.strictEqual(storage.get(KEY), custom, 'invalid draft never replaces the saved template')

    const todos = [{ id: 't1', text: '核对真实文件与命令结果', done: false }, { id: 't2', text: '已整理截图', done: true }]
    const at = 1798600000000
    const rendered = p.buildHandoff('第一行手记\n第二行手记', todos, null, tZh, at, custom)
    assert(rendered.indexOf('## 此刻') < rendered.indexOf('先核对留痕'), 'custom section order respected')
    assert(rendered.indexOf('先核对留痕') < rendered.indexOf('尚未交棒'), 'empty optional slot keeps layout order')
    assert(rendered.indexOf('尚未交棒') < rendered.indexOf('核对真实文件与命令结果'), 'real pending task appears')
    assert(rendered.indexOf('核对真实文件与命令结果') < rendered.indexOf('现场原文'), 'note follows to-dos')
    assert(rendered.includes('第一行手记\n第二行手记'))
    assert(!rendered.includes('{{') && !rendered.includes('}}'), 'no unresolved placeholders')
    assert(rendered.includes('\n---\n' + tZh('handoffOutro')), 'fixed evidence/outro boundary is appended outside template')
    const builtIn = p.buildHandoff('第一行手记\n第二行手记', todos, null, tZh, at, null)
    assert(!builtIn.includes('## 此刻'), 'null template keeps built-in output')
    assert(builtIn.includes('核对真实文件与命令结果') && builtIn.includes('第一行手记'))
    const sameDefault = p.saveHandoffTemplate(p.DEFAULT_HANDOFF_TEMPLATE)
    assert.strictEqual(sameDefault.ok, true)
    assert.strictEqual(storage.has(KEY), false, 'saving the default layout clears the custom override')
    assert.strictEqual(p.readHandoffTemplate(), null)
    p.saveHandoffTemplate(custom)
    assert.strictEqual(p.resetHandoffTemplate(), true)
    assert.strictEqual(storage.has(KEY), false, 'one-click reset removes custom override')
    storage.set(KEY, '{"not":"a template"}')
    assert.strictEqual(p.readHandoffTemplate(), null, 'damaged optional setting falls back to built-in')
    storage.clear()
    ok('pure template checks: rejects bad layouts, keeps fixed boundary, persists normalized custom text and resets')

    const u = mountNote({ sessionId: 'template-ui' })
    let area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
    area.props.onChange({ target: { value: '这是一份现场手记' } })
    u.settle(); await sleep(420); u.settle()
    u.rt.click(byData(u.rt, 'data-dsh-shiftnote-template-open')); u.settle()
    assert(byData(u.rt, 'data-dsh-shiftnote-template-panel'), 'template drawer opens on demand')
    assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-template-input').props.value, p.DEFAULT_HANDOFF_TEMPLATE)
    const uiTemplate = '【先看手记】\n{{note}}\n\n【还差的事】\n{{todos}}\n\n{{title}}'
    byData(u.rt, 'data-dsh-shiftnote-template-input').props.onChange({ target: { value: uiTemplate } })
    u.settle()
    u.rt.click(byData(u.rt, 'data-dsh-shiftnote-template-save')); u.settle()
    assert.strictEqual(storage.get(KEY), uiTemplate, 'Save button persists exactly the normalized custom draft')
    assert(vtext(byData(u.rt, 'data-dsh-shiftnote-template-notice')).length > 0, 'visible save confirmation')
    assert(byData(u.rt, 'data-dsh-shiftnote-template-open').props.className.includes('is-custom'), 'custom badge on compact switch')
    u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-open')); u.settle()
    let preview = vtext(byData(u.rt, 'data-dsh-shiftnote-handoff-text'))
    assert(preview.indexOf('这是一份现场手记') < preview.indexOf('还差的事'), 'custom order used by live handoff preview')
    assert(preview.includes(tZh('handoffOutro')), 'preview still carries the non-removable handoff rule')
    u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-close')); u.settle()
    u.rt.click(byData(u.rt, 'data-dsh-shiftnote-template-reset')); u.settle()
    assert.strictEqual(storage.has(KEY), false, 'Reset button returns to built-in layout')
    assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-template-input').props.value, p.DEFAULT_HANDOFF_TEMPLATE)
    assert(vtext(byData(u.rt, 'data-dsh-shiftnote-template-notice')).length > 0, 'visible reset confirmation')
    assert(!byData(u.rt, 'data-dsh-shiftnote-template-open').props.className.includes('is-custom'))
    u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-open')); u.settle()
    preview = vtext(byData(u.rt, 'data-dsh-shiftnote-handoff-text'))
    assert(!preview.includes('【先看手记】') && preview.includes('这是一份现场手记'), 'preview returns to built-in layout after reset')
    u.rt.unmount()
    ok('template UI: on-demand drawer, save badge, preview uses custom order, one-click reset updates preview')
  }

  section('work recovery: content signatures, dedupe, throttling and bounded rotation')
  {
    const p = exportsObj.__test
    storage.clear()
    const a = p.backupSignature('一版\r\n', [{ id: 'a', text: '核对输出 ', done: false }])
    const b = p.backupSignature(' 一版 ', [{ id: 'different-id', text: '核对输出', done: false }])
    assert.strictEqual(a, b, 'same content with different line endings/id is one signature')
    assert.notStrictEqual(a, p.backupSignature('一版', [{ id: 'a', text: '核对输出', done: true }]), 'done state is part of signature')
    assert.strictEqual(p.addBackup('edge', '  \n ', [], 'manual', 1000).empty, true)
    let result = p.addBackup('edge', '版本一', [{ id: '1', text: '核实证据', done: false }], 'manual', 100000)
    assert.strictEqual(result.added, true)
    result = p.addBackup('edge', '版本一\r\n', [{ id: '9', text: ' 核实证据 ', done: false }], 'manual', 102000)
    assert.strictEqual(result.duplicate, true, 'equivalent content is not duplicated even on manual backup')
    result = p.addBackup('edge', '版本二', [{ id: '1', text: '核实证据', done: false }], 'auto', 110000)
    assert.strictEqual(result.throttled, true, 'automatic snapshots are throttled within 30 seconds')
    result = p.addBackup('edge', '版本二', [{ id: '1', text: '核实证据', done: false }], 'manual', 131000)
    assert.strictEqual(result.added, true, 'manual snapshot bypasses automatic throttle')
    result = p.addBackup('edge', '版本三', [], 'auto', 132000)
    assert.strictEqual(result.throttled, true, 'a recent manual snapshot still counts as newest for auto throttle')
    for (let i = 3; i <= 8; i++) {
      p.addBackup('ring', '版本 ' + i, [{ id: 't' + i, text: '跟进 ' + i, done: false }], 'manual', 200000 + i * 1000)
    }
    let ring = p.readBackups('ring')
    assert.deepStrictEqual(Array.from(ring, (x) => x.text), ['版本 8', '版本 7', '版本 6', '版本 5', '版本 4'], 'newest five retained, oldest evicted')
    assert.deepStrictEqual(Array.from(ring[0].todos, (x) => x.text), ['跟进 8'], 'todo state restored with content')
    storage.set(p.backupKey('ring'), '{broken')
    assert.deepStrictEqual(Array.from(p.readBackups('ring')), [], 'corrupt history is ignored, not thrown')
    assert.strictEqual(p.todoHasDuplicate([{ id: 'a', text: 'Check LOG' }], ' check log ', undefined), true)
    assert.strictEqual(p.todoHasDuplicate([{ id: 'a', text: 'Check LOG' }], ' check log ', 'a'), false, 'editing itself is not a duplicate')
    assert.strictEqual(p.todoHasDuplicate([{ id: 'a', text: 'Check LOG' }], '   '), false)
    storage.clear()
    ok('pure recovery checks: normalized signatures, no empty/duplicate snapshots, throttle, newest five, corrupt reads')

    const d = mountNote({ sessionId: 'dedupe-ui' })
    let input = byData(d.rt, 'data-dsh-shiftnote-todo-input') || byClass(d.rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onChange({ target: { value: '核实真实运行结果' } }); d.settle()
    input = byClass(d.rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onKeyDown(keyEvent('Enter'))
    d.settle()
    assert.strictEqual(JSON.parse(storage.get('dsh-shiftnote.v1.dedupe-ui')).todos.length, 1)
    input = byClass(d.rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onChange({ target: { value: '  核实真实运行结果  ' } }); d.settle()
    input = byClass(d.rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onKeyDown(keyEvent('Enter')); d.settle()
    assert.strictEqual(JSON.parse(storage.get('dsh-shiftnote.v1.dedupe-ui')).todos.length, 1, 'duplicate work item not persisted twice')
    assert.strictEqual(byClass(d.rt.vnode, 'dsh-sp-todo').length, 1)
    assert(vtext(byData(d.rt, 'data-dsh-shiftnote-dedupe')).includes('已有'), 'visible duplicate explanation')
    d.rt.unmount()
    storage.clear()
    ok('to-do UI: normalized duplicate is blocked with visible explanation and original list stays intact')
  }

  section('recovery drawer: manual snapshot, restore with safety copy, clear recovery copy')
  {
    const p = exportsObj.__test
    storage.clear()
    const v = mountNote({ sessionId: 'restore-ui' })
    let area = byClass(v.rt.vnode, 'dsh-sp-textarea')[0]
    area.props.onChange({ target: { value: '第一版：准备写清证据边界' } }); v.settle(); await sleep(420); v.settle()
    area = byClass(v.rt.vnode, 'dsh-sp-textarea')[0]
    area.props.onChange({ target: { value: '第二版：已经完成了一项检查' } }); v.settle(); await sleep(420); v.settle()
    assert.strictEqual(p.readBackups('restore-ui').length, 1, 'first persisted version kept automatically')
    v.rt.click(byData(v.rt, 'data-dsh-shiftnote-backup-open')); v.settle()
    assert(byData(v.rt, 'data-dsh-shiftnote-backup-panel'), 'recovery drawer opens on demand')
    assert.strictEqual(byClass(v.rt.vnode, 'dsh-sp-bk-row').length, 1)
    v.rt.click(byData(v.rt, 'data-dsh-shiftnote-backup-now')); v.settle()
    assert(vtext(byData(v.rt, 'data-dsh-shiftnote-backup-notice')).length > 0, 'manual backup gives visible feedback')
    assert.strictEqual(p.readBackups('restore-ui').length, 2, 'manual snapshot of current version recorded')
    // Save one more draft so the version replaced by a restore is not already in history.
    area = byClass(v.rt.vnode, 'dsh-sp-textarea')[0]
    area.props.onChange({ target: { value: '过渡版：仍值得保留但不在历史里' } }); v.settle(); await sleep(420); v.settle()
    assert.strictEqual(p.readBackups('restore-ui').length, 2, 'automatic save inside the throttle window adds no extra history')
    // The visible newest row is the current version; restore the older first version.
    const restoreButtons = find(v.rt.vnode, (n) => n.props && n.props['data-dsh-shiftnote-backup-restore'])
    assert.strictEqual(restoreButtons.length, 2, 'two recovery rows rendered')
    v.rt.click(restoreButtons[1]); v.settle()
    let entry = JSON.parse(storage.get('dsh-shiftnote.v1.restore-ui'))
    assert.strictEqual(entry.text, '第一版：准备写清证据边界', 'primary note replaced by chosen snapshot')
    assert.strictEqual(byClass(v.rt.vnode, 'dsh-sp-textarea')[0].props.value, '第一版：准备写清证据边界', 'visible editor shows restored text')
    assert(vtext(byData(v.rt, 'data-dsh-shiftnote-backup-notice')).length > 0)
    const afterRestore = p.readBackups('restore-ui')
    assert(afterRestore.some((x) => x.text === '过渡版：仍值得保留但不在历史里' && x.reason === 'restore'), 'the replaced current version is kept as a safety copy')
    assert(afterRestore.some((x) => x.text === '第二版：已经完成了一项检查'), 'older manual snapshot still retained')
    assert.strictEqual(afterRestore[0].reason, 'restore')
    // Typing a fresh note then clearing leaves its text recoverable.
    area = byClass(v.rt.vnode, 'dsh-sp-textarea')[0]
    area.props.onChange({ target: { value: '待清空的手写内容' } }); v.settle(); await sleep(420); v.settle()
    v.rt.click(buttonByText(v.rt, '清空')); v.settle()
    v.rt.click(buttonByText(v.rt, '确认清空')); v.settle()
    assert.strictEqual(storage.has('dsh-shiftnote.v1.restore-ui'), false, 'confirmed clear still clears the empty-text/no-todo primary entry after storing recovery copy')
    assert(p.readBackups('restore-ui').some((x) => x.text === '待清空的手写内容' && x.reason === 'clear'), 'confirmed clear leaves a labelled recovery copy')
    v.rt.unmount()
    storage.clear()
    ok('recovery UI: manual snapshot, older version restore, visible feedback, safety copy and clear backup all work')
  }

  section('multi-window: apply clean remote edits, never overwrite dirty local work, archive conflicts')
  {
    const p = exportsObj.__test
    storage.clear(); hostSync.length = 0
    const w = mountNote({ sessionId: 'sync-ui' })
    const entryKey = 'dsh-shiftnote.v1.sync-ui'
    let area = byClass(w.rt.vnode, 'dsh-sp-textarea')[0]
    area.props.onChange({ target: { value: '本地稳定版' } }); w.settle(); await sleep(420); w.settle()
    assert.strictEqual(JSON.parse(storage.get(entryKey)).text, '本地稳定版')
    const hostCallsBefore = hostSync.length
    const remoteAt = Date.now() + 5000
    const remote = { text: '另一个窗口写入的新版本', updatedAt: remoteAt, todos: [{ id: 'r1', text: '远端待办', done: false }] }
    const rawRemote = JSON.stringify(remote)
    storage.set(entryKey, rawRemote)
    fireWin('storage', { key: entryKey, newValue: rawRemote })
    w.settle()
    assert.strictEqual(byClass(w.rt.vnode, 'dsh-sp-textarea')[0].props.value, '另一个窗口写入的新版本', 'clean local editor receives newer remote snapshot')
    assert(byClass(w.rt.vnode, 'dsh-sp-todo-text').map((n) => vtext(n)).includes('远端待办'), 'remote to-do list rendered')
    assert(byData(w.rt, 'data-dsh-shiftnote-sync'), 'visible sync acknowledgement')
    assert.strictEqual(storage.get(entryKey), rawRemote, 'applying remote does not echo/write back')
    assert.strictEqual(hostSync.length, hostCallsBefore, 'applying remote does not generate a second host mirror call')
    // A local dirty draft must survive an incoming update. The remote version is kept.
    area = byClass(w.rt.vnode, 'dsh-sp-textarea')[0]
    area.props.onChange({ target: { value: '本地尚未保存的紧急草稿' } }); w.settle()
    const remote2 = { text: '冲突期间另一个窗口的更新', updatedAt: remoteAt + 5000, todos: [{ id: 'r2', text: '不能弄丢的远端待办', done: false }] }
    const rawRemote2 = JSON.stringify(remote2)
    storage.set(entryKey, rawRemote2)
    fireWin('storage', { key: entryKey, newValue: rawRemote2 })
    w.settle()
    assert.strictEqual(byClass(w.rt.vnode, 'dsh-sp-textarea')[0].props.value, '本地尚未保存的紧急草稿', 'dirty local text is never silently overwritten')
    assert(storage.get(entryKey).includes('冲突期间另一个窗口的更新'), 'incoming remote version left intact in primary storage')
    const archived = p.readBackups('sync-ui').filter((x) => x.text === '冲突期间另一个窗口的更新')
    assert.strictEqual(archived.length, 1, 'conflicting remote version archived exactly once')
    assert.strictEqual(archived[0].reason, 'other-window')
    assert.strictEqual(archived[0].todos[0].text, '不能弄丢的远端待办', 'conflicting remote to-dos archived with text')
    assert(vtext(byData(w.rt, 'data-dsh-shiftnote-sync')).length > 0, 'visible conflict explanation')
    w.rt.unmount()
    storage.clear()
    ok('two-window simulation: clean live sync updates note/to-dos without echo; dirty conflict keeps both versions with clear notice')
  }

  section('host sync status: real receipts, request generations, visible retry')
  {
    const originalFetch = sandbox.fetch
    const pending = []
    sandbox.fetch = function (path, options) {
      let settle
      const promise = new Promise((resolve) => { settle = resolve })
      let body = null
      try { body = JSON.parse(options && options.body ? options.body : 'null') } catch (error) { body = options && options.body }
      pending.push({
        path, options, body,
        reply(httpOk, bodyOk) {
          settle({ ok: httpOk, status: httpOk ? 200 : 503, json: () => Promise.resolve({ ok: bodyOk }) })
        },
      })
      return promise
    }
    const u = mountNote({ sessionId: 'host-status-ui' })
    try {
      const callsFor = (value) => pending.filter((x) => x.body && x.body.text === value)
      let area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      area.props.onChange({ target: { value: '第一版：等回执' } }); u.settle()
      let state = byData(u.rt, 'data-dsh-shiftnote-sync-state')
      assert(state && state.props['data-dsh-shiftnote-sync-state'] === 'pending', 'local edit enters pending without claiming delivery')
      assert.strictEqual(vtext(byClass(u.rt.vnode, 'dsh-sp-sync-text')[0]), '正在同步')
      assert(!byData(u.rt, 'data-dsh-shiftnote-sync-retry'), 'no retry while request is in flight')
      await sleep(420); u.settle()
      assert.strictEqual(callsFor('第一版：等回执').length, 1, 'debounced edit reaches the host route once')
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-sync-state').props['data-dsh-shiftnote-sync-state'], 'pending', 'no receipt yet means still syncing')
      const oldRequest = callsFor('第一版：等回执')[0]
      assert.strictEqual(oldRequest.body.sessionId, 'host-status-ui')
      assert(oldRequest.options.method === 'POST' || oldRequest.options.method === 'post')
      area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      area.props.onChange({ target: { value: '第二版：旧回执不能给我盖章' } }); u.settle()
      await sleep(420); u.settle()
      const secondVersion = Number(byData(u.rt, 'data-dsh-shiftnote-sync-state').props['data-dsh-shiftnote-sync-version'])
      const secondRequest = callsFor('第二版：旧回执不能给我盖章')[0]
      assert(secondRequest, 'second edit starts its own request after the local save delay')
      oldRequest.reply(true, true); await sleep(0); u.settle()
      state = byData(u.rt, 'data-dsh-shiftnote-sync-state')
      assert.strictEqual(state.props['data-dsh-shiftnote-sync-state'], 'pending', 'old successful response cannot mark a newer unsaved revision synced')
      assert(!vtext(byClass(u.rt.vnode, 'dsh-sp-sync-text')[0]).includes('已同步到宿主'))
      secondRequest.reply(false, true); await sleep(0); u.settle()
      state = byData(u.rt, 'data-dsh-shiftnote-sync-state')
      assert.strictEqual(state.props['data-dsh-shiftnote-sync-state'], 'failed', 'HTTP failure is visible')
      assert.strictEqual(vtext(byClass(u.rt.vnode, 'dsh-sp-sync-text')[0]), '仅本机保存，尚未同步到宿主')
      assert(byData(u.rt, 'data-dsh-shiftnote-sync-retry'), 'failed mirror exposes a small retry action')

      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-sync-retry')); u.settle()
      assert.strictEqual(callsFor('第二版：旧回执不能给我盖章').length, 2, 'retry resends the current note, not an old draft')
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-sync-state').props['data-dsh-shiftnote-sync-state'], 'pending')
      assert(!byData(u.rt, 'data-dsh-shiftnote-sync-retry'), 'retry is hidden while the new request runs')
      callsFor('第二版：旧回执不能给我盖章')[1].reply(true, false); await sleep(0); u.settle()
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-sync-state').props['data-dsh-shiftnote-sync-state'], 'failed', 'HTTP 200 without the route receipt is still not delivered')
      assert(byData(u.rt, 'data-dsh-shiftnote-sync-retry'))
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-sync-retry')); u.settle()
      assert.strictEqual(callsFor('第二版：旧回执不能给我盖章').length, 3)
      callsFor('第二版：旧回执不能给我盖章')[2].reply(true, true); await sleep(0); u.settle()
      state = byData(u.rt, 'data-dsh-shiftnote-sync-state')
      assert.strictEqual(state.props['data-dsh-shiftnote-sync-state'], 'synced', 'HTTP success plus ok receipt marks delivered')
      assert.strictEqual(Number(state.props['data-dsh-shiftnote-sync-version']), secondVersion, 'receipt is bound to current write generation')
      assert(/^已同步到宿主 \d{2}:\d{2}$/.test(vtext(byClass(u.rt.vnode, 'dsh-sp-sync-text')[0])), 'success shows the acknowledgement time')
      assert(!byData(u.rt, 'data-dsh-shiftnote-sync-retry'), 'retry disappears after confirmed delivery')
      if (callsFor('')[0]) {
        callsFor('')[0].reply(false, false); await sleep(0); u.settle()
        assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-sync-state').props['data-dsh-shiftnote-sync-state'], 'synced', 'even an older failed request cannot downgrade a later confirmed revision')
      }
      ok('sync status UI: pending / delivered time / local-only states; route receipt required; retry works')
    } finally {
      u.rt.unmount(); sandbox.fetch = originalFetch; storage.clear()
    }
  }

  section('plain-text note skeleton: insert at caret or end without replacing existing notes')
  {
    const p = exportsObj.__test
    const fields = '目标：\n已确认：\n未完成：\n下一步：\n不要重复：'
    const originalSetRange = El.prototype.setSelectionRange
    const u = mountNote({ sessionId: 'skeleton-ui' })
    try {
      El.prototype.setSelectionRange = function (start, end) { this._caret = [start, end] }
      let area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      let node = area.props.ref.current
      node.selectionStart = 0; node.selectionEnd = 0
      let prevented = false
      const skeletonButton = byData(u.rt, 'data-dsh-shiftnote-note-skeleton')
      assert(skeletonButton && vtext(skeletonButton).includes('新建手记'), 'new-note action sits beside the editor')
      skeletonButton.props.onMouseDown({ preventDefault() { prevented = true } })
      assert(prevented, 'pressing the button keeps editor focus and selection')
      u.rt.click(skeletonButton); u.settle(); await sleep(10); u.settle()
      area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      assert.strictEqual(area.props.value, fields, 'empty note receives exactly five plain-text fields')
      assert.strictEqual(document.activeElement, area.props.ref.current, 'caret returns to the note editor')
      assert.deepStrictEqual(area.props.ref.current._caret, [3, 3], 'caret sits after 目标： so the user can type immediately')
      assert.strictEqual(u.store.calls.length, 0, 'skeleton inserts only into the note, never the chat composer')

      // Append at the end of already saved text, retaining every character and a blank separator.
      area.props.onChange({ target: { value: '手写原稿' } }); u.settle(); await sleep(420); u.settle()
      area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      area.props.ref.current.selectionEnd = area.props.ref.current.selectionStart = '手写原稿'.length
      let calls = hostSync.length
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-note-skeleton')); u.settle(); await sleep(10); u.settle()
      assert.strictEqual(byClass(u.rt.vnode, 'dsh-sp-textarea')[0].props.value, '手写原稿\n\n' + fields, 'existing note is kept intact and gets one separated skeleton')
      assert.strictEqual(hostSync.length, calls, 'template insertion itself does not call a model or any extra endpoint')

      // Mid-note cursor: append between the two existing paragraphs without losing either side.
      area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      area.props.onChange({ target: { value: '上半段\n\n下半段' } }); u.settle()
      area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      area.props.ref.current.selectionEnd = area.props.ref.current.selectionStart = '上半段'.length
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-note-skeleton')); u.settle(); await sleep(10); u.settle()
      assert.strictEqual(byClass(u.rt.vnode, 'dsh-sp-textarea')[0].props.value, '上半段\n\n' + fields + '\n\n下半段', 'cursor insertion preserves both halves and separates new text from them')

      // A text selection is not overwritten: insert after selectionEnd.
      area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      area.props.onChange({ target: { value: 'A保留这段B' } }); u.settle()
      area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      area.props.ref.current.selectionStart = 1; area.props.ref.current.selectionEnd = 5
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-note-skeleton')); u.settle(); await sleep(10); u.settle()
      const selectedResult = byClass(u.rt.vnode, 'dsh-sp-textarea')[0].props.value
      assert(selectedResult.startsWith('A保留这段\n\n目标：'), 'selected original text remains untouched')
      assert(selectedResult.endsWith('\n\nB'), 'text after the selection stays in place')

      // Existing blank line: do not add a third newline. The saved value mirrors normally.
      area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      area.props.onChange({ target: { value: '已有开头\n\n' } }); u.settle()
      area = byClass(u.rt.vnode, 'dsh-sp-textarea')[0]
      area.props.ref.current.selectionEnd = area.props.ref.current.selectionStart = area.props.value.length
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-note-skeleton')); u.settle(); await sleep(10); u.settle()
      assert.strictEqual(byClass(u.rt.vnode, 'dsh-sp-textarea')[0].props.value, '已有开头\n\n' + fields)
      await sleep(420); u.settle()
      assert.strictEqual(JSON.parse(storage.get('dsh-shiftnote.v1.skeleton-ui')).text, '已有开头\n\n' + fields, 'inserted text persists through the normal note path, with no separate summary object')
      ok('new-note skeleton UI: fixed five fields, caret/end insertion, selection preserved, spacing normalized, plain local text')
    } finally {
      El.prototype.setSelectionRange = originalSetRange
      u.rt.unmount(); storage.clear()
    }
  }

  section('host-owned handoff slot: authoritative reads, explicit writes and failure recovery')
  {
    const ROUTE = '/dsh-shiftnote/handoff'
    const CACHE = 'dsh-shiftnote.v1.host-handoff.v1'
    const LAST = 'dsh-shiftnote.v1.last-handoff'
    const entry = (text) => JSON.stringify({ text, updatedAt: Date.now(), todos: [] })
    const requestBody = (options) => JSON.parse(options && options.body ? options.body : 'null')
    const failedReply = () => Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({ ok: false }) })
    const originalFetch = sandbox.fetch

    // A browser cache and legacy browser-only data are never read as the
    // authoritative saved handoff. Legacy data stays local until an explicit
    // import makes it a new host snapshot.
    resetFakeHandoff(); storage.clear(); clipboardWrites.length = 0; hostSync.length = 0
    const now = Date.now()
    const cached = {
      id: 'hcached00000000000001', text: 'CACHE-MUST-NOT-APPEAR', fromSessionId: 'cache-origin',
      savedAt: now, generatedAt: now, stamp: 'sn1:1:0123456789abcdef',
    }
    storage.set(CACHE, JSON.stringify({ schema: 1, revision: 9, snapshot: cached }))
    storage.set(LAST, JSON.stringify({
      text: '旧版本机记录：只有手动导入才进宿主。', fromSessionId: 'legacy-origin',
      savedAt: now, generatedAt: now, stamp: 'sn1:1:fedcba9876543210',
    }))
    let u = mountNote({ sessionId: 'fresh-browser' })
    try {
      await flushNote(u)
      const reads = hostSync.filter((call) => call.path === ROUTE)
      assert(reads.length === 1 && reads[0].body === null, 'mount asks the host once for the saved slot')
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-handoff-resume'), undefined, 'a local cache cannot produce a resume banner when the host slot is empty')
      assert(!vtext(u.rt.vnode).includes('CACHE-MUST-NOT-APPEAR'), 'cache text is not rendered as saved content')
      const legacy = byData(u.rt, 'data-dsh-shiftnote-handoff-slot')
      assert.strictEqual(legacy.props['data-dsh-shiftnote-handoff-slot'], 'legacy', 'old browser-only data is labelled separately')
      assert.strictEqual(fakeHandoffSlot.revision, 0, 'merely loading old local data does not upload it')
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-legacy-view')); u.settle()
      const oldModal = byData(u.rt, 'data-dsh-shiftnote-handoff')
      assert.strictEqual(oldModal.props['data-dsh-shiftnote-handoff'], 'legacy')
      assert(vtext(oldModal).includes('旧版本机记录'))
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-handoff-copy').props.disabled, true, 'legacy preview cannot bypass the host save boundary')
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-handoff-insert').props.disabled, true)
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-close')); u.settle()
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-legacy-import')); u.settle()
      await flushNote(u)
      assert.strictEqual(fakeHandoffSlot.revision, 1, 'explicit import creates the first host snapshot')
      assert.strictEqual(fakeHandoffSlot.snapshot.text, '旧版本机记录：只有手动导入才进宿主。')
      assert.strictEqual(storage.has(LAST), false, 'legacy record is removed only after the host confirms import')
      assert(byData(u.rt, 'data-dsh-shiftnote-handoff-resume'), 'the imported host snapshot is now visible to a fresh session')
      ok('host empty: cache is ignored, legacy is viewable but inert until explicit import')

      // Host unavailable is shown explicitly; the cached snapshot is not a
      // fallback that could look authoritative.
      u.rt.unmount(); resetFakeHandoff(); storage.clear()
      storage.set(CACHE, JSON.stringify({ schema: 1, revision: 4, snapshot: cached }))
      const realFetch = originalFetch
      sandbox.fetch = function (path, options) {
        if (String(path).split('?')[0] === ROUTE && (!options || !options.method || options.method === 'GET')) return failedReply()
        return realFetch(path, options)
      }
      u = mountNote({ sessionId: 'host-down' })
      await flushNote(u)
      const down = byData(u.rt, 'data-dsh-shiftnote-handoff-slot')
      assert.strictEqual(down.props['data-dsh-shiftnote-handoff-slot'], 'unavailable')
      assert(vtext(down).includes('宿主交班单暂不可用'))
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-handoff-resume'), undefined)
      assert(!vtext(u.rt.vnode).includes('CACHE-MUST-NOT-APPEAR'), 'an unavailable host is never disguised by cached content')
      u.rt.unmount(); sandbox.fetch = realFetch; resetFakeHandoff(); storage.clear()

      // Copy publishes once. The first response is lost after the host
      // committed it: retrying with the same id cannot create a second save.
      hostSync.length = 0
      storage.set('dsh-shiftnote.v1.retry-publish', entry('回执丢了，但宿主已经保存。'))
      let dropAck = true
      sandbox.fetch = function (path, options) {
        const body = String(path).split('?')[0] === ROUTE ? requestBody(options) : null
        if (String(path).split('?')[0] === ROUTE && body && body.action === 'publish' && dropAck) {
          dropAck = false
          realFetch(path, options)
          return Promise.reject(new Error('lost acknowledgement'))
        }
        return realFetch(path, options)
      }
      u = mountNote({ sessionId: 'retry-publish' })
      await flushNote(u)
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-open')); u.settle()
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-copy')); u.settle()
      await flushNote(u)
      const firstSave = fakeHandoffSlot.snapshot
      assert(firstSave && fakeHandoffSlot.revision === 1 && clipboardWrites.length === 1, 'copy wrote clipboard and reached the host')
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-handoff-slot').props['data-dsh-shiftnote-handoff-slot'], 'publish', 'lost receipt is reported as not confirmed')
      assert(vtext(byData(u.rt, 'data-dsh-shiftnote-handoff-slot')).includes('仅在本机保存，尚未同步到宿主'))
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-retry')); u.settle()
      await flushNote(u)
      const publishes = hostSync.filter((call) => call.path === ROUTE && call.body && call.body.action === 'publish')
      assert.strictEqual(publishes.length, 2)
      assert.strictEqual(publishes[0].body.snapshot.id, publishes[1].body.snapshot.id, 'retry reuses the same snapshot id')
      assert.strictEqual(publishes[1].body.expectedRevision, 0, 'retry keeps the original compare-and-set expectation')
      assert.strictEqual(fakeHandoffSlot.revision, 1, 'idempotent retry does not advance the host revision twice')
      assert.strictEqual(fakeHandoffSlot.snapshot.id, firstSave.id)
      assert.strictEqual(storage.has(LAST), false, 'new snapshots stay out of the legacy browser slot')
      assert(storage.has(CACHE), 'confirmed host data is mirrored into the local cache')
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-handoff').props['data-dsh-shiftnote-handoff'], 'saved')

      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-copy')); u.settle()
      await flushNote(u)
      assert.strictEqual(clipboardWrites.length, 2, 'copying the already saved preview still copies its text')
      assert.strictEqual(fakeHandoffSlot.revision, 1, 'copying the same saved preview does not publish again')
      assert.strictEqual(hostSync.filter((call) => call.path === ROUTE && call.body && call.body.action === 'publish').length, 2)
      ok('lost publish receipt: explicit local-only notice, same-id retry deduplicated, repeated copy does not save twice')

      // Another window wins between GET and POST. This window reports the
      // conflict and adopts the winner for inspection, never overwriting it.
      u.rt.unmount(); sandbox.fetch = realFetch; resetFakeHandoff(); storage.clear(); hostSync.length = 0
      storage.set('dsh-shiftnote.v1.conflict-source', entry('本窗口的预览，不应覆盖赢家。'))
      u = mountNote({ sessionId: 'conflict-source' })
      await flushNote(u)
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-open')); u.settle()
      const winner = {
        id: 'hwinner00000000000001', text: '另一个窗口已经保存的赢家。', fromSessionId: 'other-window',
        savedAt: Date.now(), generatedAt: Date.now(), stamp: 'sn1:2:aaaaaaaaaaaaaaaa',
      }
      fakeHandoffSlot = { revision: 1, snapshot: winner }
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-copy')); u.settle()
      await flushNote(u)
      assert.deepStrictEqual(fakeHandoffSlot, { revision: 1, snapshot: winner }, 'stale publisher cannot overwrite the winning snapshot')
      const conflictBar = byData(u.rt, 'data-dsh-shiftnote-handoff-slot')
      assert.strictEqual(conflictBar.props['data-dsh-shiftnote-handoff-slot'], 'conflict')
      assert(vtext(conflictBar).includes('另一个窗口已更新交班单，未覆盖'))
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-handoff'), undefined, 'conflicting preview closes instead of looking saved')
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-retry')); u.settle()
      await flushNote(u)
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-handoff-slot').props['data-dsh-shiftnote-handoff-slot'], 'status', 'conflict notice clears and the authoritative winner status remains')
      assert.strictEqual(byData(u.rt, 'data-dsh-shiftnote-handoff-slot').props['data-dsh-shiftnote-handoff-auto'], 'true')
      assert.deepStrictEqual(fakeHandoffSlot, { revision: 1, snapshot: winner })
      u.rt.unmount()
      u = mountNote({ sessionId: 'after-conflict-empty' })
      await flushNote(u)
      const winnerResume = byData(u.rt, 'data-dsh-shiftnote-handoff-resume')
      assert(winnerResume && winnerResume.props['data-dsh-shiftnote-handoff-resume'] === 'other-window', 'a later empty session can offer the winning owner snapshot')
      assert.deepStrictEqual(fakeHandoffSlot, { revision: 1, snapshot: winner })
      ok('concurrent publisher conflict: no overwrite, explicit notice, host reload and later session expose the winner')

      // A failed clear can be retried safely. The draft is not touched until
      // the host confirms that the one-shot slot was consumed.
      u.rt.unmount(); resetFakeHandoff(); storage.clear(); hostSync.length = 0; clipboardWrites.length = 0
      storage.set('dsh-shiftnote.v1.clear-retry', entry('交班内容：清位回执失败后重试。'))
      u = mountNote({ sessionId: 'clear-retry' })
      await flushNote(u)
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-open')); u.settle()
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-copy')); u.settle()
      await flushNote(u)
      const savedForClear = fakeHandoffSlot.snapshot
      assert(savedForClear && fakeHandoffSlot.revision === 1)
      let failClear = true
      sandbox.fetch = function (path, options) {
        const body = String(path).split('?')[0] === ROUTE ? requestBody(options) : null
        if (String(path).split('?')[0] === ROUTE && body && body.action === 'clear' && failClear) {
          failClear = false
          return failedReply()
        }
        return realFetch(path, options)
      }
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-insert')); u.settle()
      await flushNote(u)
      assert.strictEqual(u.store.calls.length, 0, 'draft is untouched when host clear is not confirmed')
      assert.strictEqual(fakeHandoffSlot.revision, 1)
      assert.strictEqual(fakeHandoffSlot.snapshot.id, savedForClear.id)
      const clearBar = byData(u.rt, 'data-dsh-shiftnote-handoff-slot')
      assert.strictEqual(clearBar.props['data-dsh-shiftnote-handoff-slot'], 'clear')
      assert(vtext(clearBar).includes('尚未确认宿主已清除，草稿未插入'))
      assert(byData(u.rt, 'data-dsh-shiftnote-handoff'), 'preview remains usable after a failed clear')
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-retry')); u.settle()
      await flushNote(u)
      assert.strictEqual(fakeHandoffSlot.revision, 2)
      assert.strictEqual(fakeHandoffSlot.snapshot, null)
      assert.strictEqual(u.store.calls.length, 1, 'retry clears once then inserts once')
      assert.strictEqual(u.store.draft, savedForClear.text)
      ok('clear failure: host snapshot retained, draft untouched, retry consumes then inserts once')

      // If writing the composer throws after a confirmed clear, restore the
      // same snapshot on the host. A failed restore offers restore-only retry;
      // that retry never reinserts into the composer.
      u.rt.unmount(); sandbox.fetch = realFetch; resetFakeHandoff(); storage.clear(); hostSync.length = 0
      storage.set('dsh-shiftnote.v1.restore-retry', entry('交班内容：草稿写入抛错后要恢复宿主快照。'))
      u = mountNote({ sessionId: 'restore-retry' })
      await flushNote(u)
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-open')); u.settle()
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-copy')); u.settle()
      await flushNote(u)
      const savedForRestore = fakeHandoffSlot.snapshot
      u.baseProps.inputActions = {
        setDraft(next) { u.store.calls.push(next); throw new Error('composer refused draft') },
      }
      u.settle()
      let failRestore = true
      sandbox.fetch = function (path, options) {
        const body = String(path).split('?')[0] === ROUTE ? requestBody(options) : null
        if (String(path).split('?')[0] === ROUTE && body && body.action === 'publish' && body.expectedRevision === 2 && failRestore) {
          failRestore = false
          return failedReply()
        }
        return realFetch(path, options)
      }
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-insert')); u.settle()
      await flushNote(u)
      assert.strictEqual(u.store.calls.length, 1, 'composer was attempted once and threw')
      assert.strictEqual(fakeHandoffSlot.revision, 2)
      assert.strictEqual(fakeHandoffSlot.snapshot, null, 'restore failure leaves the consumed slot visibly empty')
      const restoreBar = byData(u.rt, 'data-dsh-shiftnote-handoff-slot')
      assert.strictEqual(restoreBar.props['data-dsh-shiftnote-handoff-slot'], 'restore')
      assert(vtext(restoreBar).includes('交班单恢复失败'))
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-retry')); u.settle()
      await flushNote(u)
      assert.strictEqual(fakeHandoffSlot.revision, 3)
      assert.strictEqual(fakeHandoffSlot.snapshot.id, savedForRestore.id, 'compensation restores the same snapshot id')
      assert.strictEqual(fakeHandoffSlot.snapshot.text, savedForRestore.text)
      assert.strictEqual(u.store.calls.length, 1, 'restore retry must not write the draft again')
      const restoredBar = byData(u.rt, 'data-dsh-shiftnote-handoff-slot')
      assert.strictEqual(restoredBar.props['data-dsh-shiftnote-handoff-slot'], 'restored')
      assert(vtext(restoredBar).includes('草稿未插入；交班单已恢复到宿主'))
      ok('composer throws after clear: failed restore is explicit; restore-only retry recovers host without reinserting')

      // If the user keeps typing while clear is in flight, the handoff is
      // appended to the latest draft rather than overwriting it with the
      // composer snapshot captured at click time.
      u.rt.unmount(); sandbox.fetch = realFetch; resetFakeHandoff(); storage.clear(); hostSync.length = 0
      storage.set('dsh-shiftnote.v1.latest-draft', entry('交班内容：追加到最新草稿。'))
      u = mountNote({ sessionId: 'latest-draft', draft: '点击时的旧草稿' })
      await flushNote(u)
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-open')); u.settle()
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-copy')); u.settle()
      await flushNote(u)
      const savedForLatest = fakeHandoffSlot.snapshot
      let releaseClear = null
      let held = false
      sandbox.fetch = function (path, options) {
        const body = String(path).split('?')[0] === ROUTE ? requestBody(options) : null
        if (String(path).split('?')[0] === ROUTE && body && body.action === 'clear' && !held) {
          held = true
          return new Promise((resolve) => { releaseClear = () => resolve(realFetch(path, options)) })
        }
        return realFetch(path, options)
      }
      assert(savedForLatest && fakeHandoffSlot.revision === 1)
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-insert')); u.settle()
      await flushNote(u, 2)
      assert(releaseClear, 'clear request is in flight')
      u.store.draft = '用户在等待回执时刚刚续写的新草稿'
      u.settle()
      releaseClear(); await flushNote(u, 12)
      assert.strictEqual(fakeHandoffSlot.revision, 2)
      assert.strictEqual(fakeHandoffSlot.snapshot, null)
      assert.strictEqual(u.store.calls.length, 1)
      assert.strictEqual(u.store.draft, '用户在等待回执时刚刚续写的新草稿\n\n' + savedForLatest.text, 'newest composer text is preserved and handoff is appended')
      ok('in-flight clear: handoff appends to the latest rendered composer draft, never the stale click-time value')
    } finally {
      u.rt.unmount(); sandbox.fetch = originalFetch
      resetFakeHandoff(); storage.clear()
    }
  }

  section('continuation status: host explains this session without changing the stored handoff')
  {
    const ROUTE = '/dsh-shiftnote/handoff'
    const CACHE = 'dsh-shiftnote.v1.host-handoff.v1'
    const p = exportsObj.__test
    const now = Date.now()
    const base = {
      state: 'active', autoResume: true, ttlMs: 24 * 60 * 60 * 1000, savedAt: now,
      renewedAt: null, expiresAt: now + 24 * 60 * 60 * 1000, remainingMs: 24 * 60 * 60 * 1000,
    }
    const eligible = p.normalizeHostStatus({ ...base, delivery: { state: 'eligible', autoResume: true, reason: 'eligible', workspace: 'same' } })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(eligible.delivery)), { state: 'eligible', autoResume: true, reason: 'eligible', workspace: 'same' })
    assert.strictEqual(p.normalizeHostStatus(base).delivery, null, 'older hosts without delivery stay readable')
    assert.strictEqual(p.normalizeHostStatus({ ...base, delivery: { state: 'eligible', autoResume: false, reason: 'eligible', workspace: 'same' } }), null, 'delivery must agree with the top-level decision')
    assert.strictEqual(p.normalizeHostStatus({ ...base, autoResume: false, delivery: { state: 'eligible', autoResume: true, reason: 'eligible', workspace: 'same' } }), null)
    assert.strictEqual(p.normalizeHostStatus({ ...base, delivery: { state: 'eligible', autoResume: true, reason: 'delivered', workspace: 'same' } }), null)
    assert.strictEqual(p.normalizeHostStatus({ ...base, delivery: { state: 'invented', autoResume: true, reason: 'invented', workspace: 'same' } }), null)
    assert.strictEqual(p.normalizeHostStatus({ ...base, delivery: { state: 'eligible', autoResume: true, reason: 'eligible', workspace: 'invented' } }), null, 'workspace relation must be one of the known states')
    assert.strictEqual(p.normalizeHostStatus({ ...base, delivery: { state: 'eligible', autoResume: true, reason: 'eligible' } }), null, 'a delivery without workspace relation is not guessed')
    assert.strictEqual(p.normalizeHostStatus({ ...base, delivery: [] }), null)

    const originalFetch = sandbox.fetch
    resetFakeHandoff(); storage.clear(); clipboardWrites.length = 0; hostSync.length = 0
    let u = null
    try {
      storage.set('dsh-shiftnote.v1.continuation-source', JSON.stringify({ text: '交班内容：给本会话显示真实续接状态。', updatedAt: now, todos: [] }))
      u = mountNote({ sessionId: 'continuation-source' })
      await flushNote(u)
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-open')); u.settle()
      u.rt.click(byData(u.rt, 'data-dsh-shiftnote-handoff-copy')); u.settle()
      await flushNote(u)
      const saved = fakeHandoffSlot.snapshot
      assert(saved && fakeHandoffSlot.revision === 1)
      u.rt.unmount(); u = null

      let delivery = { state: 'source-session', autoResume: false, reason: 'source-session', workspace: 'same' }
      let topState = 'active'
      sandbox.fetch = async function (path, options) {
        const response = await originalFetch(path, options)
        const isRead = String(path).split('?')[0] === ROUTE && (!options || !options.method || options.method === 'GET')
        if (!isRead) return response
        const data = await response.json()
        return { ok: response.ok, status: response.status, json: () => Promise.resolve({ ...data, status: { ...data.status, state: topState, autoResume: delivery.autoResume, delivery } }) }
      }

      u = mountNote({ sessionId: 'continuation-source' })
      await flushNote(u)
      let bar = byData(u.rt, 'data-dsh-shiftnote-handoff-slot')
      assert.strictEqual(bar.props['data-dsh-shiftnote-handoff-state'], 'active', 'slot lifetime is still shown as active')
      assert.strictEqual(bar.props['data-dsh-shiftnote-handoff-auto'], 'false', 'source session is not promised an automatic injection')
      assert.strictEqual(bar.props['data-dsh-shiftnote-handoff-delivery'], 'source-session')
      assert.strictEqual(bar.props['data-dsh-shiftnote-handoff-workspace'], 'same')
      assert(!bar.props.className.includes('is-ok'), 'active slot with no automatic delivery is not painted as a green success')
      assert(vtext(bar).includes('交班单有效'), 'the slot lifetime and this session decision are described separately')
      assert(!vtext(bar).includes('可自动续接'), 'an active slot alone never promises this session an injection')
      assert(vtext(bar).includes('工作区：与本会话相同'))
      assert(vtext(bar).includes('本会话：由本会话保存，不回注到来源会话'))
      assert(byData(u.rt, 'data-dsh-shiftnote-handoff-renew'), 'the owner can still explicitly extend the slot')
      assert.deepStrictEqual(fakeHandoffSlot.snapshot, saved, 'opening the status card does not rewrite or renew the snapshot')
      u.rt.unmount(); u = null

      delivery = { state: 'eligible', autoResume: true, reason: 'eligible', workspace: 'same' }
      u = mountNote({ sessionId: 'continuation-target' })
      await flushNote(u)
      bar = byData(u.rt, 'data-dsh-shiftnote-handoff-slot')
      assert.strictEqual(bar.props['data-dsh-shiftnote-handoff-auto'], 'true')
      assert.strictEqual(bar.props['data-dsh-shiftnote-handoff-delivery'], 'eligible')
      assert.strictEqual(bar.props['data-dsh-shiftnote-handoff-workspace'], 'same')
      assert(bar.props.className.includes('is-ok'))
      assert(vtext(bar).includes('工作区：与本会话相同'))
      assert(vtext(bar).includes('本会话：下一轮符合条件的用户消息会附带注入'))
      assert(vtext(bar).includes('续期 24 小时'), 'explicit renewal remains available alongside the explanation')
      assert.deepStrictEqual(fakeHandoffSlot.snapshot, saved)
      assert.strictEqual(fakeHandoffSlot.revision, 1)
      assert.strictEqual(storage.has(CACHE), true, 'the confirmed host snapshot is still cached as before')
      u.rt.unmount(); u = null

      topState = 'workspace-mismatch'
      delivery = { state: 'workspace-mismatch', autoResume: false, reason: 'workspace-mismatch', workspace: 'different' }
      u = mountNote({ sessionId: 'continuation-other-workspace' })
      await flushNote(u)
      bar = byData(u.rt, 'data-dsh-shiftnote-handoff-slot')
      assert.strictEqual(bar.props['data-dsh-shiftnote-handoff-auto'], 'false')
      assert.strictEqual(bar.props['data-dsh-shiftnote-handoff-workspace'], 'different')
      assert(vtext(bar).includes('工作区：与本会话不同'))
      assert(vtext(bar).includes('本会话：来源工作区与本会话不同，不会自动注入'))
      assert(!byData(u.rt, 'data-dsh-shiftnote-handoff-renew'), 'a session in another workspace is not offered a renewal that the host would refuse')
      assert.deepStrictEqual(fakeHandoffSlot.snapshot, saved)
      assert.strictEqual(fakeHandoffSlot.revision, 1)
      ok('continuation status card: strict delivery normalization, neutral ineligible display, eligible display and unchanged slot')
    } finally {
      if (u) u.rt.unmount()
      sandbox.fetch = originalFetch
      resetFakeHandoff(); storage.clear()
    }
  }

  console.log('\nALL ' + passed + ' CHECKS PASSED')
  process.exit(0)
}

main().catch((e) => { console.error('\nFAILED:', e && e.stack || e); process.exit(1) })
