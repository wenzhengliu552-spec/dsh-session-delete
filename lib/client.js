window.__ModuleLoader__.load({
  id: 'dsh-session-delete',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    const React = require('react')
    const { Button, Modal, IconTrashOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    const parser = (schema) => ({
      mode: 'strict',
      typeSymbol: 'dsh-session-delete#RemoveRequest',
      create() {
        return {
          parse(value) {
            if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid session delete request')
            if (Object.keys(value).some(key => key !== 'sessionId')) throw new TypeError('Unknown session delete request field')
            if (typeof value.sessionId !== 'string' || value.sessionId.length === 0) throw new TypeError('Invalid sessionId')
            return schema(value)
          },
        }
      },
    })

    // The confirmation lives above the sidebar in a persistent overlay slot so
    // it survives the session row menu closing or the deleted row unmounting.
    let pending = null
    const listeners = new Set()
    function emit() { for (const listener of listeners) listener() }
    function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) }
    function getSnapshot() { return pending }
    function askDelete(sessionId, title) {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return
      pending = { sessionId, title: title || '未命名会话', busy: false, error: null }
      emit()
    }
    function patchPending(patch) {
      if (pending === null) return
      pending = { ...pending, ...patch }
      emit()
    }
    function closeDialog() {
      if (pending?.busy) return
      pending = null
      emit()
    }

    function DeleteMenuItem(props) {
      const openState = props.useMenuOpenState
      const sessionId = props.sessionId ?? props.session?.id ?? props.sessionIdValue
      const title = props.displayTitle ?? props.title ?? props.session?.displayTitle ?? props.session?.title ?? '未命名会话'
      return h('button', {
        type: 'button',
        role: 'menuitem',
        'data-dsh-session-delete': 'menu',
        style: {
          display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
          padding: '8px 12px', border: 0, borderRadius: '6px', background: 'transparent',
          color: 'inherit', font: 'inherit', fontSize: '13px', textAlign: 'left', cursor: 'pointer',
        },
        onMouseEnter: (event) => { event.currentTarget.style.background = 'rgba(128,128,128,0.12)' },
        onMouseLeave: (event) => { event.currentTarget.style.background = 'transparent' },
        onClick: () => {
          if (typeof openState?.[1] === 'function') openState[1](false)
          askDelete(sessionId, title)
        },
      }, h(IconTrashOutlineRegular, { size: 16, 'aria-hidden': true }), h('span', null, '删除会话'))
    }

    function DeleteRowButton(props) {
      const sessionId = props.sessionId ?? props.session?.id ?? props.sessionIdValue
      const title = props.displayTitle ?? props.title ?? props.session?.displayTitle ?? props.session?.title ?? '未命名会话'
      return h('button', {
        type: 'button',
        title: '删除会话',
        'aria-label': '删除会话',
        'data-dsh-session-delete': 'row',
        className: props.className,
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '24px', height: '24px',
          padding: 0, border: 0, borderRadius: '6px', background: 'transparent', color: 'inherit', cursor: 'pointer',
        },
        onClick: (event) => { event.preventDefault(); event.stopPropagation(); askDelete(sessionId, title) },
      }, h(IconTrashOutlineRegular, { size: 14, 'aria-hidden': true }))
    }

    function DeleteConfirmOverlay(props) {
      const state = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
      if (state === null) return null
      const busy = state.busy
      return h(Modal, {
        open: true,
        onClose: closeDialog,
        closeLabel: '关闭',
        title: '删除会话',
        description: `确定要永久删除“${state.title}”吗？`,
        footer: [
          h(Button, { key: 'cancel', variant: 'outline', disabled: busy, onClick: closeDialog }, '取消'),
          h(Button, {
            key: 'delete', variant: 'outline', disabled: busy,
            style: { color: '#d63031', borderColor: '#d63031' },
            onClick: () => { void confirmDelete(props.removeSession, props.sessionsContext) },
          }, busy ? '正在删除…' : '永久删除'),
        ],
      },
        h('div', { style: { lineHeight: 1.65 } },
          '该会话的消息记录将从本机移除，且无法恢复。其他会话不受影响。'),
        state.error !== null && h('div', {
          role: 'alert', style: { marginTop: '12px', color: '#d63031', whiteSpace: 'pre-wrap', lineHeight: 1.5 },
        }, state.error),
        busy && h('div', { role: 'status', style: { marginTop: '12px', opacity: 0.72 } }, '正在停止会话并清理本机记录，请稍候…'))
    }

    async function confirmDelete(removeSession, ctx) {
      if (pending === null || pending.busy) return
      const { sessionId } = pending
      patchPending({ busy: true, error: null })
      try {
        const response = await removeSession({ sessionId })
        if (!response.ok) throw response.error
        if (!response.value?.ok) throw new Error(response.value?.message || '删除会话时发生未知错误。')
        pending = null
        emit()
        // The host emits api-session/removed for both live disposal and our
        // cold-session deletion. Mirror it locally at once, then refresh the
        // list from the host so a delayed event or stale cache cannot leave a
        // ghost row in the sidebar. Cleanup failure must not turn a completed
        // on-disk deletion into an error shown to the user.
        try {
          const catalog = ctx?.get?.('sessions')
          catalog?.handleSessionRemoved?.(sessionId)
          await catalog?.refresh?.()
        } catch (error) {
          console.warn('[dsh-session-delete] sidebar refresh after removal failed', error)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        patchPending({ busy: false, error: `删除失败：${message}` })
      }
    }

    async function apply(ctx) {
      const PACKAGE = 'dsh-session-delete'
      const resultCodec = {
        mode: 'strict',
        typeSymbol: `${PACKAGE}#RemoveResult`,
        create() {
          return {
            parse(value) {
              if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid session delete result')
              return value
            },
          }
        },
      }
      const descriptor = {
        id: `${PACKAGE}#sessionDelete/removeSession`,
        namespace: 'sessionDelete',
        method: 'removeSession',
        implementation: 'removeSession',
        service: 'sessionDelete',
        invocation: { kind: 'direct' },
        parameters: [{ name: 'request', wire: 'request', source: 'json', codec: parser(value => ({ sessionId: value.sessionId })) }],
        result: resultCodec,
      }
      await ctx.remote.$mount({ package: PACKAGE, descriptors: [descriptor] })
      // A mounted namespace is a Cordis service named "remote.sessionDelete".
      // Resolve it through ctx.get after mounting; reading it through the
      // ctx.remote proxy later from an overlay callback is rejected by
      // Cordis' injection guard even though the mount itself succeeded.
      const sessionDelete = ctx.get('remote.sessionDelete')
      if (typeof sessionDelete?.removeSession !== 'function') {
        throw new Error('会话删除服务尚未就绪，请刷新窗口后重试。')
      }
      const removeSession = async (request) => sessionDelete.removeSession(request)

      ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
        name: 'sidebar.workspaces.session.menu.item', id: 'session-delete', order: 900,
      }, DeleteMenuItem))
      ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register({
        name: 'sidebar.workspaces.session.row.action', id: 'session-delete', order: 300,
      }, DeleteRowButton))
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: 'session-delete-confirm',
      }, (props) => h(DeleteConfirmOverlay, { ...props, removeSession, sessionsContext: ctx })))

      // Clear any open confirmation when the plugin itself is unloaded.
      ctx.effect(() => () => { pending = null; emit() }, 'session-delete.overlay-state')
    }

    module.exports.apply = apply
    module.exports.inject = ['slots', 'remote']
    module.exports.confirmDelete = confirmDelete
    return module.exports
  },
})
