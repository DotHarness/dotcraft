import { describe, expect, it } from 'vitest'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { isSilentTurn } from './turnPresentation'

const TOKEN = 'DONT_NOTIFY'

function turnWith(input: Partial<ConversationItem>, reply: string): ConversationTurn {
  return {
    id: 'turn', threadId: 'conductor', status: 'completed', startedAt: '2026-12-09T00:00:00Z',
    items: [
      { id: 'input', type: 'userMessage', status: 'completed', text: 'input', ...input } as ConversationItem,
      { id: 'reply', type: 'agentMessage', status: 'completed', text: reply } as ConversationItem
    ]
  }
}

describe('isSilentTurn', () => {
  it('hides a check-in or chat report that replied with the silent token, never a reply to the person', () => {
    expect(isSilentTurn(turnWith({ triggerKind: 'kickoff' }, TOKEN), TOKEN)).toBe(true)
    expect(isSilentTurn(turnWith({ triggerKind: 'thread', triggerStatus: 'completed' }, TOKEN), TOKEN)).toBe(true)
    expect(isSilentTurn(turnWith({ triggerKind: 'thread', triggerStatus: 'completed' }, 'Two chats finished.'), TOKEN)).toBe(false)
    expect(isSilentTurn(turnWith({}, TOKEN), TOKEN)).toBe(false)
  })
})
