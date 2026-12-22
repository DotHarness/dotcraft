import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { startChatWithMessage } from '../utils/startChatWithMessage'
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
