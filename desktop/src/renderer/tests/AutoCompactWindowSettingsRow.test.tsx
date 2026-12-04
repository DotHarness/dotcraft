import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AutoCompactWindowSettingsRow } from '../components/settings/panels/agent/AutoCompactWindowSettingsRow'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConfigStore } from '../stores/configStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { applyThreadTranscriptNotification } from '../stores/threadTranscriptNotifications'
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
