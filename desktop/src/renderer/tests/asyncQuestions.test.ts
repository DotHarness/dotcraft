import { describe, expect, it } from 'vitest'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import {
  asyncQuestionId,
  formatAsyncQuestionReply,
  openAsyncQuestions,
  parseAsyncQuestionReply
} from '../utils/asyncQuestions'

const question: ConversationItem = {
  id: 'item_8',
  type: 'agentMessage',
  status: 'completed',
  deliveryMode: 'async',
  text: 'Stop Play Mode?\n- Yes\n- Later\n\nOutline color?',
  questions: [{ title: 'Stop Play Mode?', options: ['Yes', 'Later'] }, { title: 'Outline color?' }],
  createdAt: '2026-11-29T10:00:00Z'
}

function turn(items: ConversationItem[], status: ConversationTurn['status'] = 'running'): ConversationTurn {
  return { id: 'turn_1', threadId: 'thread_1', status, startedAt: '2026-11-29T10:00:00Z', items }
}

function reply(text: string): ConversationItem {
  return { id: 'reply', type: 'userMessage', status: 'completed', deliveryMode: 'guidance', text, createdAt: '2026-11-29T10:01:00Z' }
}

describe('async question replies', () => {
  it('identifies each question compactly and round-trips a reply', () => {
    expect(asyncQuestionId('item_8', 1)).toBe('["RequestUserInputAsync","item_8",1]')
    const replies = [{ questionItemId: asyncQuestionId('item_8', 0), question: 'Stop Play Mode?', answer: 'Yes' }]
    expect(parseAsyncQuestionReply(formatAsyncQuestionReply(replies))).toEqual(replies)
    expect(parseAsyncQuestionReply('Yes')).toBeNull()
    expect(parseAsyncQuestionReply('<send_user_message_question_reply>{}</send_user_message_question_reply>')).toBeNull()
  })

  it('keeps only unanswered questions of a live turn open', () => {
    const answered = reply(formatAsyncQuestionReply([
      { questionItemId: asyncQuestionId('item_8', 0), question: 'Stop Play Mode?', answer: 'Yes' }
    ]))

    expect(openAsyncQuestions(turn([question])).map((entry) => entry.title)).toEqual(['Stop Play Mode?', 'Outline color?'])
    expect(openAsyncQuestions(turn([question, answered])).map((entry) => entry.title)).toEqual(['Outline color?'])
    expect(openAsyncQuestions(turn([question], 'completed'))).toEqual([])
  })
})
