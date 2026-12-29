import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import { ComposerStatusContent } from '../components/conversation/ComposerSurfaceSlots'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useComposerPreferencesStore } from '../stores/composerPreferencesStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'

const openThread = vi.hoisted(() => vi.fn())
vi.mock('../components/sidebar/projectConnectionActions', () => ({ openThread }))

const WORKSPACE = '/workspace/alpha'
const PARENT = 'parent-1'
const usage = new Map<string, object>()
const sendRequest = vi.fn(async (_method: string, params: { threadId: string }) => usage.get(params.threadId))
const usageRequests = (): string[] => sendRequest.mock.calls.filter(([method]) => method === 'usage/thread').map(([, params]) => params.threadId)

function linkedChat(index: number): LinkedChatSummary {
  return {
    threadId: `child-${index}`, projectId: 'project-a', projectName: 'alpha', workspacePath: WORKSPACE,
    title: `Chat ${index}`, status: 'completed'
  } as LinkedChatSummary
}

async function openUsage(): Promise<HTMLElement> {
  await act(async () => {
    render(
      <LocaleProvider loadSettings={false}>
        <ComposerStatusContent
          context={{
            workspacePath: WORKSPACE, threadId: PARENT, mode: 'agent', busy: false, awaitingApproval: false,
            variant: 'default', minimalChrome: false, provider: null
          }}
        />
      </LocaleProvider>
    )
  })
  await act(async () => { fireEvent.mouseEnter(await screen.findByLabelText(/Token HUD/)) })
  return screen.getByRole('dialog')
}

beforeEach(() => {
  usage.clear()
  sendRequest.mockClear()
  openThread.mockClear()
  useLinkedChatsStore.setState({ byParent: {} })
  useConnectionStore.setState({ status: 'connected', connectionId: 'connection-1' })
  useComposerPreferencesStore.setState({ tokenHudVisible: true })
  window.api = {
    appServer: { sendRequest, onNotificationRaw: () => () => undefined }
  } as unknown as typeof window.api
})

describe('Token HUD', () => {
  it('sums turns of the same model into one row', async () => {
    usage.set(PARENT, {
      threadId: PARENT, turns: 3, totalTokens: 300, inputTokens: 100, cachedInputTokens: 50, costUsd: 0.3,
      groups: [
        { model: 'atlas-4', turns: 1, totalTokens: 100, costUsd: 0.1 },
        { model: 'boreal-mini', turns: 1, totalTokens: 60, costUsd: null },
        { model: 'atlas-4', turns: 1, totalTokens: 140, costUsd: 0.2 }
      ]
    })
    const rows = within(await openUsage()).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    for (const text of ['atlas-4', '80%', '240', '$0.30']) expect(rows[0]).toHaveTextContent(text)
    expect(rows[1]).toHaveTextContent('boreal-mini')
    expect(rows[1]).not.toHaveTextContent('$')
  })

  it('loads followed chats when opened, lists the largest, and opens the chosen one', async () => {
    const chats = Array.from({ length: 8 }, (_, index) => linkedChat(index + 1))
    useLinkedChatsStore.setState({ byParent: { [PARENT]: chats } })
    usage.set(PARENT, { threadId: PARENT, turns: 2, totalTokens: 400, costUsd: 0.4, inputTokens: 100, cachedInputTokens: 0, groups: [] })
    chats.forEach((chat, index) => usage.set(chat.threadId, {
      threadId: chat.threadId, turns: 1, totalTokens: (index + 1) * 100, costUsd: 0.1, groups: []
    }))

    const dialog = await openUsage()
    const listed = (): string[] => within(dialog).getAllByRole('button').map((row) => row.getAttribute('title') ?? '').filter(Boolean)
    await waitFor(() => expect(listed()).toEqual(['Chat 8', 'Chat 7', 'Chat 6', 'Chat 5', 'Chat 4', 'Chat 3']))
    expect(dialog).toHaveTextContent('+2 more chats')
    expect(dialog).toHaveTextContent('4k')
    expect(dialog).toHaveTextContent('$1.20')

    fireEvent.click(within(dialog).getByTitle('Chat 8'))
    expect(openThread).toHaveBeenCalledWith('child-8', 'project-a')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does not ask again while followed usage is failing', async () => {
    useLinkedChatsStore.setState({ byParent: { [PARENT]: [linkedChat(9)] } })
    usage.set(PARENT, { threadId: PARENT, turns: 0, totalTokens: 0, groups: [] })
    sendRequest.mockImplementation(async (_method, params) => {
      if (params.threadId !== PARENT) throw new Error('unavailable')
      return usage.get(PARENT)
    })
    await openUsage()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(usageRequests().filter((threadId) => threadId === 'child-9')).toHaveLength(1)
  })

  it('requests nothing while it is turned off', async () => {
    useComposerPreferencesStore.getState().hydrate({ tokenHudVisible: false })
    await expect(openUsage()).rejects.toThrow()
    expect(usageRequests()).toEqual([])
  })
})
