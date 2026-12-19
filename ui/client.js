window.__ModuleLoader__.load({
  id: 'dsh-rolling-chat-ui',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    const react = require('react')
    const STORAGE_PREFIX = 'dsh-rolling-chat:websearch:'

    const storageKey = sessionId => STORAGE_PREFIX + String(sessionId)

    function readEnabled(sessionId) {
      try {
        return window.localStorage.getItem(storageKey(sessionId)) !== '0'
      } catch {
        return true
      }
    }

    function writeEnabled(sessionId, enabled) {
      try {
        window.localStorage.setItem(storageKey(sessionId), enabled ? '1' : '0')
      } catch {
        // The host command remains the source of truth when browser storage is unavailable.
      }
    }

    function sendCommand(ctx, sessionId, enabled) {
      const binding = ctx.sessions.binding(sessionId)
      const session = binding?.session
      if (!session || typeof session.command !== 'function') return Promise.resolve(false)
      return session.command(`/rolling-websearch ${enabled ? 'on' : 'off'}`).then(
        result => Boolean(result?.ok && result.value?.matched),
        () => false,
      )
    }

    function RollingWebSearchButton(props) {
      const sessionId = props.sessionId
      const isRollingChat = props.useSessions(state =>
        state?.byId?.[sessionId]?.projectionValues?.agentPreset === 'rolling-chat')
      const [enabled, setEnabled] = react.useState(() => readEnabled(sessionId))
      const [busy, setBusy] = react.useState(false)
      const [failed, setFailed] = react.useState(false)

      react.useEffect(() => {
        setEnabled(readEnabled(sessionId))
      }, [sessionId])

      react.useEffect(() => {
        if (!failed) return undefined
        const timer = setTimeout(() => setFailed(false), 3000)
        return () => clearTimeout(timer)
      }, [failed])

      if (!isRollingChat) return null

      const toggle = () => {
        if (busy) return
        const next = !enabled
        setBusy(true)
        Promise.resolve(props.sendWebSearch(sessionId, next)).then(ok => {
          if (ok) {
            writeEnabled(sessionId, next)
            setEnabled(next)
            setFailed(false)
          } else {
            setFailed(true)
          }
          setBusy(false)
        })
      }

      const label = failed ? '切换失败' : busy ? '联网搜索…' : `联网搜索 ${enabled ? '开' : '关'}`
      return react.createElement('button', {
        type: 'button',
        'aria-pressed': enabled,
        'aria-label': enabled ? '关闭联网搜索' : '开启联网搜索',
        title: enabled ? '点击关闭联网搜索' : '点击开启联网搜索',
        disabled: busy,
        onClick: toggle,
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          height: '28px',
          padding: '0 8px',
          border: 'none',
          borderRadius: 'var(--dsw-radius-sm, 8px)',
          background: enabled ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
          color: enabled ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
          fontSize: '12px',
          fontWeight: 500,
          whiteSpace: 'nowrap',
          cursor: busy ? 'default' : 'pointer',
          opacity: busy ? 0.6 : 1,
        },
      }, react.createElement('span', {
        'aria-hidden': true,
        style: {
          width: '6px',
          height: '6px',
          borderRadius: '999px',
          background: enabled ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-label-secondary)',
          opacity: failed ? 0.4 : 1,
        },
      }), label)
    }

    function apply(ctx) {
      ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left',
        id: 'rolling-websearch',
        order: 40,
        inject: sessionId => ({
          sendWebSearch: (targetSessionId, enabled) => sendCommand(ctx, targetSessionId ?? sessionId, enabled),
        }),
      }, RollingWebSearchButton))
    }

    exports.inject = ['slots', 'sessions']
    exports.apply = apply
    return module.exports
  },
})
