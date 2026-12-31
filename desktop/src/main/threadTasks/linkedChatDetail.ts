import { clipText, firstSentence, flattenLine } from '../../shared/activityLine'
import { finalReply, latestAgentMessage, turnWrapUp, type LinkedTurnItem, type RequestPayload } from './linkedChatReports'
import type { LinkedChatProgress, LinkedChatStatus, LinkedChatTodo, LinkedChatTodoStatus, LinkedChatWait } from '../../shared/linkedChats'

const DETAIL_CHARS = 160

export interface LinkedChatLines {
  step?: string
  live?: string
  request?: string
  ending?: string
}

export interface PlanWire {
  todos?: Array<{ id?: string; content?: string; status?: string }> | null
}

function normalizeTodoStatus(status?: string): LinkedChatTodoStatus {
  if (status === 'in_progress' || status === 'completed' || status === 'cancelled') return status
  return 'pending'
}

export function currentStep(plan: PlanWire | null | undefined): string | undefined {
  const todos = plan?.todos ?? []
  const todo = todos.find(({ status }) => status === 'in_progress')
    ?? todos.find(({ status }) => status !== 'completed' && status !== 'cancelled')
  return clipText(todo?.content ?? '', DETAIL_CHARS) || undefined
}

export function currentProgress(plan: PlanWire | null | undefined): LinkedChatProgress | undefined {
  const counted = (plan?.todos ?? []).filter(({ status }) => status !== 'cancelled')
  const total = counted.length
  if (total === 0) return undefined
  const done = counted.filter(({ status }) => status === 'completed').length
  const active = counted.findIndex(({ status }) => status === 'in_progress')
  const step = active >= 0 ? active : counted.findIndex(({ status }) => status !== 'completed')
  return step < 0 || done >= total ? undefined : { step, done, total }
}

export function planTodos(plan: PlanWire | null | undefined): LinkedChatTodo[] | undefined {
  const raw = plan?.todos ?? []
  const todos: LinkedChatTodo[] = []
  for (let index = 0; index < raw.length; index++) {
    const entry = raw[index]
    const content = clipText(entry?.content ?? '', DETAIL_CHARS)
    if (!content) continue
    todos.push({
      id: entry?.id?.trim() || String(index),
      content,
      status: normalizeTodoStatus(entry?.status)
    })
  }
  const unfinished = todos.some(({ status }) => status === 'pending' || status === 'in_progress')
  return unfinished ? todos : undefined
}

export function liveMessageLine(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const item = raw as { type?: string; text?: string; deliveryMode?: string; payload?: { text?: string; deliveryMode?: string } }
  if (item.type !== 'agentMessage') return undefined
  const deliveryMode = item.payload?.deliveryMode ?? item.deliveryMode
  if (deliveryMode === 'async') return undefined
  const text = item.payload?.text ?? item.text ?? ''
  return firstSentence(text, DETAIL_CHARS) || undefined
}

export function liveTurnLine(turn: { items?: LinkedTurnItem[] }): string | undefined {
  return firstSentence(latestAgentMessage(turn.items) || '', DETAIL_CHARS) || undefined
}

export function requestLine(payload: RequestPayload | undefined): string | undefined {
  const question = payload?.questions?.[0]
  const line = question
    ? question.question?.trim() || question.header || ''
    : payload?.reason?.trim() || `${payload?.operation ?? ''} ${payload?.target ?? ''}`
  return clipText(line, DETAIL_CHARS) || undefined
}

export function endingLine(turn: { status: string; error?: string | null; items?: LinkedTurnItem[] }): string | undefined {
  if (turn.status === 'completed') {
    return firstSentence(turnWrapUp(turn.items)?.recap || finalReply(turn.items) || latestAgentMessage(turn.items) || '', DETAIL_CHARS) || undefined
  }
  if (turn.status === 'failed') {
    return flattenLine(turn.error ?? '', DETAIL_CHARS) || firstSentence(latestAgentMessage(turn.items) || '', DETAIL_CHARS) || undefined
  }
  return firstSentence(latestAgentMessage(turn.items) || '', DETAIL_CHARS) || undefined
}

export function linkedChatDetail({ status, waitingFor, question, lines }: {
  status: LinkedChatStatus
  waitingFor?: LinkedChatWait
  question?: string
  lines?: LinkedChatLines
}): string | undefined {
  if (status === 'running') return lines?.step || lines?.live || lines?.ending
  if (status === 'completed' || status === 'failed') return lines?.ending || lines?.live
  if (status === 'stopped') return lines?.ending || lines?.live || lines?.step
  if (status !== 'waitingForInput') return undefined
  if (waitingFor === 'question') return (question && clipText(question, DETAIL_CHARS)) || lines?.ending || lines?.live
  if (waitingFor === 'planConfirmation') return lines?.ending || lines?.live || lines?.step
  return lines?.request || lines?.step || lines?.live
}
