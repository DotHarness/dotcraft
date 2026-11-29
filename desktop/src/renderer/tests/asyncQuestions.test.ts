import { describe, expect, it } from 'vitest'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { useAsyncQuestionStore } from '../stores/asyncQuestionStore'
import {
  asyncQuestionId,
  asyncQuestionStoreKey,
  formatAsyncQuestionReply,
  openAsyncQuestions,
  parseAsyncQuestionReply
} from '../utils/asyncQuestions'

const question: ConversationItem = {
  id: 'item_003',
  type: 'agentMessage',
  status: 'completed',
  deliveryMode: 'async',
  text: 'Stop Play Mode?\n- Yes\n- Later\n\nOutline color?',
  questions: [{ title: 'Stop Play Mode?', options: ['Yes', 'Later'] }, { title: 'Outline color?' }],
  createdAt: '2026-11-29T10:00:00Z'
}

function turn(
  items: ConversationItem[],
  status: ConversationTurn['status'] = 'running',
  id = 'turn_1',
  threadId = 'thread_1'
): ConversationTurn {
  return { id, threadId, status, startedAt: '2026-11-29T10:00:00Z', items }
}

function reply(text: string): ConversationItem {
  return { id: 'reply', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', text, createdAt: '2026-11-29T10:01:00Z' }
}

describe('async question replies', () => {
  it('identifies each question by turn, item, and index and round-trips a reply', () => {
    expect(asyncQuestionId('turn_1', 'item_003', 1)).toBe('["RequestUserInputAsync","turn_1","item_003",1]')
    const replies = [{ questionItemId: asyncQuestionId('turn_1', 'item_003', 0), question: 'Stop Play Mode?', answer: 'Yes' }]
    expect(parseAsyncQuestionReply(formatAsyncQuestionReply(replies))).toEqual(replies)
    expect(parseAsyncQuestionReply('Yes')).toBeNull()
    expect(parseAsyncQuestionReply('<send_user_message_question_reply>{}</send_user_message_question_reply>')).toBeNull()
  })

  it('keeps only unanswered questions of the owning turn open when item ids repeat across turns', () => {
    const answeredTurn1 = reply(formatAsyncQuestionReply([
      { questionItemId: asyncQuestionId('turn_1', 'item_003', 0), question: 'Stop Play Mode?', answer: 'Yes' }
    ]))

    expect(openAsyncQuestions(turn([question])).map((entry) => entry.title)).toEqual(['Stop Play Mode?', 'Outline color?'])
    expect(openAsyncQuestions(turn([question, answeredTurn1])).map((entry) => entry.title)).toEqual(['Outline color?'])
    expect(openAsyncQuestions(turn([answeredTurn1, question], 'running', 'turn_2')).map((entry) => entry.title)).toEqual([
      'Stop Play Mode?',
      'Outline color?'
    ])
    expect(openAsyncQuestions(turn([question], 'completed'))).toEqual([])
  })

  it('scopes local store keys by thread and turn and reopens unmarked submissions', () => {
    const keyA = asyncQuestionStoreKey('thread_a', asyncQuestionId('turn_1', 'item_003', 0))
    const keyB = asyncQuestionStoreKey('thread_b', asyncQuestionId('turn_1', 'item_003', 0))
    expect(keyA).not.toBe(keyB)

    const store = useAsyncQuestionStore.getState()
    useAsyncQuestionStore.setState({ drafts: {}, skipped: {}, submitted: {}, submitting: {} })
    store.markSubmitted([keyA])
    expect(useAsyncQuestionStore.getState().submitted[keyA]).toBe(true)
    expect(useAsyncQuestionStore.getState().submitted[keyB]).toBeUndefined()

    store.unmarkSubmitted([keyA])
    expect(useAsyncQuestionStore.getState().submitted[keyA]).toBeUndefined()
  })
})
