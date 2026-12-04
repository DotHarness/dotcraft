import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AutoCompactWindowSettingsRow } from '../components/settings/panels/agent/AutoCompactWindowSettingsRow'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConfigStore } from '../stores/configStore'
import { useConnectionStore } from '../stores/connectionStore'
import { getThreadConversation, useConversationStore } from '../stores/conversationStore'
import { openThreadState, releaseThreadState } from '../stores/threadState'
import { useThreadStore } from '../stores/threadStore'
import { applyThreadTranscriptNotification } from '../stores/threadTranscriptNotifications'
import { refreshThreadContextUsage } from '../utils/threadContextUsage'
import type { Thread } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace } from './workspaceResourceFixtures'

const sendRequest = vi.fn()

function seedUsage(contextWindow: number): void {
  useConversationStore.setState({
    contextUsage: {
      tokens: 50_000,
      contextWindow,
      autoContextWindow: contextWindow,
      autoCompactThreshold: contextWindow - 13_000,
      warningThreshold: contextWindow - 33_000,
      errorThreshold: contextWindow - 23_000,
      percentLeft: 1 - 50_000 / contextWindow,
      severity: 'normal'
    }
  })
}

function renderRow(): void {
  render(
    <LocaleProvider loadSettings={false}>
      <AutoCompactWindowSettingsRow />
    </LocaleProvider>
  )
}

beforeEach(() => {
  sendRequest.mockReset().mockImplementation(async (method: string) => {
    if (method === 'config/value/write') return {}
    if (method === 'config/read') return { config: { Compaction: { AutoCompactWindow: 300_000 } } }
    if (method === 'thread/read') {
      return {
        thread: {
          contextUsage: {
            tokens: 50_000,
            contextWindow: 300_000,
            autoContextWindow: 300_000,
            autoCompactThreshold: 287_000,
            warningThreshold: 267_000,
            errorThreshold: 277_000,
            percentLeft: 0.83
          }
        }
      }
    }
    return {}
  })
  installDesktopApiMock({
    initialLocale: 'en',
    appServer: { sendRequest },
    skillMarket: { cleanupDotCraftInstall: vi.fn().mockResolvedValue(undefined) }
  })
  useConnectionStore.setState({ status: 'connected', capabilities: { workspaceConfigManagement: true } })
  activateTestWorkspace()
  useConfigStore.setState({ config: {}, status: 'ready', confirmed: true })
  useThreadStore.setState({
    activeThreadId: 't1',
    activeThread: { id: 't1', turns: [], configuration: { model: 'large' } } as unknown as Thread
  })
  seedUsage(500_000)
})

afterEach(() => {
  cleanup()
  releaseThreadState('t1')
  releaseThreadState('t2')
  openThreadState(null)
  useConfigStore.getState().reset()
  useConversationStore.getState().reset()
  useThreadStore.setState({ activeThreadId: null, activeThread: null })
})

it('defers thread/read refresh while a turn is running and refreshes once the turn completes', async () => {
  useConversationStore.setState({ turnStatus: 'running', maintenanceKind: null })
  renderRow()

  await act(async () => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Auto-compact at' }))
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name: '300k' }))
  })

  await waitFor(() => expect(sendRequest).toHaveBeenCalledWith(
    'config/value/write',
    expect.objectContaining({ keyPath: 'Compaction.AutoCompactWindow', value: 300_000 }),
    20_000
  ))
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Auto-compact at' })).not.toBeDisabled())
  expect(sendRequest).not.toHaveBeenCalledWith('thread/read', expect.anything())
  expect(useConversationStore.getState().contextUsage?.contextWindow).toBe(500_000)

  applyThreadTranscriptNotification(
    'turn/completed',
    { turn: { id: 'turn-1', threadId: 't1', status: 'completed' } },
    {
      locale: 'en',
      foreground: true,
      updateWarmThread: () => {},
      updateWarmThreadMode: () => {},
      releaseWarmThread: () => {},
      reloadThreadList: async () => {}
    }
  )

  await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('thread/read', { threadId: 't1' }))
  await waitFor(() => expect(useConversationStore.getState().contextUsage?.contextWindow).toBe(300_000))
})

it('refreshes thread context usage immediately when the active thread is idle', async () => {
  useConversationStore.setState({ turnStatus: 'idle', maintenanceKind: null })
  renderRow()

  await act(async () => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Auto-compact at' }))
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name: '300k' }))
  })

  await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('thread/read', { threadId: 't1' }))
  await waitFor(() => expect(useConversationStore.getState().contextUsage?.contextWindow).toBe(300_000))
})

it('keeps the pending refresh when an unrelated thread/read runs during the turn', async () => {
  useConversationStore.setState({ turnStatus: 'running', maintenanceKind: null })
  let readWindow = 500_000
  sendRequest.mockImplementation(async (method: string) => {
    if (method === 'config/value/write') return {}
    if (method === 'config/read') return { config: { Compaction: { AutoCompactWindow: 300_000 } } }
    if (method === 'thread/read') {
      return {
        thread: {
          contextUsage: {
            tokens: 50_000,
            contextWindow: readWindow,
            autoContextWindow: readWindow,
            autoCompactThreshold: readWindow - 13_000,
            warningThreshold: readWindow - 33_000,
            errorThreshold: readWindow - 23_000,
            percentLeft: 1 - 50_000 / readWindow
          }
        }
      }
    }
    return {}
  })
  renderRow()

  await act(async () => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Auto-compact at' }))
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name: '300k' }))
  })
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Auto-compact at' })).not.toBeDisabled())

  await refreshThreadContextUsage('t1')
  expect(useConversationStore.getState().contextUsage?.contextWindow).toBe(500_000)

  readWindow = 300_000
  applyThreadTranscriptNotification(
    'turn/completed',
    { turn: { id: 'turn-1', threadId: 't1', status: 'completed' } },
    {
      locale: 'en',
      foreground: true,
      updateWarmThread: () => {},
      updateWarmThreadMode: () => {},
      releaseWarmThread: () => {},
      reloadThreadList: async () => {}
    }
  )

  await waitFor(() => expect(useConversationStore.getState().contextUsage?.contextWindow).toBe(300_000))
})

it('updates the retained conversation store when the user switched chats before the turn completes', async () => {
  openThreadState('t1')
  seedUsage(500_000)
  useConversationStore.setState({ turnStatus: 'running', maintenanceKind: null })
  renderRow()

  await act(async () => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Auto-compact at' }))
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name: '300k' }))
  })
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Auto-compact at' })).not.toBeDisabled())

  openThreadState('t2')
  seedUsage(800_000)
  useThreadStore.setState({
    activeThreadId: 't2',
    activeThread: { id: 't2', turns: [], configuration: { model: 'large' } } as unknown as Thread
  })

  applyThreadTranscriptNotification(
    'turn/completed',
    { turn: { id: 'turn-1', threadId: 't1', status: 'completed' } },
    {
      locale: 'en',
      foreground: true,
      updateWarmThread: () => {},
      updateWarmThreadMode: () => {},
      releaseWarmThread: () => {},
      reloadThreadList: async () => {}
    }
  )

  await waitFor(() => expect(getThreadConversation('t1')?.getState().contextUsage?.contextWindow).toBe(300_000))
  expect(getThreadConversation('t2')?.getState().contextUsage?.contextWindow).toBe(800_000)
})
