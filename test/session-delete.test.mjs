import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const plugin = await import('../lib/index.js')
const base = await mkdtemp(path.join(os.tmpdir(), 'dsh-session-delete-test-'))
const root = path.join(base, 'sessions')
const liveDir = path.join(root, 'project-a', 'id-live')
const coldDir = path.join(root, 'project-a', 'id-cold')
const siblingDir = path.join(root, 'project-a', 'id-sibling')
const outside = path.join(base, 'outside')
for (const dir of [liveDir, coldDir, siblingDir, outside]) { await mkdir(dir, { recursive: true }); await writeFile(path.join(dir, 'session.jsonl'), '{"test":true}\n') }
const stats = new Map([
  ['id-live', { header: { title: '活动会话' }, location: { kind: 'jsonl', path: path.join(liveDir, 'session.jsonl') } }],
  ['id-cold', { header: { title: '旧会话' }, location: { kind: 'jsonl', path: path.join(coldDir, 'session.jsonl') } }],
  ['id-sibling', { header: { title: '保留会话' }, location: { kind: 'jsonl', path: path.join(siblingDir, 'session.jsonl') } }],
])
const unpinned = []; const unarchived = []
const registry = { unpinSession: async id => unpinned.push(id), unarchiveSession: async id => unarchived.push(id) }
const agents = new Map(); const sessions = new Map()
let disposed = 0
const emitted = []
const loop = { async initializeAgent(id) { const agent = { id, status: 'idle' }; agents.set(id, agent); return { agent, async dispose() { disposed++; agents.delete(id); sessions.delete(id) } } } }
let registered
let service
const ctx = {
  logger: { warn: (...args) => console.warn(...args) },
  get(name) { return { agentLoop: loop, sessionPersistence: { root, stat: async id => stats.get(id) }, workspaceRegistry: registry, agents, sessions }[name] },
  emit(name, id) { emitted.push([name, id]) },
  effect(fn) { return fn() },
  provide(name, value) { assert.equal(name, 'sessionDelete'); service = value; return value },
  typert: { register(desc) { registered = desc } },
}
plugin.apply(ctx)
assert.equal(registered.invocations[0].id, 'dsh-session-delete#sessionDelete/removeSession')
const { agent } = await loop.initializeAgent('id-live')
sessions.set('id-live', { id: 'id-live' })
assert.equal(agents.get('id-live'), agent)
const runningDir = path.join(root, 'project-a', 'id-running')
await mkdir(runningDir, { recursive: true })
stats.set('id-running', { header: { title: '运行中的会话' }, location: { kind: 'jsonl', path: path.join(runningDir, 'session.jsonl') } })
await loop.initializeAgent('id-running')
agents.get('id-running').status = 'running'
sessions.set('id-running', { id: 'id-running' })
const runningResult = await service.removeSession({ sessionId: 'id-running' })
console.log('running', runningResult)
assert.equal(runningResult.ok, false)
assert.equal(runningResult.code, 'SESSION_BUSY')
assert.equal(disposed, 0)
await access(runningDir)
assert.deepEqual(unpinned, [])
agents.delete('id-running'); sessions.delete('id-running')
const liveResult = await service.removeSession({ sessionId: 'id-live' })
console.log('live', liveResult)
assert.deepEqual({ ok: true, removed: true, sessionId: 'id-live', title: '活动会话', wasLive: true }, liveResult)
assert.equal(disposed, 1)
await assert.rejects(access(liveDir))
assert.deepEqual(unpinned, ['id-live']); assert.deepEqual(unarchived, ['id-live'])
stats.delete('id-live')
const coldResult = await service.removeSession({ sessionId: 'id-cold' })
console.log('cold', coldResult)
assert.equal(coldResult.ok, true); assert.equal(coldResult.wasLive, false)
await assert.rejects(access(coldDir)); await access(siblingDir)
assert.deepEqual(unpinned, ['id-live', 'id-cold'])
assert.deepEqual(emitted, [['api-session/removed', 'id-cold']])
const missing = await service.removeSession({ sessionId: 'id-none' })
console.log('missing', missing)
assert.equal(missing.ok, false); assert.equal(missing.code, 'NOT_FOUND')
const bad = await service.removeSession({ sessionId: '../outside' })
console.log('invalid id', bad)
assert.equal(bad.ok, false)
stats.set('id-escape', { header: { title: 'bad' }, location: { kind: 'jsonl', path: path.join(outside, 'session.jsonl') } })
const escape = await service.removeSession({ sessionId: 'id-escape' })
console.log('escape', escape)
assert.equal(escape.ok, false); assert.equal(escape.code, 'DELETE_FAILED')
await access(path.join(outside, 'session.jsonl'))
await rm(base, { recursive: true, force: true })
console.log('ALL HOST PLUGIN TESTS PASSED')
