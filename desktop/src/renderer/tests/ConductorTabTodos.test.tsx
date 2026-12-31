import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LinkedChatSummary, LinkedChatTodo } from '../../shared/linkedChats'
import { ConductorTab } from '../components/conductor/ConductorTab'
import { FollowedChatName } from '../components/conversation/ChatOriginLine'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import { installDesktopApiMock } from './desktopApiMock'

const PARENT = 'conductor-thread'

const SEVEN_STEPS: LinkedChatTodo[] = [
  { id: '1', content: 'Scan locale files', status: 'completed' },
  { id: '2', content: 'Verify glossary', status: 'completed' },
  { id: '3', content: 'Fill missing keys', status: 'in_progress' },
  { id: '4', content: 'Run parity check', status: 'pending' },
  { id: '5', content: 'Inspect rendered copy', status: 'pending' },
  { id: '6', content: 'Update snapshots', status: 'pending' },
  { id: '7', content: 'Push branch', status: 'pending' }
]

const runningChat: LinkedChatSummary = {
  threadId: 'child-1',
  projectId: 'orion',
  projectName: 'Orion',
  workspacePath: '/orion',
  title: 'Fill in missing translations',
  status: 'running',
  detail: 'Fill missing keys',
  progress: { step: 2, done: 2, total: 7 },
  todos: SEVEN_STEPS,
  createdAt: '2026-12-20T10:00:00Z'
}

const completedChat: LinkedChatSummary = {
  ...runningChat,
  threadId: 'child-2',
  status: 'completed',
  todos: SEVEN_STEPS.map((step) => ({ ...step, status: 'completed' }))
}

beforeEach(() => {
  installDesktopApiMock({
    initialLocale: 'en',
    threadTasks: { linkedChats: async () => [runningChat] }
  })
  useLinkedChatsStore.getState().setLinkedChats(PARENT, [runningChat])
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useLinkedChatsStore.setState({ byParent: {}, loadedParents: {} })
})

it('shows inline done/total progress on a running Conductor row and a pure metadata card on hover', () => {
  vi.useFakeTimers()
  render(
    <LocaleProvider loadSettings={false}>
      <ConductorTab parentThreadId={PARENT} />
    </LocaleProvider>
  )

  expect(screen.getByText('2/7')).toBeInTheDocument()
  expect(screen.getByText('Fill missing keys')).toBeInTheDocument()

  const row = screen.getByRole('button', { name: /Fill in missing translations/ })
  fireEvent.mouseEnter(row)
  act(() => { vi.advanceTimersByTime(500) })

  const card = screen.getByRole('dialog', { name: 'Fill in missing translations' })
  expect(card).toHaveTextContent('Orion')
  expect(within(card).queryByRole('img', { name: 'Running' })).toBeNull()
  expect(card).not.toHaveTextContent('Verify glossary')
  expect(card).not.toHaveTextContent('1 earlier step')
})

it('shows a pure five-step to-do window when hovering an active conversation handoff link', () => {
  vi.useFakeTimers()
  render(
    <LocaleProvider loadSettings={false}>
      <FollowedChatName chat={runningChat} parentThreadId={PARENT} />
    </LocaleProvider>
  )

  fireEvent.mouseEnter(screen.getByRole('button', { name: 'Fill in missing translations' }))
  act(() => { vi.advanceTimersByTime(500) })

  const card = screen.getByRole('dialog', { name: 'Fill in missing translations' })
  expect(card).toHaveTextContent('1 earlier step')
  expect(card).toHaveTextContent('Verify glossary')
  expect(card).toHaveTextContent('Update snapshots')
  expect(card).toHaveTextContent('1 more to go')
  expect(card).not.toHaveTextContent('Scan locale files')
  expect(card).not.toHaveTextContent('2 of 7 done')
  expect(card).not.toHaveTextContent('Orion')
})

it('falls back to the standard metadata details card when hovering a completed handoff link', () => {
  vi.useFakeTimers()
  render(
    <LocaleProvider loadSettings={false}>
      <FollowedChatName chat={completedChat} parentThreadId={PARENT} />
    </LocaleProvider>
  )

  fireEvent.mouseEnter(screen.getByRole('button', { name: 'Fill in missing translations' }))
  act(() => { vi.advanceTimersByTime(500) })

  const card = screen.getByRole('dialog', { name: 'Fill in missing translations' })
  expect(card).toHaveTextContent('Orion')
  expect(card).not.toHaveTextContent('Verify glossary')
})
