#!/usr/bin/env node
// Public-release candidate self-check. No network, no dependencies, no writes.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const errors = []
const checks = []
const pass = (message) => checks.push(message)
const need = (condition, message) => { if (!condition) errors.push(message) }
const file = (rel) => join(ROOT, rel)
const exists = (rel) => existsSync(file(rel)) && statSync(file(rel)).isFile()
const read = (rel) => readFileSync(file(rel), 'utf8')

let pkg
try { pkg = JSON.parse(read('package.json')) } catch (error) { errors.push(`package.json: ${error.message}`) }
if (pkg) {
  need(pkg.name === 'dsh-shiftnote', 'package name must be dsh-shiftnote')
  need(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(pkg.version), 'version must be valid semver')
  need(pkg.private !== true, 'public candidate must not be marked private')
  need(pkg.license === 'MIT', 'license must stay MIT')
  need(typeof pkg.engines?.node === 'string' && pkg.engines.node.includes('22.19.0'), 'Node engine floor must be declared')
  need(pkg.engines?.dsh === '>=0.3.0-rc.4 <0.5.0-0', 'DSH compatibility range changed; re-verify hosts before changing it')
  need(pkg.upstream?.url === 'https://github.com/AAAlpha2128/dsh-sidebar-scratchpad', 'upstream attribution missing')
  need(/^[0-9a-f]{40}$/.test(pkg.upstream?.commit || ''), 'upstream commit attribution missing')
  need(pkg.repository?.url === 'https://github.com/Haiation/dsh-shiftnote.git', 'public fork repository metadata missing')
  need(pkg.homepage === 'https://github.com/Haiation/dsh-shiftnote#readme', 'public fork homepage missing')
  need(pkg.bugs?.url === 'https://github.com/Haiation/dsh-shiftnote/issues', 'public fork issue tracker missing')
  need(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'bundle patch export missing')
  need(pkg.dsh?.client?.platform === 'web', 'web client declaration missing')
  pass('package identity, publishability, compatibility range and upstream provenance')
}

