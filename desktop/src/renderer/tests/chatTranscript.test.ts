import { describe, expect, it } from 'vitest'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { buildChatEntries, chatParagraphs } from '../utils/chatTranscript'

const ORIGIN = Date.UTC(2026, 10, 20, 9, 0, 0)
const at = (minute: number) => new Date(ORIGIN + minute * 60_000).toISOString()

function turn(id: string, minute: number, items: ConversationItem[]): ConversationTurn {
  return { id, threadId: 't', status: 'completed', startedAt: at(minute), completedAt: at(minute), items }
}

function ask(id: string, minute: number): ConversationItem {
  return { id, type: 'userMessage', status: 'completed', text: id, createdAt: at(minute) }
}

function reply(id: string, minute: number, text: string, extra: Partial<ConversationItem> = {}): ConversationItem {
  return { id, type: 'agentMessage', status: 'completed', text, createdAt: at(minute), ...extra }
}

const startChat: ConversationItem = {
  id: 'create', type: 'dynamicToolCall', status: 'completed', toolName: 'CreateThread', pluginNamespace: 'desktop_conversation',
  arguments: { title: 'Notes' }, structuredResult: { thread: { id: 'chat', displayName: 'Notes', workspacePath: '/p', projectId: 'p' }, started: true },
  createdAt: at(0)
} as ConversationItem

describe('buildChatEntries', () => {
  it('reads turns as one chat of grouped reply bubbles, cards, and time lines', () => {
    const turns = [
      turn('request', 0, [ask('ask', 0), startChat, reply('commentary', 0, 'Looking.', { phase: 'commentary' }), reply('started', 1, 'Started it.\n\nI will report back.')]),
      turn('report', 4, [reply('done', 4, 'It is done.')]),
      turn('silent', 5, [reply('quiet', 5, 'DONT_NOTIFY')]),
      turn('question', 30, [reply('asked', 30, 'Which first?', { deliveryMode: 'async', questions: [{ title: 'Which first?' }] }), reply('later', 31, 'Later.')])
    ]

    const entries = buildChatEntries(turns, new Set(['silent']), new Map([['question', 7]]))

    expect(entries.map((entry) => entry.kind)).toEqual(['time', 'person', 'group', 'gap', 'time', 'group'])
    const first = entries[2]
    expect(first.kind === 'group' && first.parts.map((part) => part.kind === 'bubble' ? part.text : 'cards'))
      .toEqual(['Started it.', 'I will report back.', 'cards', 'It is done.'])
    const last = entries[5]
    expect(last.kind === 'group' && last.parts.map((part) => part.kind === 'bubble' ? part.text : 'cards')).toEqual(['Later.'])
  })

  it('starts a new group after five quiet minutes', () => {
    const entries = buildChatEntries([turn('a', 0, [reply('a', 0, 'One.')]), turn('b', 6, [reply('b', 6, 'Two.')])], new Set(), new Map())

    expect(entries.filter((entry) => entry.kind === 'group')).toHaveLength(2)
  })
})

describe('chatParagraphs', () => {
  it('keeps a fenced code block in one bubble', () => {
    expect(chatParagraphs('Run this:\n\n```sh\nnpm test\n\nnpm run build\n```\n\nDone.'))
      .toEqual(['Run this:', '```sh\nnpm test\n\nnpm run build\n```', 'Done.'])
  })
})
