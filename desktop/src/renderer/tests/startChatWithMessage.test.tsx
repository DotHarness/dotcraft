import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { startChatInProject, startChatWithMessage } from '../utils/startChatWithMessage'
import { installDesktopApiMock } from './desktopApiMock'

const WORKSPACE = 'C:\\repo'

beforeEach(() => {
  useThreadStore.setState({ activeThreadId: 'open-thread', threadList: [] })
  useUIStore.getState().setPendingWelcomeTurn(null)
  useUIStore.getState().openSettings('personalization')
})

describe('startChatWithMessage', () => {
  it('opens a new chat with the message queued as its first turn', async () => {
    const sendRequest = vi.fn().mockResolvedValue({ thread: { id: 'new-thread', workspacePath: WORKSPACE } })
    installDesktopApiMock({ appServer: { sendRequest } })

    await startChatWithMessage(WORKSPACE, 'About my memory: use tabs', 'use tabs')

    expect(sendRequest).toHaveBeenCalledTimes(1)
    const [method, params] = sendRequest.mock.calls[0]
    expect(method).toBe('thread/start')
    expect(params).toMatchObject({ displayName: 'use tabs', identity: { workspacePath: WORKSPACE } })
    expect(useUIStore.getState().pendingWelcomeTurn).toMatchObject({ threadId: 'new-thread', text: 'About my memory: use tabs' })
    expect(useThreadStore.getState().activeThreadId).toBe('new-thread')
    expect(useUIStore.getState().settingsOpen).toBe(false)
  })

  it('leaves the open view alone when the chat cannot start', async () => {
    installDesktopApiMock({ appServer: { sendRequest: vi.fn().mockRejectedValue(new Error('offline')) } })

    await expect(startChatWithMessage(WORKSPACE, 'use tabs', 'use tabs')).rejects.toThrow('offline')

    expect(useUIStore.getState().pendingWelcomeTurn).toBeNull()
    expect(useThreadStore.getState().activeThreadId).toBe('open-thread')
    expect(useUIStore.getState().settingsOpen).toBe(true)
  })
})

describe('startChatInProject', () => {
  const project: WorkspaceProjectSummary = {
    projectId: 'C:\\docs', kind: 'local', path: 'C:\\docs', name: 'docs', state: 'secondary', running: true, loaded: true,
    threadCount: 0, threads: [], pinned: false, connectionKey: 'docs', connectionId: 'docs-1'
  }
  const source = { projectKey: 'C:\\docs', connectionKey: 'docs', connectionId: 'docs-1' }

  it('sends the message on that project’s connection and then switches to its chat', async () => {
    const sendConnectionRequest = vi.fn(async (_key: string, method: string) =>
      method === 'thread/start' ? { thread: { id: 'docs-thread', workspacePath: 'C:\\docs' } } : {})
    const switchProject = vi.fn().mockResolvedValue(undefined)
    installDesktopApiMock({ appServer: { sendConnectionRequest: sendConnectionRequest as never }, workspace: { switch: switchProject } })

    await startChatInProject(project, source, 'About my memory: use tabs', 'use tabs')

    const turn = sendConnectionRequest.mock.calls.find(([, method]) => method === 'turn/start') as unknown[]
    expect(turn[0]).toBe('docs')
    expect(turn[2]).toMatchObject({ threadId: 'docs-thread', input: [{ type: 'text', text: 'About my memory: use tabs' }] })
    expect(switchProject).toHaveBeenCalledWith('C:\\docs')
    expect(useUIStore.getState().pendingProjectThreadOpen?.threadId).toBe('docs-thread')
    expect(useUIStore.getState().settingsOpen).toBe(false)
  })

  it('removes the empty chat and stays put when the message cannot be sent', async () => {
    const sendConnectionRequest = vi.fn(async (_key: string, method: string) => {
      if (method === 'turn/start') throw new Error('offline')
      return { thread: { id: 'docs-thread', workspacePath: 'C:\\docs' } }
    })
    installDesktopApiMock({ appServer: { sendConnectionRequest: sendConnectionRequest as never } })

    await expect(startChatInProject(project, source, 'use tabs', 'use tabs')).rejects.toThrow('offline')

    expect(sendConnectionRequest.mock.calls.map(([, method]) => method)).toContain('thread/delete')
    expect(useUIStore.getState().settingsOpen).toBe(true)
  })
})
