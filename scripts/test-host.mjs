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
  const liveSession = (id, cwd, extra = {}) => ({
    id, header: cwd === undefined ? { id } : { id, cwd }, events: [], surface: { nodes: [] }, ...extra,
  })
  const liveSessions = new Map([
    ['session-A', liveSession('session-A', 'C:\\Work\\ProjectA')],
    ['session-B', liveSession('session-B', 'C:\\Work\\ProjectB')],
    ['session-C', liveSession('session-C', undefined)],
    ['session-D', liveSession('session-D', 'C:\\Work\\ProjectA')],
    ['session-E', liveSession('session-E', 'C:\\Work\\ProjectA')],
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
  const getHandoffFor = (sessionId) => req(handoffUrl + '?sessionId=' + encodeURIComponent(sessionId))
  let idSequence = 0
  const snap = (text, savedAt = Date.now()) => ({
    id: 'snapshot-' + String(++idSequence).padStart(8, '0'),
    text,
    fromSessionId: 'session-A',
    savedAt,
    generatedAt: savedAt,
    stamp: 'sn1:12:' + String(idSequence).padStart(16, '0'),
    ttlMs: 24 * 3600000,
    renewedAt: null,
  })
  const slot = (body) => ({ ok: body.ok, revision: body.revision, snapshot: body.snapshot })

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
    assert.deepEqual(slot(fresh.body), { ok: true, revision: 0, snapshot: null })
    assert.deepEqual(fresh.body.status, { state: 'empty', autoResume: false, reason: 'empty', ttlMs: 0, savedAt: 0, renewedAt: null, expiresAt: 0, remainingMs: 0 })
    assert.equal(existsSync(handoffFile), false, 'reading an empty slot creates no file')
    const noteFile = join(fakeHome, '.dsh', 'dsh-shiftnote', 'sessions', 'session-A.json')
    const noteBefore = readFileSync(noteFile, 'utf8')
    const s1 = snap('第一份带时点的交接单')
    const published = await handoffPost({ action: 'publish', expectedRevision: 0, snapshot: s1 })
    assert.equal(published.status, 200)
    const s1Saved = published.body.snapshot
    assert.equal(s1Saved.savedAt, s1.savedAt, 'publish keeps the original writing time')
    assert.ok(s1Saved.renewedAt >= s1.savedAt, 'host anchors the delivery window to its own clock')
    assert.deepEqual(slot(published.body), { ok: true, revision: 1, snapshot: s1Saved })
    assert.equal(published.body.status.state, 'active')
    assert.equal(published.body.status.autoResume, true)
    assert.equal(published.body.status.ttlMs, 24 * 3600000)
    assert.deepEqual(JSON.parse(readFileSync(handoffFile, 'utf8')), { schema: 3, revision: 1, snapshot: s1Saved, sourceWorkspace: 'c:\\work\\projecta' })
    assert.equal(readFileSync(noteFile, 'utf8'), noteBefore)
    const handoffBefore = readFileSync(handoffFile, 'utf8')
    assert.equal((await post({ sessionId: 'session-A', text: '只改手记，不动交接单', todos: [] })).status, 200)
    assert.equal(readFileSync(handoffFile, 'utf8'), handoffBefore, 'a note save must not rewrite the handoff slot')
    assert.deepEqual(slot((await getHandoff()).body), { ok: true, revision: 1, snapshot: s1Saved })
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
    const nextSaved = replaced.body.snapshot
    const stalePublish = await handoffPost({ action: 'publish', expectedRevision: 0, snapshot: current })
    assert.equal(stalePublish.status, 409)
    assert.equal(stalePublish.body.revision, 2)
    assert.deepEqual(stalePublish.body.snapshot, nextSaved)
    const oldClear = await handoffPost({ action: 'clear', expectedRevision: 1, snapshotId: current.id })
    assert.equal(oldClear.status, 409)
    assert.deepEqual(slot((await getHandoff()).body), { ok: true, revision: 2, snapshot: nextSaved })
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
    assert.deepEqual(slot(cleared.body), { ok: true, revision: 3, snapshot: null })
    assert.deepEqual(JSON.parse(readFileSync(handoffFile, 'utf8')), { schema: 3, revision: 3, snapshot: null, sourceWorkspace: null })
    const retry = await handoffPost({ action: 'clear', expectedRevision: 2, snapshotId: second.id })
    assert.equal(retry.status, 200)
    assert.equal(retry.body.revision, 3)
    const oldPublish = await handoffPost({ action: 'publish', expectedRevision: 2, snapshot: second })
    assert.equal(oldPublish.status, 409)
    assert.deepEqual(slot((await getHandoff()).body), { ok: true, revision: 3, snapshot: null })
    const third = snap('清除后的新快照')
    const thirdPublished = await handoffPost({ action: 'publish', expectedRevision: 3, snapshot: third })
    assert.equal(thirdPublished.body.revision, 4)
    const thirdSaved = thirdPublished.body.snapshot
    const ancientClear = await handoffPost({ action: 'clear', expectedRevision: 2, snapshotId: second.id })
    assert.equal(ancientClear.status, 409, 'an old clear retry must not remove a newer snapshot')
    assert.deepEqual(slot((await getHandoff()).body), { ok: true, revision: 4, snapshot: thirdSaved })
    assert.equal((await handoffPost({ action: 'clear', expectedRevision: 4, snapshotId: third.id })).body.revision, 5)
    const restoredSameId = await handoffPost({ action: 'publish', expectedRevision: 5, snapshot: third })
    assert.equal(restoredSameId.body.revision, 6)
    const retryAfterRestore = await handoffPost({ action: 'clear', expectedRevision: 4, snapshotId: third.id })
    assert.equal(retryAfterRestore.status, 409, 'an old clear must not delete the same id in a newer revision')
    assert.deepEqual(slot((await getHandoff()).body), { ok: true, revision: 6, snapshot: restoredSameId.body.snapshot })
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
    const before = await getHandoff()
    const chosen = { ...snap('续期与有效期：源工作区可见'), ttlMs: 72 * 3600000 }
    const published = await handoffPost({ action: 'publish', expectedRevision: before.body.revision, snapshot: chosen })
    assert.equal(published.status, 200)
    let revision = published.body.revision
    const saved = published.body.snapshot
    assert.equal(saved.ttlMs, 72 * 3600000, 'a chosen lifetime is persisted on the snapshot')
    assert.equal(saved.savedAt, chosen.savedAt)
    assert.ok(saved.renewedAt >= chosen.savedAt && saved.renewedAt <= Date.now(), 'publish anchors delivery to host time')
    assert.equal(published.body.status.ttlMs, 72 * 3600000)
    assert.equal(published.body.status.autoResume, true)
    assert.equal(published.body.status.expiresAt, saved.renewedAt + 72 * 3600000)
    assert.ok(published.body.status.remainingMs > 71 * 3600000)

    const sameWorkspace = await getHandoffFor('session-D')
    assert.equal(sameWorkspace.body.status.state, 'active')
    assert.equal(sameWorkspace.body.status.autoResume, true)
    assert.equal(sameWorkspace.body.status.ttlMs, 72 * 3600000)
    assert.deepEqual(sameWorkspace.body.status.delivery, { state: 'eligible', autoResume: true, reason: 'eligible', workspace: 'same' })
    const authorWorkspace = await getHandoffFor('session-A')
    assert.equal(authorWorkspace.body.status.state, 'active')
    assert.equal(authorWorkspace.body.status.autoResume, false, 'the source session must not promise to inject its own handoff')
    assert.deepEqual(authorWorkspace.body.status.delivery, { state: 'source-session', autoResume: false, reason: 'source-session', workspace: 'same' })
    const otherWorkspace = await getHandoffFor('session-B')
    assert.equal(otherWorkspace.body.status.state, 'workspace-mismatch')
    assert.equal(otherWorkspace.body.status.autoResume, false, 'a different workspace sees why it will not auto-resume')
    assert.equal(otherWorkspace.body.status.ttlMs, 72 * 3600000, 'workspace gating does not erase the stored lifetime')
    assert.deepEqual(otherWorkspace.body.status.delivery, { state: 'workspace-mismatch', autoResume: false, reason: 'workspace-mismatch', workspace: 'different' })
    const unknownWorkspace = await getHandoffFor('session-C')
    assert.equal(unknownWorkspace.body.status.state, 'workspace-unknown')
    assert.equal(unknownWorkspace.body.status.autoResume, false)
    assert.equal(unknownWorkspace.body.status.delivery.state, 'workspace-unknown')
    assert.equal(unknownWorkspace.body.status.delivery.workspace, 'unknown')

    // Status reads the same visibility/dedupe rules as delivery. It never
    // injects or mutates a session merely to render the card.
    const probe = liveSessions.get('session-E')
    const own = (seq) => ({ type: 'user/message', seq, data: { id: 'injected-' + seq, role: 'user', source: { kind: 'plugin:shiftnote', form: 'recall' } } })
    const human = (seq, id = 'human-' + seq) => ({ type: 'user/message', seq, data: { id, role: 'user', source: { kind: 'user' } } })
    const checkpoint = (seq) => ({ type: 'user/message', seq, data: { id: 'checkpoint-' + seq, role: 'user', source: { kind: 'compact-checkpoint' } } })
    const deliveryOf = async (session) => (await getHandoffFor(session.id)).body.status
    probe.events = [human(1)]; probe.surface.nodes = [1]
    assert.equal((await deliveryOf(probe)).delivery.state, 'not-fresh')
    assert.equal((await deliveryOf(probe)).autoResume, false)
    probe.events = [human(1), own(2)]; probe.surface.nodes = [1, 2]
    assert.equal((await deliveryOf(probe)).delivery.state, 'delivered')
    probe.surface.nodes = [1]
    assert.equal((await deliveryOf(probe)).delivery.state, 'hidden')
    probe.events = [human(1), own(2), checkpoint(3)]; probe.surface.nodes = [1, 3]
    const recovering = await deliveryOf(probe)
    assert.deepEqual(recovering.delivery, { state: 'will-recover', autoResume: true, reason: 'will-recover', workspace: 'same' })
    assert.equal(recovering.state, 'active')
    probe.events = []; probe.surface.nodes = []
    probe.header.isSeeded = true
    assert.equal((await deliveryOf(probe)).delivery.state, 'ineligible-session')
    assert.equal((await deliveryOf(probe)).delivery.workspace, 'same', 'an ineligible session can still truthfully report a matching workspace')
    probe.header.isSeeded = false
    probe.header.origin = 'fork'
    assert.equal((await deliveryOf(probe)).delivery.state, 'ineligible-session')
    delete probe.header.origin
    delete probe.events
    assert.equal((await deliveryOf(probe)).delivery.state, 'state-unavailable')
    assert.equal((await deliveryOf(probe)).autoResume, false)
    probe.events = []
    liveSessions.set('session-F', { id: 'session-F', header: { id: 'session-F', cwd: 'C:\\Work\\ProjectA' } })
    assert.equal((await deliveryOf(liveSessions.get('session-F'))).delivery.state, 'state-unavailable')
    assert.equal((await getHandoffFor('session-missing')).body.status.delivery.state, 'session-unavailable')
    assert.equal((await getHandoffFor('session-missing')).body.status.delivery.workspace, 'unknown')

    await new Promise((resolveDelay) => setTimeout(resolveDelay, 5))
    const renewed = await handoffPost({ action: 'renew', expectedRevision: revision, snapshotId: saved.id })
    assert.equal(renewed.status, 200)
    assert.equal(renewed.body.revision, revision + 1)
    revision = renewed.body.revision
    const after = renewed.body.snapshot
    assert.equal(after.id, saved.id)
    assert.equal(after.savedAt, saved.savedAt, 'renewal preserves the original writing time')
    assert.ok(after.renewedAt > saved.renewedAt, 'renewal advances the host clock anchor')
    assert.equal(after.ttlMs, 72 * 3600000, 'renewal keeps the chosen base lifetime')
    assert.equal(after.expiresAt, saved.expiresAt + 24 * 3600000, 'renewal adds exactly 24 hours to the previous expiry')
    for (const key of ['text', 'fromSessionId', 'generatedAt', 'stamp']) assert.equal(after[key], saved[key], 'renewal must not rewrite ' + key)
    assert.equal(renewed.body.status.ttlMs, 72 * 3600000)
    assert.equal(renewed.body.status.expiresAt, after.expiresAt)
    assert.equal(renewed.body.status.autoResume, true)
    assert.equal(renewed.body.status.savedAt, saved.savedAt)
    assert.equal(renewed.body.status.renewedAt, after.renewedAt)
    assert.ok(renewed.body.status.remainingMs > published.body.status.remainingMs + 24 * 3600000 - 5000, 'renewal extends the remaining window instead of shortening it')
    assert.deepEqual((await getHandoffFor('session-A')).body.snapshot, after)

    const beforeConflict = readFileSync(handoffFile, 'utf8')
    const oldRevision = await handoffPost({ action: 'renew', expectedRevision: revision - 1, snapshotId: after.id })
    assert.equal(oldRevision.status, 409)
    assert.equal(oldRevision.body.error, 'revision conflict')
    assert.equal(oldRevision.body.revision, revision)
    assert.deepEqual(oldRevision.body.snapshot, after)
    const wrongId = await handoffPost({ action: 'renew', expectedRevision: revision, snapshotId: 'snapshot-99999999' })
    assert.equal(wrongId.status, 409)
    assert.equal(readFileSync(handoffFile, 'utf8'), beforeConflict, 'rejected renewals never rewrite the slot')

    // Expired snapshots remain readable and explain the block, but cannot be
    // revived by a renew call. The host's lifetime rule is authoritative.
    const expiredAt = Date.now() - 73 * 3600000
    const expired = { ...after, savedAt: expiredAt - 1000, generatedAt: expiredAt - 1000, renewedAt: expiredAt, expiresAt: expiredAt + 72 * 3600000 }
    writeFileSync(handoffFile, JSON.stringify({ schema: 3, revision: revision + 1, snapshot: expired, sourceWorkspace: 'c:\\work\\projecta' }), 'utf8')
    const expiredStatus = await getHandoffFor('session-A')
    assert.equal(expiredStatus.body.status.state, 'expired')
    assert.equal(expiredStatus.body.status.autoResume, false)
    assert.ok(expiredStatus.body.status.remainingMs < 0)
    assert.equal(expiredStatus.body.status.delivery.workspace, 'same', 'expiry does not erase the same-workspace relation')
    const expiredRenew = await handoffPost({ action: 'renew', expectedRevision: revision + 1, snapshotId: expired.id })
    assert.equal(expiredRenew.status, 409)
    assert.equal(expiredRenew.body.error, 'handoff not renewable')
    assert.equal(expiredRenew.body.revision, revision + 1)
    assert.deepEqual(JSON.parse(readFileSync(handoffFile, 'utf8')).snapshot, expired)

    // A schema-1 snapshot is inspectable but never auto-resumes or renews.
    const old = { ...saved }
    delete old.ttlMs
    delete old.renewedAt
    delete old.expiresAt
    writeFileSync(handoffFile, JSON.stringify({ schema: 1, revision: 7, snapshot: old }), 'utf8')
    const legacy = await getHandoffFor('session-A')
    assert.equal(legacy.body.status.state, 'legacy')
    assert.equal(legacy.body.status.autoResume, false)
    assert.equal(legacy.body.status.delivery.workspace, 'unknown', 'a legacy snapshot has no verifiable source workspace')
    assert.equal(legacy.body.snapshot.ttlMs, 24 * 3600000, 'legacy snapshot is read with the default lifetime')
    assert.equal(legacy.body.snapshot.renewedAt, null)
    const legacyRenew = await handoffPost({ action: 'renew', expectedRevision: 7, snapshotId: old.id })
    assert.equal(legacyRenew.status, 409)
    assert.equal(legacyRenew.body.error, 'handoff not renewable')

    // Explicit republish is the migration boundary. Old six-field snapshots
    // remain accepted, are anchored by the host, and are stored as schema 3.
    const migrated = await handoffPost({ action: 'publish', expectedRevision: 7, snapshot: old })
    assert.equal(migrated.status, 200)
    assert.equal(migrated.body.revision, 8)
    assert.equal(migrated.body.snapshot.savedAt, old.savedAt)
    assert.ok(migrated.body.snapshot.renewedAt > old.savedAt)
    assert.equal(migrated.body.snapshot.ttlMs, 24 * 3600000)
    assert.equal(migrated.body.status.state, 'active')
    assert.equal(migrated.body.status.autoResume, true)
    assert.equal(JSON.parse(readFileSync(handoffFile, 'utf8')).schema, 3)
    ok('host status explains workspace/expiry/legacy blocks; publish anchors lifetimes; renew preserves savedAt and rejects stale or expired snapshots')
  }

  {
    const DAY = 24 * 3600000
    const now = Date.now()
    const nearEnd = {
      ...snap('七天有效期临近结束'),
      ttlMs: 7 * DAY,
      savedAt: now - 8 * DAY,
      generatedAt: now - 8 * DAY,
      renewedAt: now - 6 * DAY,
    }
    writeFileSync(handoffFile, JSON.stringify({
      schema: 3, revision: 20, snapshot: nearEnd, sourceWorkspace: 'c:\\work\\projecta',
    }), 'utf8')
    const before = await getHandoffFor('session-A')
    assert.equal(before.status, 200)
    assert.equal(before.body.status.state, 'active')
    assert.equal(before.body.status.ttlMs, 7 * DAY)
    assert.equal(before.body.snapshot.expiresAt, nearEnd.renewedAt + 7 * DAY, 'eight-field snapshots derive expiry from the stored anchor')
    assert.ok(before.body.status.remainingMs > DAY - 5000 && before.body.status.remainingMs <= DAY)

    const extended = await handoffPost({ action: 'renew', expectedRevision: 20, snapshotId: nearEnd.id })
    assert.equal(extended.status, 200)
    const after = extended.body.snapshot
    assert.equal(after.savedAt, nearEnd.savedAt, 'adding a day never rewrites the original writing time')
    assert.equal(after.ttlMs, 7 * DAY, 'adding a day does not replace the chosen base lifetime')
    assert.equal(after.expiresAt, nearEnd.renewedAt + 8 * DAY, 'renewal adds exactly 24 hours to a seven-day window')
    assert.ok(after.expiresAt > before.body.status.expiresAt + DAY - 5000, 'renewal never shortens a longer remaining window')
    assert.ok(extended.body.status.remainingMs > DAY + DAY - 5000, 'the renewed card still shows about two days remaining')
    assert.equal(extended.body.status.state, 'active')
    assert.equal(extended.body.status.autoResume, true)
    const reread = await getHandoffFor('session-A')
    assert.deepEqual(reread.body.snapshot, after, 'a late renewal with less than its base TTL left still reads back unchanged')
    assert.equal(reread.body.status.state, 'active')
    assert.ok(reread.body.status.remainingMs > DAY + DAY - 5000)

    // The browser may send the computed ninth field. The host validates it but
    // anchors a fresh publish to its own clock, as with eight-field snapshots.
    const clientSnapshot = { ...snap('客户端携带计算到期'), ttlMs: 72 * 3600000 }
    clientSnapshot.expiresAt = clientSnapshot.savedAt + clientSnapshot.ttlMs
    const published = await handoffPost({ action: 'publish', expectedRevision: 21, snapshot: clientSnapshot })
    assert.equal(published.status, 200)
    assert.ok(published.body.snapshot.renewedAt >= clientSnapshot.savedAt)
    assert.equal(published.body.snapshot.expiresAt, published.body.snapshot.renewedAt + 72 * 3600000)
    assert.equal(published.body.snapshot.savedAt, clientSnapshot.savedAt)
    assert.equal(published.body.status.expiresAt, published.body.snapshot.expiresAt)
    ok('renewal adds 24 hours to the previous expiry, never shortens a longer window, and accepts client-computed expiry')
  }

  {
    const valid = snap('输入验证')
    const day = 24 * 3600000
    const cases = [
      ['{broken', 400, 'invalid JSON'],
      [{ action: 'publish', snapshot: valid }, 400, 'invalid handoff request'],
      [{ action: 'unknown', expectedRevision: 0 }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, id: 'short' } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, text: '' } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, text: 'x'.repeat(20001) } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, extra: 'history' } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, savedAt: -1 } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, expiresAt: valid.savedAt } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, expiresAt: valid.savedAt + 367 * day } }, 400, 'invalid handoff request'],
      [{ action: 'publish', expectedRevision: 0, snapshot: { ...valid, expiresAt: String(valid.savedAt + day) } }, 400, 'invalid handoff request'],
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
    assert.deepEqual(slot((await getHandoff()).body), { ok: true, revision: restored.revision, snapshot: restored.snapshot })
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
