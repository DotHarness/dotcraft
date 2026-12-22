import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { normalizeFeatureGuides } from '../../shared/featureGuides'
import { MemoryJournalFeatureGuide } from '../components/featureGuides/MemoryJournalFeatureGuide'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useFeatureGuideStore } from '../stores/featureGuideStore'
import { useUIStore } from '../stores/uiStore'
import type { ConversationTurn } from '../types/conversation'
import { CORE_TOOL_PRESENTATION_IDS } from '../utils/toolRendererRegistry'
import { installDesktopApiMock } from './desktopApiMock'
import { withTestCorePresentation } from './testToolPresentation'

function turn(id: string, memory: 'recall' | 'update', success = true): ConversationTurn {
  const item = withTestCorePresentation({
    id: `${id}-item`, type: 'toolCall', status: 'completed', toolName: 'WriteFile', success,
    arguments: { path: '/memory/answer-style.md' }, createdAt: '2026-12-22T10:00:00Z'
  }, CORE_TOOL_PRESENTATION_IDS.fileWrite, { operation: 'edit', memory })
  return { id, threadId: 'chat', status: 'running', startedAt: '2026-12-22T10:00:00Z', items: [item] }
}

async function finish(finished: ConversationTurn): Promise<void> {
  await act(async () => useConversationStore.setState({ turns: [finished], turnStatus: 'running' }))
  await act(async () => useConversationStore.setState({ turns: [{ ...finished, status: 'completed' }], turnStatus: 'idle' }))
}

beforeEach(() => {
  installDesktopApiMock({ initialLocale: 'en', settings: { set: vi.fn().mockResolvedValue({}) } })
  useUIStore.setState(useUIStore.getInitialState())
  useFeatureGuideStore.setState({ settings: normalizeFeatureGuides({}), initializedThisSession: false })
  useConnectionStore.setState({ capabilities: { memoryManagement: true } })
  render(<LocaleProvider loadSettings={false}><MemoryJournalFeatureGuide anchorName="--settings" /></LocaleProvider>)
})

afterEach(() => {
  cleanup()
  useFeatureGuideStore.setState(useFeatureGuideStore.getInitialState())
  useConversationStore.setState({ turns: [], turnStatus: 'idle' })
  useConnectionStore.setState(useConnectionStore.getInitialState())
  useUIStore.setState(useUIStore.getInitialState())
})

it('shows after a turn that saved a memory, and its action opens the journal', async () => {
  await finish(turn('t1', 'update'))
  fireEvent.click(screen.getByRole('button', { name: 'Open journal' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(useUIStore.getState()).toMatchObject({ settingsOpen: true, memoryJournalOpen: true })
  expect(useFeatureGuideStore.getState().settings?.guides.memoryJournal).toMatchObject({ shown: 1, settled: true })
})

it('stays hidden when the turn only read memory or the save failed', async () => {
  await finish(turn('t1', 'recall'))
  await finish(turn('t2', 'update', false))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('stays hidden when switching from a running chat to one that saved a memory earlier', async () => {
  await act(async () => useConversationStore.setState({ turns: [turn('t1', 'recall')], turnStatus: 'running' }))
  await act(async () => useConversationStore.setState({ turns: [turn('t2', 'update')], turnStatus: 'idle' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
