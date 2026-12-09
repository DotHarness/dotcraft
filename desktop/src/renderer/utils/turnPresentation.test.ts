import { describe, expect, it } from 'vitest'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { isSilentCheckInTurn } from './turnPresentation'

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

describe('isSilentCheckInTurn', () => {
  it('hides only a check-in that replied with the silent token', () => {
    expect(isSilentCheckInTurn(turnWith({ triggerKind: 'kickoff' }, TOKEN), TOKEN)).toBe(true)
    expect(isSilentCheckInTurn(turnWith({ triggerKind: 'kickoff' }, 'Two chats finished.'), TOKEN)).toBe(false)
    expect(isSilentCheckInTurn(turnWith({ triggerKind: 'thread', triggerStatus: 'completed' }, TOKEN), TOKEN)).toBe(false)
    expect(isSilentCheckInTurn(turnWith({}, TOKEN), TOKEN)).toBe(false)
  })
})