for (const target of Object.values(pkg?.exports || {})) {
  if (typeof target === 'string' && !target.includes('*')) need(exists(target.replace(/^\.\//, '')), `missing export target: ${target}`)
}
need(exists('lib/client.js') && exists('locale/en.json') && exists('locale/zh.json'), 'client or locale target missing')
pass('export targets resolve to real files')

for (const entry of pkg?.files || []) {
  if (entry.includes('*')) {
    const dir = entry.split('/')[0]
    need(existsSync(file(dir)), `files wildcard has no directory: ${entry}`)
  } else need(exists(entry) || existsSync(file(entry)), `files entry missing: ${entry}`)
}
for (const required of ['LICENSE', 'NOTICE', 'README.md', 'CHANGELOG.md', 'cordis.patch.yml', 'docs/USAGE_AND_ROLLBACK.md']) need(exists(required), `required fork file missing: ${required}`)
const usage = read('docs/USAGE_AND_ROLLBACK.md')
for (const phrase of ['安装前的备份', '停用', '移除与恢复配置', '按需清除状态', '验证回滚', '临时文件清理']) need(usage.includes(phrase), `usage/rollback guide missing section: ${phrase}`)
need(read('README.md').includes('docs/USAGE_AND_ROLLBACK.md'), 'README must link the usage and rollback guide')
need(read('LICENSE').includes('Copyright (c) 2026 Amy'), 'upstream MIT copyright must be retained')
need(read('NOTICE').includes('a12c463310fa81035fd39d248a655ad2da22fe2f'), 'NOTICE must name the upstream commit')
need(read('README.md').includes(pkg?.upstream?.url || '\u0000'), 'README must link upstream')
for (const rel of ['README.md', 'NOTICE', 'CHANGELOG.md', 'cordis.patch.yml', 'docs/USAGE_AND_ROLLBACK.md', 'docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
  const text = read(rel)
  need(!/(?:BadHai|[A-Za-z]:[\\/](?:DSH|Users)[\\/])/i.test(text), `${rel}: machine-specific path or local account leaked into public text`)
  need(!/\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,})\b/.test(text), `${rel}: token-shaped secret in public text`)
}
pass('packaged files, upstream license, notice and README provenance')

let zh, en
try { zh = JSON.parse(read('locale/zh.json')); en = JSON.parse(read('locale/en.json')) } catch (error) { errors.push(`locale: ${error.message}`) }
if (zh && en) {
  need(JSON.stringify(Object.keys(zh).sort()) === JSON.stringify(Object.keys(en).sort()), 'locale shapes differ')
  need(zh.meta?.title === '交班笺' && en.meta?.title === 'Shiftnote', 'localized fork titles differ from manifest copy')
  for (const [lang, data] of [['zh', zh], ['en', en]]) {
    need(typeof data.meta?.description === 'string' && data.meta.description.length >= 24, `locale/${lang}: description too short`)
    need(exists(data.meta?.detail || ''), `locale/${lang}: detail target missing`)
  }
  pass('locale metadata, matching shapes and local detail links')
}

const patch = read('cordis.patch.yml')
need(/id:\s*dsh-shiftnote\b/.test(patch) && /name:\s*dsh-shiftnote\b/.test(patch), 'bundle patch does not insert dsh-shiftnote')
const host = read('index.js')
need(host.includes("name: 'read_shiftnote'") && host.includes('tools.register(readScratchpadOptions)'), 'host tool registration missing')
need(host.includes("process.env.DSH_HOME") && host.includes("'dsh-shiftnote'"), 'DSH_HOME-aware storage missing')
need(!host.includes('await import('), 'linked fork must not rely on a dynamic SDK import')
need(!host.includes("register({ kind: 'prefix'") && host.includes("kind: 'exact'"), 'host route must stay exact, not an open prefix')
need(host.includes("ctx.on('agent/pre-step'") && host.includes('prepend: true') && host.includes("INJECTION_SOURCE_KIND = 'plugin:shiftnote'") && host.includes("form: 'recall'"), 'automatic handoff continuation hook or provenance marker missing')
const client = read('lib/client.js')
need(client.includes("STORAGE_PREFIX = 'dsh-shiftnote.v1.'") && client.includes("HANDOFF_KEY = STORAGE_PREFIX + 'last-handoff'"), 'handoff persistence namespaces missing')
need(!client.includes('dsh-shiftnote-error-watch') && !/new WebSocket|new EventSource/.test(client), 'auto-paste watcher or background socket must stay removed')
need((client.match(/\bfetch\(/g) || []).length === 2 && client.includes('fetch(path, {') &&
  client.includes("'/dsh-shiftnote/state'") && client.includes('fetch(url, options)') &&
  client.includes("HANDOFF_ROUTE_PATH = '/dsh-shiftnote/handoff'"), 'client network calls must stay limited to same-origin state sync and the handoff slot')
need(!/https?:\/\//i.test(client.slice(client.indexOf('var CSS ='), client.indexOf('var CSS =') + 60000)), 'client CSS must not load remote resources')
pass('bundle, host tool/storage guards and client handoff namespaces')

for (const rel of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
  const text = read(rel)
  const images = [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)]
  need(images.length === 1, `${rel}: expected exactly one real screenshot`)
  const target = images[0]?.[1] || ''
  need(!/^(?:[a-z]+:)?\/\//i.test(target) && !target.startsWith('/') && !target.split('/').includes('..'), `${rel}: screenshot path must stay local`)
  const image = resolve(dirname(file(rel)), target)
  need(image.startsWith(ROOT) && existsSync(image), `${rel}: screenshot missing`)
  if (existsSync(image)) need(['.png', '.jpg', '.jpeg', '.webp'].includes(extname(image).toLowerCase()) && statSync(image).size > 10000, `${rel}: screenshot must be a non-trivial raster`)
  need(text.replace(/!\[[^\]]*\]\([^)]+\)/g, '').trim() === '', `${rel}: detail files are illustration-only`)
  pass(`${rel} -> ${relative(ROOT, image).replace(/\\/g, '/')}`)
}

for (const rel of ['icon.svg', 'docs/runtime-inserted-draft.png', 'docs/runtime-template-panel.png', 'docs/runtime-work-backups.png']) need(exists(rel), `missing visual asset: ${rel}`)
const icon = read('icon.svg')
need(icon.includes('viewBox="0 0 36 36"') && icon.includes('<title>交班笺 · Shiftnote</title>') && !/<script|<foreignObject|<text/i.test(icon), 'fork icon is unsafe or mislabelled')
pass('fork icon and actual runtime screenshot exist')

if (errors.length) {
  for (const error of errors) console.error(`FAIL: ${error}`)
  process.exit(1)
}
for (const item of checks) console.log(`ok - ${item}`)
console.log(`PASS package self-check (${checks.length} groups)`)
