window.__ModuleLoader__.load({
  id: 'dsh-rolling-chat-ui',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    const react = require('react')
    const STORAGE_PREFIXES = {
      webSearch: 'dsh-rolling-chat:websearch:',
      pwsh: 'dsh-rolling-chat:pwsh:',
    }
    const DEFAULTS = {
      webSearch: true,
      pwsh: false,
    }
    const COMMANDS = {
      webSearch: 'rolling-websearch',
      pwsh: 'rolling-pwsh',
    }

    const storageKey = (stateKey, sessionId) => STORAGE_PREFIXES[stateKey] + String(sessionId)

    function readEnabled(stateKey, sessionId) {
      try {
        const raw = window.localStorage.getItem(storageKey(stateKey, sessionId))
        return raw === null ? DEFAULTS[stateKey] : raw === '1'
      } catch {
        return DEFAULTS[stateKey]
      }
    }

    function writeEnabled(stateKey, sessionId, enabled) {
      try {
        window.localStorage.setItem(storageKey(stateKey, sessionId), enabled ? '1' : '0')
      } catch {
        // The host command remains the source of truth when browser storage is unavailable.
      }
    }

    function sendCommand(ctx, sessionId, stateKey, enabled) {
      const binding = ctx.sessions.binding(sessionId)
      const session = binding?.session
      if (!session || typeof session.command !== 'function') return Promise.resolve(false)
      return session.command(`/${COMMANDS[stateKey]} ${enabled ? 'on' : 'off'}`).then(
        result => Boolean(result?.ok && result.value?.matched),
        () => false,
      )
    }

    function createToggleButton(options) {
      return function RollingToggleButton(props) {
        const sessionId = props.sessionId
        const isRollingChat = props.useSessions(state =>
          state?.byId?.[sessionId]?.projectionValues?.agentPreset === 'rolling-chat')
        const [enabled, setEnabled] = react.useState(() => readEnabled(options.stateKey, sessionId))
        const [busy, setBusy] = react.useState(false)
        const [failed, setFailed] = react.useState(false)

        react.useEffect(() => {
          setEnabled(readEnabled(options.stateKey, sessionId))
          setFailed(false)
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
          Promise.resolve(props.setEnabled(options.stateKey, sessionId, next)).then(ok => {
            if (ok) {
              writeEnabled(options.stateKey, sessionId, next)
              setEnabled(next)
              setFailed(false)
            } else {
              setFailed(true)
            }
            setBusy(false)
          })
        }

        const label = failed ? '切换失败' : busy ? options.busyLabel : `${options.label} ${enabled ? '开' : '关'}`
        return react.createElement('button', {
          type: 'button',
          'aria-pressed': enabled,
          'aria-label': enabled ? options.disableAriaLabel : options.enableAriaLabel,
          title: enabled ? options.disableHint : options.enableHint,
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
    }

    const WebSearchButton = createToggleButton({
      stateKey: 'webSearch',
      label: '联网搜索',
      busyLabel: '联网搜索…',
      enableAriaLabel: '开启联网搜索',
      disableAriaLabel: '关闭联网搜索',
      enableHint: '当前禁止联网搜索。点击开启。',
      disableHint: '当前允许联网搜索。点击关闭。',
    })
    const PwshButton = createToggleButton({
      stateKey: 'pwsh',
      label: 'pwsh',
      busyLabel: 'pwsh…',
      enableAriaLabel: '开启 pwsh',
      disableAriaLabel: '关闭 pwsh',
      enableHint: '当前禁止模型使用 pwsh（PowerShell 7）。点击开启。',
      disableHint: '当前允许模型使用 pwsh（PowerShell 7）。点击关闭。',
    })

    function apply(ctx) {
      const injectToggle = sessionId => ({
        setEnabled: (stateKey, targetSessionId, enabled) =>
          sendCommand(ctx, targetSessionId ?? sessionId, stateKey, enabled),
      })
      ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left',
        id: 'rolling-websearch',
        order: 40,
        inject: injectToggle,
      }, WebSearchButton))
      ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left',
        id: 'rolling-pwsh',
        order: 41,
        inject: injectToggle,
      }, PwshButton))
    }

    exports.inject = ['slots', 'sessions']
    exports.apply = apply
    return module.exports
  },
})
