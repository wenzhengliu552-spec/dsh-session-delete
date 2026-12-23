const assert = require('node:assert/strict')

let definition
global.window = { __ModuleLoader__: { load(d) { definition = d } } }
const React = {
  createElement(type, props, ...children) { return { type, props: props || {}, children } },
  useSyncExternalStore(subscribe, getSnapshot) { return getSnapshot() },
}
const Button = function Button() {}
const Modal = function Modal() {}
const IconTrashOutlineRegular = function IconTrashOutlineRegular() {}
require('../lib/client.js')
assert.equal(definition.id, 'dsh-session-delete')
const plugin = definition.factory(name => {
  if (name === 'react') return React
  if (name === '@deepseek-ai/dsh-client-ui-primitives') return { Button, Modal, IconTrashOutlineRegular }
  throw new Error(`unexpected require: ${name}`)
})
assert.deepEqual(plugin.inject, ['slots', 'remote'])

async function main() {
  const registrations = {}
  const rpcCalls = []
  const events = []
  let resolveRpc
  let refreshError = null
  const catalog = {
    handleSessionRemoved(id) { events.push(['removed', id]) },
    async refresh() { events.push(['refresh']); if (refreshError) throw refreshError },
  }
  const mounted = []
  const namespace = {
    removeSession(request) {
      rpcCalls.push(request)
      return new Promise(resolve => { resolveRpc = resolve })
    },
  }
  const ctx = {
    get(name) {
      if (name === 'remote.sessionDelete') return mounted.length ? namespace : undefined
      assert.equal(name, 'sessions')
      return catalog
    },
    remote: {
      async $mount(descriptor) { mounted.push(descriptor) },
    },
    slots: {
      inject(name, callback) { registrations[name] = callback() },
      register(meta, component) { return component },
    },
    effect(fn) { return fn() },
  }
  await plugin.apply(ctx)
  assert.equal(mounted.length, 1)
  assert.equal(typeof registrations['sidebar.workspaces.session.menu.item'], 'function')
  assert.equal(typeof registrations['sidebar.workspaces.session.row.action'], 'function')
  assert.equal(typeof registrations['shell.overlay'], 'function')

  const open = (sessionId, displayTitle) => {
    const menu = registrations['sidebar.workspaces.session.menu.item']({ sessionId, displayTitle })
    assert.equal(menu.type, 'button')
    menu.props.onClick({ preventDefault() {}, stopPropagation() {} })
  }
  const renderOverlay = () => {
    const wrapper = registrations['shell.overlay']({ unrelatedShellProp: true })
    assert.equal(typeof wrapper.type, 'function')
    return wrapper.type(wrapper.props)
  }

  assert.equal(renderOverlay(), null)
  open('id-cold', '冷会话测试')
  let modal = renderOverlay()
  assert.equal(modal.type, Modal)
  assert.match(modal.props.description, /冷会话测试/)
  let buttons = modal.props.footer
  assert.equal(buttons[1].props.disabled, false)
  buttons[1].props.onClick()
  assert.deepEqual(rpcCalls, [{ sessionId: 'id-cold' }])
  modal = renderOverlay()
  assert.equal(modal.props.footer[1].props.disabled, true)
  assert.equal(modal.props.footer[1].children.join(''), '正在删除…')
  resolveRpc({ ok: true, value: { ok: true, removed: true, sessionId: 'id-cold', title: '冷会话测试', wasLive: false } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(renderOverlay(), null)
  assert.deepEqual(events, [['removed', 'id-cold'], ['refresh']])

  open('id-running', '运行中的测试')
  const errorModal = renderOverlay()
  errorModal.props.footer[1].props.onClick()
  resolveRpc({ ok: true, value: { ok: false, removed: false, sessionId: 'id-running', code: 'SESSION_BUSY', message: '该会话正在运行。请先停止当前任务，或等待它结束后再删除。' } })
  await new Promise(resolve => setImmediate(resolve))
  const failed = renderOverlay()
  assert.ok(failed)
  const alert = failed.children.find(child => child && child.type === 'div' && child.props.role === 'alert')
  assert.match(alert.children[0], /删除失败：该会话正在运行/)
  assert.equal(failed.props.footer[1].props.disabled, false)
  // Cancel and ensure no further host work is issued for a busy session.
  failed.props.footer[0].props.onClick()
  assert.equal(renderOverlay(), null)
  assert.equal(rpcCalls.length, 2)

  refreshError = new Error('simulated offline refresh')
  const warnings = []
  const oldWarn = console.warn
  console.warn = (...args) => warnings.push(args)
  try {
    open('id-refresh-error', '刷新失败测试')
    renderOverlay().props.footer[1].props.onClick()
    resolveRpc({ ok: true, value: { ok: true, removed: true, sessionId: 'id-refresh-error', title: '刷新失败测试', wasLive: false } })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(renderOverlay(), null)
    assert.equal(warnings.length, 1)
    assert.match(String(warnings[0][0]), /sidebar refresh after removal failed/)
  } finally { console.warn = oldWarn }

  console.log('ALL CLIENT DELETE TESTS PASSED')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
