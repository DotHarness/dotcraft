import { readWrapUpCall, WRAP_UP_TOOL, type WrapUpCall, type WrapUpQuestion } from '@dotcraft/sdk/wrap-up'

/** The most `turn/notify` accepts as a result. */
const REPORT_CHARS = 2_000
const QUESTION_CHARS = 600
const TITLE_CHARS = 120
const CUT_NOTE = '\n[Cut here. ReadThread and ReadThreadItem have the rest.]'

export interface LinkedTurnItem {
  type?: string
  payload?: {
    text?: string
    phase?: string
    deliveryMode?: string
    triggerKind?: string
    toolName?: string
    namespace?: string | null
    arguments?: Record<string, unknown> | null
    success?: boolean | null
    structuredContent?: unknown
  }
}

export interface RequestPayload {
  approvalType?: string
  operation?: string
  target?: string
  reason?: string
  questions?: Array<{ question?: string; header?: string; isOther?: boolean; options?: Array<{ label?: string; description?: string }> }>
}

export function finalReply(items: readonly LinkedTurnItem[] | undefined): string | undefined {
  return items?.findLast(item => item.type === 'agentMessage' && item.payload?.phase === 'final_answer' &&
    item.payload.deliveryMode !== 'async' && item.payload.text)?.payload?.text
}

export function latestAgentMessage(items: readonly LinkedTurnItem[] | undefined): string | undefined {
  return items?.findLast(item => item.type === 'agentMessage' &&
    item.payload?.deliveryMode !== 'async' && item.payload?.text?.trim())?.payload?.text
}

export function turnWrapUp(items: readonly LinkedTurnItem[] | undefined): WrapUpCall | undefined {
  const payload = items?.findLast(({ type, payload }) => type === 'dynamicToolCall' && payload?.toolName === WRAP_UP_TOOL.name &&
    payload.namespace === WRAP_UP_TOOL.namespace && payload.success === true)?.payload
  return payload && readWrapUpCall(payload.arguments, payload.structuredContent)
}

/** The question comes first because the final reply leaves it to the next-step box, and a long reply is cut from its end. */
export function formatEnding(reply: string | undefined, question: WrapUpQuestion | undefined): string | undefined {
  if (!question) return reply && fit(reply, REPORT_CHARS)
  const asked = fit(formatQuestion(question.ask, question.actions, true), QUESTION_CHARS)
  return fit(reply ? `${asked}\n\nFinal reply:\n${reply}` : asked, REPORT_CHARS)
}

export function formatBatch(entries: ReadonlyArray<{ projectName: string; title: string; result?: string }>): string | undefined {
  const parts = entries.filter(entry => entry.result)
    .map(entry => `[${`${entry.projectName} · ${entry.title}`.slice(0, TITLE_CHARS)}]\n${entry.result}`)
  if (parts.length === 0) return undefined
  const separator = '\n\n'
  const shares = shareEvenly(parts.map(part => part.length), REPORT_CHARS - separator.length * (parts.length - 1))
  return parts.map((part, index) => fit(part, shares[index])).join(separator)
}

export function formatRequest(payload: RequestPayload): string | undefined {
  if (Array.isArray(payload.questions)) {
    const questions = payload.questions.map(question => formatQuestion(
      question.question?.trim() || question.header?.trim() || '',
      (question.options ?? []).map(option => `${option.label ?? ''}${option.description?.trim() ? ` - ${option.description.trim()}` : ''}`),
      question.isOther !== false
    ))
    return questions.length > 0 ? fit(questions.join('\n\n'), REPORT_CHARS) : undefined
  }
  const lines = [
    payload.approvalType && `Approval: ${payload.approvalType}`,
    payload.operation?.trim() && `Operation: ${payload.operation.trim()}`,
    payload.target?.trim() && `Target: ${payload.target.trim()}`,
    payload.reason?.trim() && `Reason: ${payload.reason.trim()}`
  ].filter(Boolean)
  return lines.length > 0 ? fit(lines.join('\n'), REPORT_CHARS) : undefined
}

function formatQuestion(question: string, options: readonly string[], typed: boolean): string {
  return [
    `Question: ${question}`,
    ...options.map((option, index) => `${index + 1}. ${option}`),
    ...(typed ? ['Or a typed answer'] : [])
  ].join('\n')
}

function shareEvenly(lengths: readonly number[], total: number): number[] {
  const shares = lengths.map(() => 0)
  let left = total
  const shortestFirst = lengths.map((length, index) => ({ length, index })).sort((a, b) => a.length - b.length)
  shortestFirst.forEach(({ length, index }, position) => {
    shares[index] = Math.min(length, Math.floor(left / (shortestFirst.length - position)))
    left -= shares[index]
  })
  return shares
}

function fit(text: string, limit: number): string {
  if (text.length <= limit) return text
  const note = limit > CUT_NOTE.length * 2 ? CUT_NOTE : ''
  return text.slice(0, Math.max(0, limit - note.length)).replace(/[\uD800-\uDBFF]$/u, '') + note
}
