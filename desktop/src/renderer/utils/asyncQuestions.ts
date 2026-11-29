import type { AsyncQuestionSpec, ConversationItem, ConversationTurn } from '../types/conversation'

const REPLY_OPEN = '<send_user_message_question_reply>'
const REPLY_CLOSE = '</send_user_message_question_reply>'
const QUESTION_TOOL = 'RequestUserInputAsync'

export interface AsyncQuestion {
  /** Thread-scoped key used by local UI state. */
  key: string
  /** Stable identity shared by the card, the reply, and replay. */
  id: string
  itemId: string
  index: number
  title: string
  options: string[]
}

export interface AsyncQuestionReply {
  questionItemId: string
  question: string
  answer: string
}

export function asyncQuestionId(turnId: string, itemId: string, index: number): string {
  return JSON.stringify([QUESTION_TOOL, turnId, itemId, index])
}

export function asyncQuestionStoreKey(threadId: string, questionId: string): string {
  return `${threadId}:${questionId}`
}

export function asyncQuestionsOf(item: ConversationItem, turnId: string, threadId: string): AsyncQuestion[] {
  if (item.type !== 'agentMessage' || item.deliveryMode !== 'async' || !item.questions) return []
  return item.questions.flatMap((question: AsyncQuestionSpec, index) => {
    const title = question.title.trim()
    if (!title) return []
    const id = asyncQuestionId(turnId, item.id, index)
    return [{
      key: asyncQuestionStoreKey(threadId, id),
      id,
      itemId: item.id,
      index,
      title,
      options: (question.options ?? []).map((option) => option.trim()).filter(Boolean)
    }]
  })
}

export function formatAsyncQuestionReply(replies: AsyncQuestionReply[]): string {
  return `${REPLY_OPEN}\n${JSON.stringify(replies)}\n${REPLY_CLOSE}`
}

export function parseAsyncQuestionReply(text: string | undefined): AsyncQuestionReply[] | null {
  const trimmed = text?.trim()
  if (!trimmed?.startsWith(REPLY_OPEN) || !trimmed.endsWith(REPLY_CLOSE)) return null
  try {
    const value: unknown = JSON.parse(trimmed.slice(REPLY_OPEN.length, -REPLY_CLOSE.length))
    return Array.isArray(value) && value.length > 0 && value.every(isReply) ? value : null
  } catch {
    return null
  }
}

export function displayAsyncQuestionReply(text: string): string {
  const replies = parseAsyncQuestionReply(text)
  if (!replies) return text
  return replies.map((reply) => `${reply.question} ${reply.answer}`).join('\n\n')
}

export function openAsyncQuestions(turn: ConversationTurn | undefined): AsyncQuestion[] {
  if (!turn || turn.status === 'completed' || turn.status === 'failed' || turn.status === 'cancelled') return []
  const answered = new Set<string>()
  for (const item of turn.items) {
    if (item.type !== 'userMessage') continue
    for (const reply of parseAsyncQuestionReply(item.text) ?? []) answered.add(reply.questionItemId)
  }
  return turn.items
    .flatMap((item) => asyncQuestionsOf(item, turn.id, turn.threadId))
    .filter((question) => !answered.has(question.id))
}

function isReply(value: unknown): value is AsyncQuestionReply {
  if (!value || typeof value !== 'object') return false
  const reply = value as Record<string, unknown>
  return typeof reply.questionItemId === 'string'
    && typeof reply.question === 'string'
    && typeof reply.answer === 'string'
}
