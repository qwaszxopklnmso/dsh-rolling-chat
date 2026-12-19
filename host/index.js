import { randomUUID } from 'node:crypto'

const DEFAULT_WINDOW_MESSAGES = 6
const MIN_WINDOW_MESSAGES = 3
const MAX_WINDOW_MESSAGES = 10
const WEB_TOOLS = ['web_search', 'web_fetch']
const COMMAND_NAME = 'rolling-websearch'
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

function readWebSearchEnabled(session) {
  let enabled = true
  const pending = new Map()
  for (const event of session.snapshotEvents()) {
    if (event.type === 'command/run' && event.data.name === COMMAND_NAME) {
      const arg = typeof event.data.args === 'string' ? event.data.args.trim().toLowerCase() : ''
      pending.set(event.data.commandId, arg)
      continue
    }
    if (event.type !== 'command/done') continue
    const arg = pending.get(event.data.commandId)
    if (arg === undefined) continue
    pending.delete(event.data.commandId)
    if (event.data.kind !== 'success') continue
    if (arg === 'on') enabled = true
    else if (arg === 'off') enabled = false
  }
  return enabled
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
    if (node.role === 'system') return node.empty
    if (node.message === null) return false
    if (node.role === 'user' && INJECTED_SOURCE_KINDS.has(sourceKindOf(node))) return true
    return !keep.has(node.seq)
  })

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
    entry.disposeRestriction?.()
  }

  const applyRestriction = (agent, entry, enabled) => {
    if (!enabled && entry.disposeRestriction === undefined) {
      entry.disposeRestriction = agent.ctx.tools.restrict({ deny: WEB_TOOLS })
    } else if (enabled && entry.disposeRestriction !== undefined) {
      entry.disposeRestriction()
      entry.disposeRestriction = undefined
    }
  }

  const ensureAgent = (agent) => {
    const existing = agents.get(agent)
    if (existing !== undefined) return existing
    const entry = {
      enabled: true,
      disposeRestriction: undefined,
      offPreStep: undefined,
    }
    agents.set(agent, entry)

    entry.offPreStep = agent.ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      if (decision.kind !== 'enter') return decision
      const messages = filterMessages(decision.messages)
      rollSurface(agent, messages.length, windowMessages, payload.turn, payload.step)
      return { ...decision, messages }
    }, { prepend: true })

    const enabled = readWebSearchEnabled(agent.session)
    entry.enabled = enabled
    if (!enabled) {
      try {
        applyRestriction(agent, entry, false)
      } catch (error) {
        console.warn('[rolling-chat] could not apply saved web-search state', error)
      }
    }
    return entry
  }

  const setWebSearch = (agent, enabled) => {
    const entry = ensureAgent(agent)
    entry.enabled = enabled
    applyRestriction(agent, entry, enabled)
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
    const offCommand = ctx.commands.register({
      name: COMMAND_NAME,
      description: '开关滚动聊天模式的联网搜索：/rolling-websearch on|off',
      handler: (invocation) => {
        const { agent, rawInput } = invocation
        const arg = (rawInput ?? '').trim().toLowerCase()
        if (arg !== 'on' && arg !== 'off') {
          return { kind: 'error', text: '用法：/rolling-websearch on 或 /rolling-websearch off' }
        }
        try {
          setWebSearch(agent, arg === 'on')
        } catch (error) {
          console.warn('[rolling-chat] could not change web-search state', error)
          return { kind: 'error', text: '切换联网搜索失败，请重试。' }
        }
        return { kind: 'success', text: arg === 'on' ? '联网搜索已开启' : '联网搜索已关闭' }
      },
    })

    return () => {
      offCreated()
      offDisposed()
      offPreset()
      offCommand?.()
      for (const agent of [...agents.keys()]) cleanupAgent(agent)
    }
  })
}
