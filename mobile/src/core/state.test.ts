import { describe, expect, it } from 'vitest'
import {
  chatsProject,
  computerReducer,
  directChats,
  folderProjects,
  initialState,
  persistable,
  previewChats,
  recentChats,
  reducer,
  type ChatSummary,
  type ComputerAction,
  type ComputerRecord,
  type ComputerState,
  type ProjectInfo,
} from './state'

const record: ComputerRecord = {
  id: 'pc',
  name: 'PC',
  version: null,
  port: 47610,
  fingerprint: 'f',
  addresses: [],
  relay: null,
  lastAddress: null,
  deviceId: 'dev',
  pairedAt: '2026-10-05T00:00:00.000Z',
}

function run(...actions: ComputerAction[]): ComputerState {
  return actions.reduce(computerReducer, reducer(initialState(), { type: 'paired', computer: record }).computers.pc)
}

function project(id: string, options: Partial<ProjectInfo> = {}): ProjectInfo {
  return { id, name: id, isChats: false, running: true, lastActiveAt: null, ...options }
}

function chat(projectId: string, threadId: string, minute: number, needsApproval = false): ChatSummary {
  return {
    key: `${projectId}:${threadId}`,
    projectId,
    threadId,
    title: threadId,
    updatedAt: `2026-10-05T00:${String(minute).padStart(2, '0')}:00.000Z`,
    runtime: needsApproval ? { running: true, waitingOnApproval: true } : null,
    lastTurnFailed: false,
    profileId: null,
    readState: null,
  }
}

describe('pending requests', () => {
  it('replaces a replayed pending request instead of duplicating it', () => {
    const request = { kind: 'approval' as const, requestId: 'r1', approvalType: 'shell', operation: 'ls', target: '/', targetLabel: null, reason: '' }
    const added = run({ type: 'pendingAdded', key: 'a:t', request }, { type: 'pendingAdded', key: 'a:t', request })
    expect(added.pending['a:t']).toHaveLength(1)
    expect(computerReducer(added, { type: 'pendingRemoved', key: 'a:t', requestId: 'r1' }).pending['a:t']).toBeUndefined()
  })
})

describe('home project and chat selectors', () => {
  it('separates direct Chats from folder projects and recent project chats', () => {
    const state = run(
      {
        type: 'projects',
        projects: [
          project('app'),
          project('chats', { name: 'Chats', isChats: true }),
          project('stopped', { running: false }),
        ],
      },
      { type: 'threads', projectId: 'app', chats: [chat('app', 'p1', 10), chat('app', 'p2', 20)] },
      { type: 'threads', projectId: 'chats', chats: [chat('chats', 'c1', 15), chat('chats', 'c2', 30)] },
    )

    expect(chatsProject(state)?.id).toBe('chats')
    expect(folderProjects(state).map((entry) => entry.id)).toEqual(['app', 'stopped'])
    expect(directChats(state).map((entry) => entry.threadId)).toEqual(['c2', 'c1'])
    expect(recentChats(state).map((entry) => entry.threadId)).toEqual(['p2', 'p1'])
  })

  it('keeps the newest five chats and any older chat waiting on the user in previews', () => {
    const list = [
      chat('chats', 'c7', 7),
      chat('chats', 'c6', 6),
      chat('chats', 'c5', 5),
      chat('chats', 'c4', 4),
      chat('chats', 'c3', 3),
      chat('chats', 'c2', 2),
      chat('chats', 'c1', 1, true),
    ]
    expect(previewChats(list).map((entry) => entry.threadId)).toEqual(['c7', 'c6', 'c5', 'c4', 'c3', 'c1'])
  })
})

describe('app preferences', () => {
  it('persists and restores theme and locale preferences', () => {
    let state = reducer(initialState(), { type: 'paired', computer: record })
    state = reducer(state, { type: 'themeSet', theme: 'light' })
    state = reducer(state, { type: 'localeSet', locale: 'zh-Hans' })

    const snapshot = persistable(state)
    const restored = reducer(initialState(), { type: 'hydrated', persisted: snapshot })
    expect(restored.theme).toBe('light')
    expect(restored.locale).toBe('zh-Hans')
  })
})
