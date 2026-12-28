interface FakeItem {
  turnId: string
  type: string
  status: string
  payload?: Record<string, unknown>
}

interface SummaryTool {
  name: string
  namespace?: string | null
}

const ALWAYS = new Set(['userMessage', 'agentMessage', 'error', 'systemNotice', 'webSearch'])

/** Adds summary Items to a Turn page the way the AppServer does for `itemsView: "summary"`. */
export function withSummaries<T extends { id: string }, I extends FakeItem>(turns: T[], items: I[], params: Record<string, unknown>): T[] {
  if (params.itemsView === 'full') return turns.map((turn) => ({ ...turn, itemsView: 'full', items: items.filter((item) => item.turnId === turn.id) }))
  if (params.itemsView !== 'summary') return turns.map((turn) => ({ ...turn, itemsView: 'none' }))
  const tools = (params.summaryTools as SummaryTool[] | undefined) ?? []
  return turns.map((turn) => {
    const own = items.filter((item) => item.turnId === turn.id)
    return { ...turn, itemsView: 'summary', itemCount: own.length, items: summaryItems(own, tools) }
  })
}

function summaryItems<I extends FakeItem>(items: I[], tools: SummaryTool[]): I[] {
  const named = (payload: Record<string, unknown>) =>
    tools.some((tool) => tool.name === payload.toolName && (tool.namespace ?? '') === ((payload.namespace as string | undefined) ?? ''))
  const kept = new Set<unknown>()
  const edits = new Set<unknown>()
  for (const { type, payload = {} } of items) {
    const content = payload.structuredContent as { kind?: unknown } | undefined
    if (type === 'toolResult' && content?.kind === 'fileChange') edits.add(payload.callId)
    if (type === 'toolCall' && named(payload)) kept.add(payload.callId)
  }
  return items.filter(({ type, status, payload = {} }) => {
    if (ALWAYS.has(type)) return true
    if (type === 'imageGeneration') return payload.status !== 'inProgress'
    if (type === 'mcpToolCall') return status === 'completed' && String(payload.mcpAppResourceUri ?? '').startsWith('ui://')
    if (type === 'dynamicToolCall') return named(payload)
    if (type === 'toolCall' || type === 'toolResult') return edits.has(payload.callId) || kept.has(payload.callId)
    return false
  }).map((item) => {
    const payload = item.payload
    if (!payload || !edits.has(payload.callId)) return item
    if (item.type === 'toolCall') return { ...item, payload: { ...payload, arguments: {} } }
    if (item.type !== 'toolResult') return item
    const content = payload.structuredContent as { changes: Record<string, unknown>[] }
    const changes = content.changes.map(({ diff: _diff, ...summary }) => summary)
    return { ...item, payload: { ...payload, structuredContent: { ...content, diffDeferred: true, changes } } }
  })
}
