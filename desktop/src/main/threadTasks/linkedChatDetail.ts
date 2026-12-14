import { clipText, firstSentence, flattenLine } from '../../shared/activityLine'
import { finalReply, turnWrapUp, type LinkedTurnItem, type RequestPayload } from './linkedChatReports'
import type { LinkedChatProgress, LinkedChatStatus, LinkedChatWait } from '../../shared/linkedChats'

const DETAIL_CHARS = 160

export interface LinkedChatLines {
  step?: string
  request?: string
  ending?: string
}

export interface PlanWire {
  todos?: Array<{ content?: string; status?: string }> | null
}

export function currentStep(plan: PlanWire | null | undefined): string | undefined {
  const todo = plan?.todos?.find(({ status }) => status === 'in_progress')
  return clipText(todo?.content ?? '', DETAIL_CHARS) || undefined
}

/** Without a step in progress, the current step is the first one not yet completed. */
export function currentProgress(plan: PlanWire | null | undefined): LinkedChatProgress | undefined {
  const todos = plan?.todos ?? []
  if (todos.length === 0) return undefined
  const active = todos.findIndex(({ status }) => status === 'in_progress')
  const step = active >= 0 ? active : todos.filter(({ status }) => status === 'completed').length
  return { step, total: todos.length }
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
    return firstSentence(turnWrapUp(turn.items)?.recap || finalReply(turn.items) || '', DETAIL_CHARS) || undefined
  }
  if (turn.status === 'failed') return flattenLine(turn.error ?? '', DETAIL_CHARS) || undefined
  return undefined
}

export function linkedChatDetail({ status, waitingFor, question, lines }: {
  status: LinkedChatStatus
  waitingFor?: LinkedChatWait
  question?: string
  lines?: LinkedChatLines
}): string | undefined {
  if (status === 'running') return lines?.step
  if (status === 'completed' || status === 'failed') return lines?.ending
  if (status !== 'waitingForInput') return undefined
  if (waitingFor === 'question') return question && clipText(question, DETAIL_CHARS)
  return waitingFor === 'planConfirmation' ? undefined : lines?.request
}
