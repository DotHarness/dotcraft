export const WRAP_UP_TOOL = { name: 'WrapUp', namespace: 'desktop_conversation' } as const

export interface WrapUpQuestion {
  ask: string
  actions: string[]
  blocked: boolean
}

export interface WrapUpCall {
  recap: string
  question?: WrapUpQuestion
}

export function readWrapUpCall(args: Record<string, unknown> | null | undefined, result: unknown): WrapUpCall {
  const shown = (result as { shown?: unknown } | null | undefined)?.shown === true
  const ask = text(args?.ask)
  const actions = (Array.isArray(args?.actions) ? args.actions : [])
    .map((action) => text((action as { label?: unknown } | null)?.label))
    .filter(Boolean)
    .slice(0, 2)
  return {
    recap: text(args?.recap),
    ...(shown && ask && actions.length > 0 ? { question: { ask, actions, blocked: args?.blocked === true } } : {})
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}
