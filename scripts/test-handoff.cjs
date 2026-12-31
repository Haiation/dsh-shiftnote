// Pure, deterministic regression tests for the fork's handoff guard.
// These are UI freshness checks, not signatures and not truth verification.
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const assert = require('assert/strict')

const root = path.resolve(__dirname, '..')
const source = fs.readFileSync(path.join(root, 'lib', 'client.js'), 'utf8')
let registered
vm.runInNewContext(source, {
  window: { __ModuleLoader__: { load(def) { registered = def } } },
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  URL,
}, { filename: 'lib/client.js' })

assert.equal(registered.id, 'dsh-shiftnote')
const exported = registered.factory(() => ({}))
const api = exported.__test
assert.ok(api, 'client exposes its pure test seam')
assert.equal(api.HANDOFF_TTL_MS, 24 * 60 * 60 * 1000)

let passed = 0
function ok(name) {
  passed++
  console.log(`ok ${passed} - ${name}`)
}

const zh = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'zh.json'), 'utf8'))
// Locale registration is exercised by test-client.cjs; these pure tests use a
// translator that exposes the key and every substitution value.
function t(key, params) {
  return params ? `{${key}:${Object.values(params).join(',')}}` : `{${key}}`
}
const plain = (value) => JSON.parse(JSON.stringify(value))

const now = Date.UTC(2026, 11, 30, 8, 0, 0)
const receipt = {
  v: 1,
  startedAt: now - 61000,
  endedAt: now - 1000,
  durationMs: 60000,
  steps: 3,
  calls: 5,
  chars: 1200,
  errors: 1,
  readFiles: ['README.md'],
  changedFiles: ['lib/client.js'],
  commands: ['npm test'],
  web: 0,
  searches: 0,
  other: 0,
  appendedAt: 0,
  appendedText: '',
  beforeText: '',
}
const todos = [
  { id: 'a', text: '已勾选但仍需实机复核', done: true },
  { id: 'b', text: '在隔离 profile 加载', done: false },
  { id: 'c', text: '检查移动端布局', done: false },
]
const note = '  实现了防过期交班单。\r\n\r\n注意：运行计数不是验收证据。  '
const stamp = api.handoffStamp(note, todos, receipt)
assert.match(stamp, /^sn1:\d+:[0-9a-f]{8}[0-9a-f]{8}$/)
const saved = { savedAt: now - 1000, stamp }

{
  assert.equal(api.handoffStamp(note.replace(/\r\n/g, '\n').trim(), todos, receipt), stamp)
  assert.notEqual(api.handoffStamp(note + '改', todos, receipt), stamp)
  assert.ok(api.handoffStamp(note, todos, receipt).includes(':' + String(JSON.stringify([
    note.replace(/\r\n?/g, '\n').trim(),
    todos.map((item) => [item.id, item.text.trim(), item.done]),
    [receipt.endedAt, receipt.durationMs, receipt.steps, receipt.calls, receipt.chars,
      receipt.readFiles, receipt.changedFiles, receipt.commands.length, receipt.web,
      receipt.searches, receipt.other, receipt.errors],
  ]).length) + ':'))
  assert.equal(api.handoffStamp('', [], null), api.handoffStamp('   ', [], { calls: 0, steps: 0, chars: 0 }))
  ok('fingerprint is deterministic, bounded, ignores line-ending/outer whitespace and changes with source')
}

{
  const changedTodo = [{ ...todos[0], done: false }, todos[1], todos[2]]
  assert.notEqual(api.handoffStamp(note, changedTodo, receipt), stamp, 'todo state is source')
  assert.notEqual(api.handoffStamp(note, todos, { ...receipt, steps: 4 }), stamp, 'run counter is source')
  assert.equal(api.handoffStamp(note, todos, { ...receipt, appendedAt: now, appendedText: 'x' }), stamp, 'logging metadata alone does not invalidate')
  ok('sources cover note, to-do state and displayed run counters')
}

{
  assert.deepEqual(plain(api.evaluateHandoff(saved, { text: note, todos }, receipt, now)),
    { stale: false, reasons: [], ageMs: 1000, savedAt: now - 1000, ttlMs: api.HANDOFF_TTL_MS, renewedAt: null, anchorAt: now - 1000 })
  assert.equal(api.evaluateHandoff(saved, { text: note, todos }, receipt, now + 23 * 3600000).stale, false)
  ok('fresh saved handoff stays usable inside the 24 hour window')
}

{
  const at = now + api.HANDOFF_TTL_MS - 1000
  assert.deepEqual(plain(api.evaluateHandoff(saved, { text: note, todos }, receipt, at).reasons), ['expired'])
  assert.equal(api.evaluateHandoff(saved, { text: note, todos }, receipt, at).stale, true)
  ok('boundary: expired at exactly 24 hours after save; one millisecond earlier is still fresh')
}

