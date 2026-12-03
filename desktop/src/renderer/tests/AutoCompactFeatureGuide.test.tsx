import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { normalizeFeatureGuides } from '../../shared/featureGuides'
import { AutoCompactFeatureGuide } from '../components/featureGuides/AutoCompactFeatureGuide'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConfigStore } from '../stores/configStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useFeatureGuideStore } from '../stores/featureGuideStore'
import { useThreadStore } from '../stores/threadStore'
import type { Thread } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace } from './workspaceResourceFixtures'

const sendRequest = vi.fn()

function wrap(running = false): JSX.Element {
  return <LocaleProvider loadSettings={false}><AutoCompactFeatureGuide running={running} /></LocaleProvider>
}

function seedUsage(tokens: number, autoContextWindow: number): void {
  useConversationStore.setState({
    contextUsage: {
      tokens,
      contextWindow: autoContextWindow,
      autoContextWindow,
      autoCompactThreshold: autoContextWindow - 13_000,
      warningThreshold: autoContextWindow - 33_000,
      errorThreshold: autoContextWindow - 23_000,
      percentLeft: 1 - tokens / autoContextWindow,
      severity: 'normal'
    }
  })
}

beforeEach(() => {
  sendRequest.mockReset().mockImplementation(async (method: string) =>
    method === 'thread/read' ? { thread: { configuration: { model: 'large' } } } : {})
  installDesktopApiMock({ initialLocale: 'en', appServer: { sendRequest }, settings: { set: vi.fn().mockResolvedValue({}) } })
  useConnectionStore.setState({ status: 'connected', capabilities: { workspaceConfigManagement: true } })
  activateTestWorkspace()
  useConfigStore.setState({ config: {}, status: 'ready', confirmed: true })
  useFeatureGuideStore.setState({ settings: normalizeFeatureGuides({}), initializedThisSession: false })
  useThreadStore.setState({ activeThreadId: 't1', activeThread: { id: 't1', turns: [], configuration: { model: 'large' } } as unknown as Thread })
  seedUsage(250_000, 828_400)
})

afterEach(() => {
  cleanup()
  useFeatureGuideStore.setState(useFeatureGuideStore.getInitialState())
  useConfigStore.getState().reset()
  useConversationStore.getState().reset()
  useThreadStore.setState({ activeThreadId: null, activeThread: null })
})

it('offers 400K between turns and sets it for the chat', async () => {
  render(wrap())
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Use 400k' })))

  await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('thread/config/update', {
    threadId: 't1',
    config: { model: 'large', autoCompactWindow: 400_000 }
  }))
  expect(useFeatureGuideStore.getState().settings?.guides.autoCompact).toMatchObject({ settled: true })
})

it('keeps the guide retryable when saving fails and ignores repeat clicks while saving', async () => {
  let rejectWrite!: (error: Error) => void
  let writes = 0
  sendRequest.mockImplementation((method: string) => {
    if (method === 'thread/read') return Promise.resolve({ thread: { configuration: { model: 'large' } } })
    writes += 1
    if (writes === 1) return new Promise((_resolve, reject) => { rejectWrite = reject })
    return Promise.resolve({})
  })

  render(wrap())
  const button = screen.getByRole('button', { name: 'Use 400k' })
  fireEvent.click(button)
  await waitFor(() => expect(writes).toBe(1))
  fireEvent.click(button)
  expect(writes).toBe(1)

  await act(async () => { rejectWrite(new Error('network')) })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Use 400k' })).not.toBeDisabled())
  expect(useFeatureGuideStore.getState().settings?.guides.autoCompact?.settled).not.toBe(true)

  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Use 400k' })))
  await waitFor(() => expect(writes).toBe(2))
  expect(useFeatureGuideStore.getState().settings?.guides.autoCompact).toMatchObject({ settled: true })
})

it('waits while a turn runs', () => {
  render(wrap(true))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each([
  ['Settings sets a size', () => useConfigStore.setState({ config: { Compaction: { AutoCompactWindow: 500_000 } } })],
  ['the chat has a size', () => useThreadStore.setState({ activeThread: { id: 't1', configuration: { autoCompactWindow: 500_000 } } as Thread })],
  ['Auto is 400K or less', () => seedUsage(250_000, 400_000)],
  ['usage is outside 200K to 300K', () => seedUsage(320_000, 828_400)]
])('stays hidden when %s', (_case, arrange) => {
  arrange()
  render(wrap())
  expect(screen.queryByRole('dialog')).toBeNull()
})
