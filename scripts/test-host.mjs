// Host-side smoke test with an isolated USERPROFILE and no DSH_HOME override.
// Never touches the real DSH profile or ~/.dsh. Exercises the plugin's actual exported
// apply() -> webServer.register() path and the registered route over loopback.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fakeHome = mkdtempSync(join(root, '.test-host-'))
const originalUserProfile = process.env.USERPROFILE
const originalDshHome = process.env.DSH_HOME
process.env.USERPROFILE = fakeHome
delete process.env.DSH_HOME
assert.equal(homedir(), fakeHome, 'test must isolate os.homedir before importing host')

let passed = 0
function ok(name) {
  passed++
  console.log(`ok ${passed} - ${name}`)
}

let server
try {
  const mod = await import(pathToFileURL(join(root, 'index.js')).href + '?test=' + Date.now())
  assert.equal(mod.name, 'dsh-shiftnote')
  assert.equal(typeof mod.apply, 'function')
  assert.equal(mod.default.apply, mod.apply)
  ok('host module loads and exports name/apply/default')

  const routes = []
  const effects = []
  function effectHost(extra) {
    return {
      ...extra,
      effect(fn, label) {
        effects.push({ label, dispose: fn() })
      },
    }
  }
  const webHost = effectHost({
    webServer: {
      register(route) {
        routes.push(route)
        return () => { route.disposed = true }
      },
    },
  })
  const tools = []
  const hooks = []
  const liveSessions = new Map([
    ['session-A', { header: { cwd: 'C:\\Work\\ProjectA' } }],
  ])
  const toolHost = effectHost({
    tools: {
      register(tool) {
        tools.push(tool)
        return () => { tool.disposed = true }
      },
    },
  })
  const injectCalls = []
  mod.apply({
    inject(deps, fn) {
      injectCalls.push(deps)
      if (deps.includes('webServer')) fn(webHost)
      if (deps.includes('tools')) fn(toolHost)
    },
    get(service) {
      return service === 'sessions' ? { get: (id) => liveSessions.get(id) } : undefined
    },
    on(event, handler, options) {
      hooks.push({ event, handler, options })
    },
  })
  assert.deepEqual(injectCalls, [['webServer'], ['tools']])
  assert.equal(routes.length, 2)
  assert.equal(routes[0].kind, 'exact')
  assert.equal(routes[0].path, '/dsh-shiftnote/state')
  assert.equal(typeof routes[0].handler, 'function')
  assert.equal(routes[1].kind, 'exact')
  assert.equal(routes[1].path, '/dsh-shiftnote/handoff')
  assert.equal(typeof routes[1].handler, 'function')
  assert.equal(effects.length, 3)
  assert.ok(effects.every((effect) => typeof effect.dispose === 'function'))
  assert.equal(tools.length, 1)
  assert.equal(tools[0].name, 'read_shiftnote')
  assert.equal(tools[0].host, 'independent')
  assert.equal(tools[0].parameters.type, 'object')
  assert.equal(tools[0].parameters.additionalProperties, false)
  assert.equal(tools[0].parameters.properties.sessionId.type, 'string')
  assert.equal(tools[0].output.schema.type, 'object')
  assert.deepEqual(tools[0].output.schema.required, ['sessionId', 'empty', 'text', 'todos', 'counts'])
  assert.deepEqual(tools[0].output.schema.properties.todos.items.required, ['id', 'text', 'done'])
  assert.deepEqual(tools[0].output.schema.properties.counts.required, ['total', 'done', 'pending'])
  assert.equal(typeof tools[0].output.render, 'function')
  assert.equal(typeof tools[0].execute, 'function')
  assert.equal(hooks.length, 1)
  assert.equal(hooks[0].event, 'agent/pre-step')
  assert.equal(typeof hooks[0].handler, 'function')
  assert.equal(hooks[0].options.prepend, true)
  ok('apply registers state and handoff routes plus the plain JSON-Schema read_shiftnote definition without an SDK copy')

  server = createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://dsh.local').pathname
    const route = routes.find((item) => item.path === pathname)
    if (!route) {
      res.writeHead(404).end()
      return
    }
    route.handler(req, res)
  })
  await new Promise((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const base = `http://127.0.0.1:${server.address().port}/dsh-shiftnote/state`
  async function req(url, init) {
    const response = await fetch(url, init)
    return { status: response.status, headers: response.headers, body: await response.json() }
  }
  const post = (body) => req(base, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const handoffUrl = `http://127.0.0.1:${server.address().port}/dsh-shiftnote/handoff`
  const handoffFile = join(fakeHome, '.dsh', 'dsh-shiftnote', 'handoff.json')
  const handoffPost = (body) => req(handoffUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const getHandoff = () => req(handoffUrl)
  let idSequence = 0
  const snap = (text, savedAt = 1798617600000) => ({
    id: 'snapshot-' + String(++idSequence).padStart(8, '0'),
    text,
    fromSessionId: 'session-A',
    savedAt,
    generatedAt: savedAt,
    stamp: 'sn1:12:' + String(idSequence).padStart(16, '0'),
  })

  {
    const r = await post({
      sessionId: 'session-A',
      text: '状态：实现完成\n待验证：实机加载',
      todos: [
        { id: 'b', text: '  核对   实际结果  ', done: true },
        { id: 'a', text: '保留开放项', done: false },
        { text: '', done: false },
        null,
      ],
      updatedAt: 1798617600000,
    })
    assert.equal(r.status, 200)
    assert.deepEqual(r.body, { ok: true, updatedAt: 1798617600000 })
    assert.match(r.headers.get('content-type'), /^application\/json/)
    assert.equal(r.headers.get('cache-control'), 'no-store')
    const file = join(fakeHome, '.dsh', 'dsh-shiftnote', 'sessions', 'session-A.json')
    const stored = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(stored.sessionId, 'session-A')
    assert.equal(stored.text, '状态：实现完成\n待验证：实机加载')
    assert.deepEqual(stored.todos, [
      { id: 'b', text: '核对 实际结果', done: true },
      { id: 'a', text: '保留开放项', done: false },
    ])
    assert.deepEqual(readdirSync(dirname(file)), ['session-A.json'], 'atomic write leaves no temporary file')
    ok('POST mirrors the note and normalized to-dos into the isolated state directory')
  }

  {
    const r = await req(base + '?sessionId=session-A')
    assert.equal(r.status, 200)
    assert.deepEqual(r.body.state, {
      sessionId: 'session-A',
      text: '状态：实现完成\n待验证：实机加载',
      todos: [
        { id: 'b', text: '核对 实际结果', done: true },
        { id: 'a', text: '保留开放项', done: false },
      ],
      updatedAt: 1798617600000,
    })
    const empty = await req(base + '?sessionId=unknown-session')
    assert.deepEqual(empty.body.state, { sessionId: 'unknown-session', text: '', todos: [], updatedAt: 0 })
    ok('GET returns the persisted human note unchanged and an empty state for an unknown session')
  }

  {
    const r = await post({ sessionId: '../../outside', text: '仅隔离目录', todos: [] })
    assert.equal(r.status, 200)
    const files = readdirSync(join(fakeHome, '.dsh', 'dsh-shiftnote', 'sessions'))
    assert.ok(files.includes('.._.._outside.json'), 'path-like session ID becomes one filename in the state directory')
    assert.ok(files.every((name) => !name.includes('/') && !name.includes('\\')))
    ok('path-like session IDs cannot escape the fixed state directory')
  }

  {
    const missing = await post({ text: 'orphan' })
    assert.equal(missing.status, 400)
    assert.equal(missing.body.ok, false)
    const bad = await post('{broken')
    assert.equal(bad.status, 400)
    assert.equal(bad.body.error, 'invalid JSON')
    const method = await req(base, { method: 'DELETE' })
    assert.equal(method.status, 405)
    assert.equal(method.headers.get('allow'), 'GET, POST')
    const huge = await post({ sessionId: 'too-big', text: 'x'.repeat(520 * 1024) })
    assert.equal(huge.status, 413)
    assert.equal(huge.body.error, 'payload too large')
    ok('missing session, malformed JSON, wrong method and oversized payload yield explicit errors')
  }

  {
    const value = {
      sessionId: 'session-A',
      empty: false,
      text: '状态：实现完成\n待验证：实机加载',
      todos: [
        { id: 'b', text: '核对 实际结果', done: true },
        { id: 'a', text: '保留开放项', done: false },
      ],
      counts: { total: 2, done: 1, pending: 1 },
    }
    const rendered = tools[0].output.render({}, value)
    assert.equal(rendered.length, 1)
    assert.equal(rendered[0].type, 'text')
    assert.match(rendered[0].text, /not verified workspace evidence/)
    assert.match(rendered[0].text, /\[x\] 核对 实际结果/)
    assert.match(rendered[0].text, /\[ \] 保留开放项/)
    const fromAgent = await tools[0].execute({}, { agent: { session: { id: 'session-A' } } })
    assert.deepEqual(fromAgent, value)
    const empty = await tools[0].execute({ sessionId: '../../outside' }, {})
    assert.equal(empty.sessionId, '../../outside', 'echoes the caller-supplied label; lookup uses its sanitized form')
    assert.equal(empty.empty, false)
    assert.equal(empty.text, '仅隔离目录')
    ok('read_shiftnote returns persisted state and labels it as unverified human text')
  }

  {
    const fresh = await getHandoff()
    assert.equal(fresh.status, 200)
    assert.deepEqual(fresh.body, { ok: true, revision: 0, snapshot: null })
    assert.equal(existsSync(handoffFile), false, 'reading an empty slot creates no file')
    const noteFile = join(fakeHome, '.dsh', 'dsh-shiftnote', 'sessions', 'session-A.json')
    const noteBefore = readFileSync(noteFile, 'utf8')
    const s1 = snap('第一份带时点的交接单')
    const published = await handoffPost({ action: 'publish', expectedRevision: 0, snapshot: s1 })
    assert.equal(published.status, 200)
    assert.deepEqual(published.body, { ok: true, revision: 1, snapshot: s1 })
    assert.deepEqual(JSON.parse(readFileSync(handoffFile, 'utf8')), { schema: 2, revision: 1, snapshot: s1, sourceWorkspace: 'c:\\work\\projecta' })
    assert.equal(readFileSync(noteFile, 'utf8'), noteBefore)
    const handoffBefore = readFileSync(handoffFile, 'utf8')
    assert.equal((await post({ sessionId: 'session-A', text: '只改手记，不动交接单', todos: [] })).status, 200)
    assert.equal(readFileSync(handoffFile, 'utf8'), handoffBefore, 'a note save must not rewrite the handoff slot')
    assert.deepEqual((await getHandoff()).body, { ok: true, revision: 1, snapshot: s1 })
    const afterNote = await tools[0].execute({ sessionId: 'session-A' }, {})
    assert.equal(afterNote.text, '只改手记，不动交接单')
    assert.equal(Object.prototype.hasOwnProperty.call(afterNote, 'snapshot'), false)
    ok('handoff uses an independent isolated file; note saves and read_shiftnote never touch or expose it')
  }

  {
    const s1 = snap('第一份被幂等重试')
    assert.equal((await getHandoff()).body.revision, 1)
    assert.equal((await handoffPost({ action: 'publish', expectedRevision: 0, snapshot: s1 })).status, 409)
    const current = (await getHandoff()).body.snapshot
    const retry = await handoffPost({ action: 'publish', expectedRevision: 0, snapshot: current })
    assert.equal(retry.status, 200)
    assert.equal(retry.body.revision, 1)
    assert.deepEqual(retry.body.snapshot, current)
    const conflictingCopy = { ...current, text: '同一 id，不同正文' }
    const sameId = await handoffPost({ action: 'publish', expectedRevision: 0, snapshot: conflictingCopy })
    assert.equal(sameId.status, 409)
    assert.equal(sameId.body.revision, 1)
    assert.deepEqual(sameId.body.snapshot, current)
    const next = snap('第二份交接单')
    const replaced = await handoffPost({ action: 'publish', expectedRevision: 1, snapshot: next })
    assert.equal(replaced.status, 200)
    assert.equal(replaced.body.revision, 2)
    const stalePublish = await handoffPost({ action: 'publish', expectedRevision: 0, snapshot: current })
    assert.equal(stalePublish.status, 409)
    assert.equal(stalePublish.body.revision, 2)
    assert.deepEqual(stalePublish.body.snapshot, next)
    const oldClear = await handoffPost({ action: 'clear', expectedRevision: 1, snapshotId: current.id })
    assert.equal(oldClear.status, 409)
    assert.deepEqual((await getHandoff()).body, { ok: true, revision: 2, snapshot: next })
    ok('revision/id checks make lost-ack publish retry idempotent and reject stale or same-id writes')
  }

  {
    const second = (await getHandoff()).body.snapshot
    const wrongRevision = await handoffPost({ action: 'clear', expectedRevision: 1, snapshotId: second.id })
    assert.equal(wrongRevision.status, 409)
    const wrongId = await handoffPost({ action: 'clear', expectedRevision: 2, snapshotId: 'snapshot-99999999' })
    assert.equal(wrongId.status, 409)
    const cleared = await handoffPost({ action: 'clear', expectedRevision: 2, snapshotId: second.id })
    assert.equal(cleared.status, 200)
    assert.deepEqual(cleared.body, { ok: true, revision: 3, snapshot: null })
    assert.deepEqual(JSON.parse(readFileSync(handoffFile, 'utf8')), { schema: 2, revision: 3, snapshot: null, sourceWorkspace: null })
    const retry = await handoffPost({ action: 'clear', expectedRevision: 2, snapshotId: second.id })
    assert.equal(retry.status, 200)
    assert.equal(retry.body.revision, 3)
    const oldPublish = await handoffPost({ action: 'publish', expectedRevision: 2, snapshot: second })
    assert.equal(oldPublish.status, 409)
    assert.deepEqual((await getHandoff()).body, { ok: true, revision: 3, snapshot: null })
    const third = snap('清除后的新快照')
    assert.equal((await handoffPost({ action: 'publish', expectedRevision: 3, snapshot: third })).body.revision, 4)
    const ancientClear = await handoffPost({ action: 'clear', expectedRevision: 2, snapshotId: second.id })
    assert.equal(ancientClear.status, 409, 'an old clear retry must not remove a newer snapshot')
    assert.deepEqual((await getHandoff()).body, { ok: true, revision: 4, snapshot: third })
    assert.equal((await handoffPost({ action: 'clear', expectedRevision: 4, snapshotId: third.id })).body.revision, 5)
    const restoredSameId = await handoffPost({ action: 'publish', expectedRevision: 5, snapshot: third })
    assert.equal(restoredSameId.body.revision, 6)
    const retryAfterRestore = await handoffPost({ action: 'clear', expectedRevision: 4, snapshotId: third.id })
    assert.equal(retryAfterRestore.status, 409, 'an old clear must not delete the same id in a newer revision')
    assert.deepEqual((await getHandoff()).body, { ok: true, revision: 6, snapshot: third })
    ok('clearing writes an empty-slot tombstone, retries idempotently, and cannot resurrect or over-delete')
  }

  {
    const before = (await getHandoff()).body.revision
    const left = snap('并发窗口甲')
    const right = snap('并发窗口乙')
    const results = await Promise.all([
      handoffPost({ action: 'publish', expectedRevision: before, snapshot: left }),
      handoffPost({ action: 'publish', expectedRevision: before, snapshot: right }),
    ])
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
    const winner = results.find((r) => r.status === 200)
    const loser = results.find((r) => r.status === 409)
    assert.equal(winner.body.revision, before + 1)
    assert.equal(loser.body.revision, before + 1)
    assert.deepEqual(loser.body.snapshot, winner.body.snapshot)
    assert.deepEqual((await getHandoff()).body.snapshot, winner.body.snapshot)
    assert.deepEqual(readdirSync(join(fakeHome, '.dsh', 'dsh-shiftnote')).filter((name) => name.endsWith('.tmp')), [])
    ok('one of two concurrent writes wins at the same revision and the other is told the winner')
  }

  {
    const valid = snap('输入验证')
    const cases = [
      ['{broken', 400, 'invalid JSON'],
      [{ action: 'publish', snapshot: valid }, 400, 'invalid handoff request'],
      [{ action: 'unknown', expectedRevision: 0 }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, id: 'short' } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, text: '' } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, text: 'x'.repeat(20001) } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, extra: 'history' } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, savedAt: -1 } }, 400, 'invalid handoff request'],
      [{ action: 'clear', expectedRevision: 0, snapshotId: '../outside' }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, text: 'x'.repeat(260 * 1024) } }, 413, 'payload too large'],
    ]
    for (const [body, status, error] of cases) {
      const r = await handoffPost(body)
      assert.equal(r.status, status, JSON.stringify(body).slice(0, 100))
      assert.equal(r.body.ok, false)
      assert.equal(r.body.error, error)
    }
    const method = await req(handoffUrl, { method: 'DELETE' })
    assert.equal(method.status, 405)
    assert.equal(method.headers.get('allow'), 'GET, POST')
    ok('handoff rejects malformed actions, bad ids/metadata, unknown fields, wrong methods and oversized payloads')
  }

  {
    const healthy = readFileSync(handoffFile, 'utf8')
    writeFileSync(handoffFile, '{broken', 'utf8')
    const get = await getHandoff()
    assert.equal(get.status, 503)
    assert.deepEqual(get.body, { ok: false, error: 'handoff unavailable' })
    const publish = await handoffPost({ action: 'publish', expectedRevision: 0, snapshot: snap('不得覆盖损坏槽位') })
    assert.equal(publish.status, 503)
    assert.equal(readFileSync(handoffFile, 'utf8'), '{broken', 'corrupt slot stays untouched and is never treated as empty')
    writeFileSync(handoffFile, healthy, 'utf8')
    const restored = JSON.parse(healthy)
    assert.deepEqual((await getHandoff()).body, { ok: true, revision: restored.revision, snapshot: restored.snapshot })
    ok('a corrupt slot fails closed without falling back or overwriting the damaged file')
  }

  {
    for (const effect of effects) effect.dispose()
    assert.equal(routes[0].disposed, true)
    assert.equal(routes[1].disposed, true)
    assert.equal(tools[0].disposed, true)
    ok('route and tool effect disposers are callable')
  }
} finally {
  if (server) await new Promise((resolveClose) => server.close(resolveClose))
  if (originalUserProfile === undefined) delete process.env.USERPROFILE
  else process.env.USERPROFILE = originalUserProfile
  if (originalDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalDshHome
  // This directory was created by mkdtempSync above inside the project only.
  if (fakeHome.startsWith(root + '\\') && fakeHome.includes('.test-host-')) rmSync(fakeHome, { recursive: true, force: true })
}
console.log(`\nALL ${passed} HOST CHECKS PASSED`)