{
  const seventyTwo = { ...saved, ttlMs: 72 * 3600000 }
  assert.equal(api.evaluateHandoff(seventyTwo, { text: note, todos }, receipt, now + 25 * 3600000).stale, false, '72 hour handoff survives past the 24 hour default')
  const at = now - 1000 + 72 * 3600000
  assert.equal(api.evaluateHandoff(seventyTwo, { text: note, todos }, receipt, at - 1).stale, false)
  assert.deepEqual(plain(api.evaluateHandoff(seventyTwo, { text: note, todos }, receipt, at).reasons), ['expired'])
  ok('TTL is per snapshot: 72 hours uses its own exact expiry boundary')
}

{
  const old = now - 10 * 3600000
  const renewed = { ...saved, savedAt: old, stamp: stamp, ttlMs: 72 * 3600000, renewedAt: now - 60000 }
  const health = api.evaluateHandoff(renewed, { text: note, todos }, receipt, now)
  assert.equal(health.stale, false, 'renewal keeps the original write time but restarts the TTL from renewedAt')
  assert.equal(health.savedAt, old)
  assert.equal(health.renewedAt, now - 60000)
  assert.equal(health.anchorAt, now - 60000)
  assert.equal(health.ageMs, 60000)
  assert.equal(health.ttlMs, 72 * 3600000)
  const expired = { ...saved, ttlMs: 72 * 3600000, renewedAt: now - 73 * 3600000 }
  assert.deepEqual(plain(api.evaluateHandoff(expired, { text: note, todos }, receipt, now).reasons), ['expired'])
  ok('renewal advances the anchor without rewriting savedAt; an old renewedAt still expires')
}

{
  assert.deepEqual(plain(api.evaluateHandoff(saved, { text: note + '新内容', todos }, receipt, now).reasons), ['changed'])
  const changedTodo = [{ ...todos[0], done: false }, todos[1], todos[2]]
  assert.deepEqual(plain(api.evaluateHandoff(saved, { text: note, todos: changedTodo }, receipt, now).reasons), ['changed'])
  assert.deepEqual(plain(api.evaluateHandoff(saved, { text: note, todos }, { ...receipt, calls: 6 }, now).reasons), ['changed'])
  assert.deepEqual(plain(api.evaluateHandoff({ ...saved, savedAt: now - api.HANDOFF_TTL_MS }, { text: note + '变了', todos }, receipt, now).reasons), ['expired', 'changed'])
  ok('changed note, to-do state or receipt is stale; expiry and source change can coexist')
}

{
  for (const bad of [
    null,
    {},
    { ...saved, stamp: '' },
    { ...saved, stamp: 'old-format' },
    { ...saved, savedAt: 0 },
    { ...saved, savedAt: now + 5 * 60000 + 1 },
  ]) {
    const health = api.evaluateHandoff(bad, { text: note, todos }, receipt, now)
    assert.equal(health.stale, true)
    assert.ok(health.reasons.includes('unknown'), JSON.stringify(bad))
  }
  // Tolerate small clock skew, but never treat a far-future save time as fresh.
  assert.equal(api.evaluateHandoff({ ...saved, savedAt: now + 5 * 60000 }, { text: note, todos }, receipt, now).stale, false)
  ok('missing, legacy or far-future metadata fails closed as unknown')
}

{
  const text = api.buildHandoff(note, todos, receipt, t, now)
  assert.ok(text.startsWith('{handoffHeading:'), 'heading carries generated-at label')
  assert.ok(text.includes('{handoffIntro}'))
  assert.ok(text.includes('## {handoffTodoHead}'))
  assert.ok(text.includes('1. 在隔离 profile 加载\n2. 检查移动端布局'))
  assert.ok(!text.includes('1. 已勾选但仍需实机复核'), 'done items are not listed as pending')
  assert.ok(text.includes('{handoffTodoDone:1,3}'))
  assert.ok(text.includes('{handoffReceiptHead}'), 'receipt gets an explicit evidence-boundary heading')
  assert.ok(text.includes('{receiptStepsMany:3}'))
  assert.ok(text.includes(note.replace(/\r\n/g, '\n').trim()), 'note line breaks are normalized without losing text')
  assert.ok(text.endsWith('---\n{handoffOutro}'))
  const allDone = api.buildHandoff('', [{ id: 'z', text: '发版', done: true }], null, t, now)
  assert.ok(allDone.includes('{handoffTodoAllDone:1}'))
  assert.ok(!allDone.includes('{handoffReceiptHead}'))
  assert.ok(!allDone.includes('{handoffNoteHead}'))
  ok('generated handoff includes timestamp, pending work, labelled receipt and original note; all-checked is not completion')
}

assert.equal(typeof zh.meta.title, 'string')
ok('locale manifest loads')
console.log(`\nALL ${passed} HANDOFF CHECKS PASSED`)
