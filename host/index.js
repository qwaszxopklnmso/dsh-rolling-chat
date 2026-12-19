import { randomUUID } from 'node:crypto'

const DEFAULT_WINDOW_MESSAGES = 6
const MIN_WINDOW_MESSAGES = 3
const MAX_WINDOW_MESSAGES = 10
const WEB_TOOLS = ['web_search', 'web_fetch']
const PWSH_TOOL = 'pwsh'
const WEB_SEARCH_COMMAND = 'rolling-websearch'
const PWSH_COMMAND = 'rolling-pwsh'
const PRESET_ID = 'rolling-chat'
const INJECTED_SOURCE_KINDS = new Set(['model-selection', 'runtime-context'])

export const name = 'rolling-chat'
export const inject = ['commands', 'agents']

function resolveWindowMessages(config) {
  const value = config?.windowMessages ?? DEFAULT_WINDOW_MESSAGES
  if (!Number.isInteger(value) || value < MIN_WINDOW_MESSAGES || value > MAX_WINDOW_MESSAGES) {
    throw new Error(`rolling-chat: windowMessages must be an integer from ${MIN_WINDOW_MESSAGES} to ${MAX_WINDOW_MESSAGES}`)
  }
  return value
}

function roleOf(event) {
  switch (event.type) {
    case 'system/message': return 'system'
    case 'developer/message': return 'developer'
    case 'user/message': return 'user'
    case 'assistant/message': return 'assistant'
    case 'tool/result': return 'tool'
    default: return undefined
  }
}

function sourceKindOf(node) {
  return node.message?.source?.kind
}

function hasToolCalls(message) {
  return message?.role === 'assistant'
    && Array.isArray(message.content)
    && message.content.some(block => block && block.type === 'tool-call')
}

function createEmptySystemMessage() {
  return {
    id: randomUUID(),
    role: 'system',
    content: [],
    source: { kind: 'system-prompt', sections: [] },
  }
}

function readToggleStates(session) {
  const states = { webSearch: true, pwsh: false }
  const pending = new Map()
  for (const event of session.snapshotEvents()) {
    if (event.type === 'command/run') {
      if (event.data.name !== WEB_SEARCH_COMMAND && event.data.name !== PWSH_COMMAND) continue
      const arg = typeof event.data.args === 'string' ? event.data.args.trim().toLowerCase() : ''
      pending.set(event.data.commandId, { name: event.data.name, arg })
      continue
    }
    if (event.type !== 'command/done') continue
    const run = pending.get(event.data.commandId)
    if (run === undefined) continue
    pending.delete(event.data.commandId)
    if (event.data.kind !== 'success') continue
    if (run.arg !== 'on' && run.arg !== 'off') continue
    if (run.name === WEB_SEARCH_COMMAND) states.webSearch = run.arg === 'on'
    else if (run.name === PWSH_COMMAND) states.pwsh = run.arg === 'on'
  }
  return states
}

function collectSurface(session) {
  const nodes = []
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq)
    if (!event) continue
    const role = roleOf(event)
    if (!role) continue
    let message = null
    if (event.type === 'system/message') message = event.data.message
    else if (event.type === 'developer/message') message = event.data.message
    if (message === null) message = session.deriveEventMessage(event)
    nodes.push({
      seq,
      role,
      message,
      empty: message !== null && message.content.length === 0,
    })
  }
  return nodes
}

function buildDropRuns(nodes, pendingCount, windowMessages) {
  const candidates = []
  for (const node of nodes) {
    if (node.role === 'system') continue
    if (node.message === null) continue
    if (node.role === 'user' && INJECTED_SOURCE_KINDS.has(sourceKindOf(node))) continue
    candidates.push(node)
  }

  const pinned = candidates.find(node => node.role === 'user' && sourceKindOf(node) === 'user')
  const rolling = candidates.filter(node => node !== pinned)
  const keepCount = Math.max(0, windowMessages - pendingCount)
  let startIndex = Math.max(0, rolling.length - keepCount)

  for (let index = startIndex; index < rolling.length; index++) {
    if (rolling[index].role !== 'tool') continue
    for (let earlier = index - 1; earlier >= 0; earlier--) {
      if (hasToolCalls(rolling[earlier].message)) {
        if (earlier < startIndex) startIndex = earlier
        break
      }
    }
  }

  const keep = new Set()
  if (pinned) keep.add(pinned.seq)
  for (let index = startIndex; index < rolling.length; index++) keep.add(rolling[index].seq)

  const droppable = nodes.map((node, index) => {
    if (index === 0) return false
    if (node.role === 'system') return false
    if (node.message === null) return false
    if (node.role === 'user' && INJECTED_SOURCE_KINDS.has(sourceKindOf(node))) return true
    return !keep.has(node.seq)
  })
  // Empty rolling checkpoints are only removed together with an adjacent
  // dropped message; on their own they must not churn on every request.
  let changed = true
  while (changed) {
    changed = false
    for (let index = 1; index < nodes.length; index++) {
      const node = nodes[index]
      if (droppable[index] || node.role !== 'system' || !node.empty) continue
      if (!droppable[index - 1] && !droppable[index + 1]) continue
      droppable[index] = true
      changed = true
    }
  }

  const runs = []
  let current = []
  for (let index = 0; index < nodes.length; index++) {
    if (droppable[index]) {
      current.push(nodes[index])
    } else if (current.length > 0) {
      runs.push(current)
      current = []
    }
  }
  if (current.length > 0) runs.push(current)
  return runs
}

