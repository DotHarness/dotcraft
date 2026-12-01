import { expect, it, vi } from 'vitest'
import { BrowserUseRuntime } from '../browserUseManagers'
import type { BrowserUseManager } from '../browserUseManager'

vi.mock('../browserUseManager', () => ({ browserUseManager: {} }))

function fakeManager(subagents: string[], workspacePath = '/workspace/a') {
  return {
    isSubagentThread: (threadId: string) => subagents.includes(threadId),
    handleTurnNotification: vi.fn((method: string, params: { threadId: string; turnId: string }, path?: string) => {
      if (path && path !== workspacePath) return undefined
      return { threadId: params.threadId, turnId: params.turnId, terminal: method !== 'turn/started' }
    })
  } as unknown as BrowserUseManager
}

it('sends turnEnded to extension backends for terminal turns of threads in this workspace', () => {
  const notify = vi.fn(async () => undefined)
  const runtime = new BrowserUseRuntime(fakeManager(['sub-thread']), notify)

  runtime.handleTurnNotification('turn/started', { threadId: 'main', turnId: 't0' }, '/workspace/a')
  runtime.handleTurnNotification('turn/completed', { threadId: 'main', turnId: 't1' }, '/workspace/a')
  runtime.handleTurnNotification('turn/cancelled', { threadId: 'sub-thread', turnId: 't2' }, '/workspace/a')
  runtime.handleTurnNotification('turn/completed', { threadId: 'other', turnId: 't3' }, '/workspace/b')
  runtime.handleTurnNotification('turn/completed', { threadId: 'gone-sub', turnId: 't4' }, '/workspace/a', { isSubagent: true })

  expect(notify.mock.calls).toEqual([
    ['main', 't1', false],
    ['sub-thread', 't2', true],
    ['gone-sub', 't4', true]
  ])
})
