import { rm } from 'node:fs/promises'
import path from 'node:path'

export const name = 'dsh-session-delete'
export const inject = ['typert']

const PACKAGE = 'dsh-session-delete'
const NAMESPACE = 'sessionDelete'
const ENDPOINT = `${NAMESPACE}/removeSession`
const REGISTRY = Symbol.for('dsh.session-delete.live-disposers')
const ORIGINAL_INIT = Symbol.for('dsh.session-delete.original-init')

const requestSchema = () => ({
  parse(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid session delete request')
    if (Object.keys(value).some(key => key !== 'sessionId')) throw new TypeError('Unknown session delete request field')
    if (typeof value.sessionId !== 'string' || value.sessionId.length === 0) throw new TypeError('Invalid sessionId')
    return { sessionId: value.sessionId }
  },
})
const resultSchema = () => ({
  parse(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value) || typeof value.ok !== 'boolean' || typeof value.sessionId !== 'string') {
      throw new TypeError('Invalid session delete result')
    }
    return value
  },
})

function codec(schema) {
  return { mode: 'strict', typeSymbol: `${PACKAGE}#codec`, create: schema }
}

/**
 * Add a permanent delete action for individual sidebar sessions.
 * Cold sessions only need their own files removed. For live sessions, use
 * the lifecycle disposer returned by AgentLoop.initializeAgent: it cancels
 * the machine, drains it, closes its persistence handle and detaches the
 * agent/session before the files are removed.
 */
export function apply(ctx) {
  const loop = ctx.get('agentLoop')
  const disposers = loop?.[REGISTRY] ?? new Map()
  let wrappedInit
  if (loop !== undefined) {
    loop[REGISTRY] = disposers
    if (loop[ORIGINAL_INIT] === undefined) loop[ORIGINAL_INIT] = loop.initializeAgent
    const original = loop[ORIGINAL_INIT]
    wrappedInit = async function (...args) {
      const handle = await original.apply(this, args)
      if (handle?.agent?.id && typeof handle.dispose === 'function') {
        disposers.set(handle.agent.id, handle.dispose)
      }
      return handle
    }
    loop.initializeAgent = wrappedInit
    ctx.effect(() => () => {
      if (loop.initializeAgent === wrappedInit) loop.initializeAgent = original
    }, 'session-delete.agent-lifecycle-hook')
  }

  const locks = new Set()

  const service = {
    async removeSession(request) {
      const { sessionId } = requestSchema().parse(request)
      if (locks.has(sessionId)) {
        return { ok: false, removed: false, sessionId, code: 'SESSION_BUSY', message: '该会话正在删除，请稍候。' }
      }
      locks.add(sessionId)
      let title = sessionId
      let wasLive = false
      try {
        const persistence = ctx.get('sessionPersistence')
        const sessions = ctx.get('sessions')
        const agents = ctx.get('agents')
        const registry = ctx.get('workspaceRegistry')
        const liveAgent = agents?.get?.(sessionId)
        const liveSession = sessions?.get?.(sessionId)
        let saved
        if (persistence?.stat) {
          try { saved = await persistence.stat(sessionId) } catch (error) { saved = undefined }
        }
        if (liveAgent === undefined && liveSession === undefined && saved === undefined) {
          return { ok: false, removed: false, sessionId, code: 'NOT_FOUND', message: '该会话不存在或已被删除。' }
        }
        title = typeof saved?.header?.title === 'string' && saved.header.title.trim() ? saved.header.title : sessionId

        // Disposing a running agent would cancel the turn that is currently
        // using it. Keep that work intact and let the user stop it first.
        if (liveAgent?.status === 'running') {
          return {
            ok: false, removed: false, sessionId, title, code: 'SESSION_BUSY',
            message: '该会话正在运行。请先停止当前任务，或等待它结束后再删除。',
          }
        }

        const dispose = disposers.get(sessionId)
        if (liveAgent !== undefined || liveSession !== undefined) {
          wasLive = true
          if (typeof dispose !== 'function') {
            return {
              ok: false, removed: false, sessionId, title, code: 'LIVE_SESSION_NOT_READY',
              message: '该会话仍处于活动状态，暂时不能安全删除。请先切换到其他会话或重试；若仍失败，请重启 DeepSeek Harness 后再删除。',
            }
          }
          await dispose()
          disposers.delete(sessionId)
          // Give persistence's session/disposed listeners one turn to settle
          // their handle-close bookkeeping after the agent's data.close().
          await new Promise(resolve => setTimeout(resolve, 30))
        } else {
          disposers.delete(sessionId)
        }

        if (persistence?.stat) {
          const latest = await persistence.stat(sessionId)
          if (latest !== undefined) {
            if (latest.location?.kind !== 'jsonl' || typeof latest.location.path !== 'string' || typeof persistence.root !== 'string') {
              throw new Error('暂不支持清理该存储后端中的会话记录。')
            }
            const root = path.resolve(persistence.root)
            const logFile = path.resolve(latest.location.path)
            const sessionDirectory = path.dirname(logFile)
            const relRoot = path.relative(root, root === sessionDirectory ? '' : sessionDirectory)
            if (relRoot === '' || relRoot.startsWith('..') || path.isAbsolute(relRoot) || relRoot.split(path.sep).filter(Boolean).length < 2) {
              throw new Error('会话存储路径校验未通过，已停止删除。')
            }
            // The session directory belongs to exactly one session and can
            // contain multiple format generations and its derived artifacts.
            await rm(sessionDirectory, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 })
          }
        }

        // Workspace membership is derived from persisted session headers, so
        // there is no membership row to delete. Clean up the registry-wide
        // sets only after the record is really gone, so a failed removal does
        // not silently discard the user's pin/archive choices.
        if (registry) {
          try {
            await registry.unpinSession(sessionId)
            await registry.unarchiveSession(sessionId)
          } catch (error) {
            ctx.logger?.warn?.('[dsh-session-delete] registry cleanup failed after removal', error)
          }
        }

        // A live session already publishes removal from SessionController's
        // session/disposed listener. Cold sessions have no such lifecycle, so
        // publish the same event here to remove their sidebar row immediately.
        if (!wasLive) ctx.emit?.('api-session/removed', sessionId)

        return { ok: true, removed: true, sessionId, title, wasLive }
      } catch (error) {
        ctx.logger?.warn?.('[dsh-session-delete] remove failed', error)
        return { ok: false, removed: false, sessionId, title, code: 'DELETE_FAILED', message: error instanceof Error ? error.message : String(error) }
      } finally {
        locks.delete(sessionId)
      }
    },
  }
  service.typertRemote = { service, serviceKey: 'sessionDelete', namespace: NAMESPACE }
  ctx.provide('sessionDelete', service)

  const descriptor = {
    id: `${PACKAGE}#${ENDPOINT}`,
    namespace: NAMESPACE,
    method: 'removeSession',
    implementation: 'removeSession',
    service: 'sessionDelete',
    invocation: { kind: 'direct' },
    parameters: [{ name: 'request', wire: 'request', source: 'json', codec: codec(requestSchema) }],
    result: { mode: 'strict', typeSymbol: `${PACKAGE}#RemoveResult`, create: resultSchema },
  }
  ctx.typert.register({
    package: PACKAGE,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: [descriptor],
  })
}