function rollSurface(agent, pendingCount, windowMessages, turn, step) {
  const session = agent.session
  const nodes = collectSurface(session)
  if (nodes.length === 0) return
  const runs = buildDropRuns(nodes, pendingCount, windowMessages)
  for (const run of runs) {
    const first = run[0]
    const last = run[run.length - 1]
    session.append(
      'system/message',
      { turn, step, message: createEmptySystemMessage() },
      {
        surfaceOp: { op: 'replace', startSeq: first.seq, endSeq: last.seq },
        sourceEventSeqs: run.map(node => node.seq),
      },
    )
  }
}

function filterMessages(messages) {
  return messages.filter(message => !INJECTED_SOURCE_KINDS.has(message?.source?.kind))
}

export function apply(ctx, config) {
  const windowMessages = resolveWindowMessages(config)
  const agents = new Map()

  const cleanupAgent = (agent) => {
    const entry = agents.get(agent)
    if (!entry) return
    agents.delete(agent)
    entry.offPreStep?.()
    entry.offRequest?.()
    entry.disposeRestriction?.()
  }

  const applyAgentRestrictions = (agent, entry) => {
    const previous = entry.disposeRestriction
    entry.disposeRestriction = undefined
    previous?.()
    const deny = []
    if (!entry.webSearch) deny.push(...WEB_TOOLS)
    if (!entry.pwsh) deny.push(PWSH_TOOL)
    if (deny.length === 0) return
    const present = deny.filter(toolName => agent.ctx.tools.get(toolName, agent) !== undefined)
    if (present.length === 0) return
    entry.disposeRestriction = agent.ctx.tools.restrict({ deny: present })
  }

  const ensureAgent = (agent) => {
    const existing = agents.get(agent)
    if (existing !== undefined) return existing
    const entry = {
      webSearch: true,
      pwsh: false,
      disposeRestriction: undefined,
      offPreStep: undefined,
      offRequest: undefined,
      pending: undefined,
    }
    agents.set(agent, entry)

    entry.offPreStep = agent.ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      if (decision.kind !== 'enter') return decision
      const messages = filterMessages(decision.messages)
      entry.pending = { turn: payload.turn, step: payload.step, count: messages.length, applied: false }
      return { ...decision, messages }
    }, { prepend: true })

    entry.offRequest = agent.ctx.on('agent/request', async (payload, next) => {
      const config = await next()
      const pending = entry.pending
      let count = 0
      if (pending !== undefined
        && pending.turn === payload.turn
        && pending.step === payload.step
        && !pending.applied) {
        count = pending.count
        pending.applied = true
      }
      try {
        rollSurface(agent, count, windowMessages, payload.turn, payload.step)
      } catch (error) {
        console.warn('[rolling-chat] could not trim history', error)
      }
      return config
    }, { prepend: true })

    const states = readToggleStates(agent.session)
    entry.webSearch = states.webSearch
    entry.pwsh = states.pwsh
    try {
      applyAgentRestrictions(agent, entry)
    } catch (error) {
      console.warn('[rolling-chat] could not apply saved tool state', error)
    }
    return entry
  }

  const setToggle = (agent, stateKey, enabled) => {
    const entry = ensureAgent(agent)
    const previous = entry[stateKey]
    entry[stateKey] = enabled
    try {
      applyAgentRestrictions(agent, entry)
    } catch (error) {
      entry[stateKey] = previous
      try {
        applyAgentRestrictions(agent, entry)
      } catch {
        // Keep the previously working restriction when restoring the old toggle also fails.
      }
      throw error
    }
  }

  ctx.effect(() => {
    const offCreated = ctx.on('agent/created', ({ agent }) => {
      ensureAgent(agent)
    })
    const offDisposed = ctx.on('agent/disposed', ({ agent }) => {
      cleanupAgent(agent)
    })
    const offPreset = ctx.on('agent-preset/selected', (sessionId, agentPreset) => {
      const agent = ctx.agents.get(sessionId)
      if (agent === undefined) return
      if (agentPreset === PRESET_ID) ensureAgent(agent)
      else cleanupAgent(agent)
    })
    const registerToggle = (commandName, stateKey, description, usage, labels) => ctx.commands.register({
      name: commandName,
      description,
      handler: (invocation) => {
        const { agent, rawInput } = invocation
        const arg = (rawInput ?? '').trim().toLowerCase()
        if (arg !== 'on' && arg !== 'off') {
          return { kind: 'error', text: usage }
        }
        try {
          setToggle(agent, stateKey, arg === 'on')
        } catch (error) {
          console.warn(`[rolling-chat] could not change ${stateKey} state`, error)
          return { kind: 'error', text: labels.error }
        }
        return { kind: 'success', text: arg === 'on' ? labels.on : labels.off }
      },
    })
    const offWebSearchCommand = registerToggle(
      WEB_SEARCH_COMMAND,
      'webSearch',
      '开关滚动聊天模式的联网搜索：/rolling-websearch on|off',
      '用法：/rolling-websearch on 或 /rolling-websearch off',
      { on: '联网搜索已开启', off: '联网搜索已关闭', error: '切换联网搜索失败，请重试。' },
    )
    const offPwshCommand = registerToggle(
      PWSH_COMMAND,
      'pwsh',
      '开关滚动聊天模式的 pwsh 工具：/rolling-pwsh on|off',
      '用法：/rolling-pwsh on 或 /rolling-pwsh off',
      { on: 'pwsh 已开启', off: 'pwsh 已关闭', error: '切换 pwsh 失败，请重试。' },
    )

    return () => {
      offCreated()
      offDisposed()
      offPreset()
      offWebSearchCommand?.()
      offPwshCommand?.()
      for (const agent of [...agents.keys()]) cleanupAgent(agent)
    }
  })
}
