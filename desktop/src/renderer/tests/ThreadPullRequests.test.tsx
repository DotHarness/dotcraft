import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ForgePullSummary } from '../../shared/forgeReferences'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import { ConductorPullsSection } from '../components/conductor/ConductorPullsSection'
import { openForgeLink } from '../components/conversation/forgeReferences/openForgeLink'
import { SummaryHeaderAction } from '../components/conversation/summary/SummaryHeaderAction'
import { resetView } from '../components/conversation/summary/view'
import { SideChatView } from '../components/sideChat/SideChatTab'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import * as autoFix from '../stores/pullRequestAutoFixStore'
import type { SideChat } from '../stores/sideChatStore'
import { useLinkedChatPulls, useThreadPulls } from '../stores/threadPulls'
import { installDesktopApiMock } from './desktopApiMock'

vi.mock('../stores/threadPulls', () => ({ useThreadPulls: vi.fn(), useLinkedChatPulls: vi.fn() }))
vi.mock('../components/conversation/forgeReferences/openForgeLink', () => ({ openForgeLink: vi.fn() }))
vi.mock('../components/conversation/summary/store', () => ({ useSummaryState: () => null }))
vi.mock('../components/conversation/InputComposer', () => ({ InputComposer: () => null }))

const context = { threadId: 'chat', workspacePath: null, busy: false }
const first: ForgePullSummary = {
  kind: 'pull', provider: 'github', host: 'github.com', path: 'org/api', number: 23,
  title: 'Fix routing', author: 'dev', authorAvatarUrl: null, state: 'open', createdAt: '2026-12-18T10:00:00Z',
  checks: { state: 'failing', counts: { failed: 1, passed: 2, total: 3 } },
  additions: 10, deletions: 4, changedFiles: 1
}
const second: ForgePullSummary = { ...first, path: 'org/app', title: 'Fix navigation' }
const toggle = vi.fn()

beforeEach(() => {
  installDesktopApiMock({ initialLocale: 'en' })
  vi.mocked(useThreadPulls).mockReturnValue([first, second])
  vi.spyOn(autoFix, 'usePullAutoFix').mockImplementation((threadId, pull, workspacePath) => ({
    view: pull?.path === first.path ? { kind: 'on', progress: { state: 'checking' } } : { kind: 'off' },
    toggle: () => toggle(threadId, pull, workspacePath)
  }))
})

afterEach(() => {
  cleanup()
  resetView()
  autoFix.useAutoFixStore.setState({ watchedViews: {} })
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function summary() {
  return <LocaleProvider loadSettings={false}><SummaryHeaderAction context={context} /></LocaleProvider>
}

function openSummary() {
  fireEvent.click(screen.getByRole('button', { name: 'Summary' }))
  return within(screen.getByRole('dialog'))
}

it('routes each Auto-fix action to its own repository and keeps the popover open for the row menu', () => {
  render(summary())
  const panel = openSummary()
  expect(panel.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(panel.getByRole('button', { name: /Auto-fix.*org\/app/, pressed: false }))
  expect(toggle).toHaveBeenCalledWith('chat', second, undefined)
  fireEvent.contextMenu(panel.getByRole('button', { name: /Fix routing.*org\/api/ }))
  const item = screen.getByRole('menuitemcheckbox', { checked: true })
  fireEvent.pointerDown(item)
  fireEvent.mouseDown(item)
  fireEvent.click(item)
  expect(toggle).toHaveBeenLastCalledWith('chat', first, undefined)
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps the popover open while a GitLab hover card link is used', () => {
  const gitlab = { ...first, provider: 'gitlab' as const, host: 'git.example.org', path: 'group/sub/api' }
  vi.mocked(useThreadPulls).mockReturnValue([gitlab])
  render(summary())
  const panel = openSummary()
  vi.useFakeTimers()
  fireEvent.mouseEnter(panel.getByRole('button', { name: /^Fix routing.*!23/ }))
  act(() => { vi.runOnlyPendingTimers() })
  const link = screen.getByRole('link', { name: first.title })
  fireEvent.pointerDown(link)
  fireEvent.click(link)
  expect(openForgeLink).toHaveBeenCalledWith('https://git.example.org/group/sub/api/-/merge_requests/23', expect.anything(), expect.anything())
  expect(screen.getByRole('dialog', { name: 'Summary' })).toBeInTheDocument()
})

it('deduplicates across followed chats, preferring the watch owner until unfollowed', async () => {
  const older: LinkedChatSummary = {
    threadId: 'older', projectId: 'old', workspacePath: '/old', projectName: 'API',
    title: 'Follow API', status: 'idle', createdAt: '2026-12-18T10:00:00Z'
  }
  const newer = { ...older, threadId: 'newer', projectId: 'new', workspacePath: '/new', createdAt: '2026-12-18T11:00:00Z' }
  installDesktopApiMock({ threadTasks: { linkedChats: async () => [newer, older] } })
  autoFix.useAutoFixStore.setState({ watchedViews: { older: [{ pull: first, progress: { state: 'checking' } }] } })
  vi.mocked(useLinkedChatPulls).mockImplementation((chat) => chat.threadId === 'older' ? [first] : [first, second])
  render(<LocaleProvider loadSettings={false}><ConductorPullsSection threadId="conductor" /></LocaleProvider>)
  const watched = await screen.findByRole('button', { name: /Auto-fix.*org\/api/ })
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(watched)
  expect(toggle).toHaveBeenCalledWith('older', first, '/old')
  fireEvent.click(screen.getByRole('button', { name: /Auto-fix.*org\/app/ }))
  expect(toggle).toHaveBeenLastCalledWith('newer', second, '/new')
  act(() => useLinkedChatsStore.getState().setLinkedChats('conductor', [newer]))
  fireEvent.click(screen.getByRole('button', { name: /Auto-fix.*org\/api/ }))
  expect(toggle).toHaveBeenLastCalledWith('newer', first, '/new')
})

it('offers a collapsed list on a followed tab using the actual child, not the tab or conductor', () => {
  const chat: SideChat = {
    key: 'tab', parentThreadId: 'conductor', threadId: 'child', tabId: 'tab-id', label: 'Followed',
    followed: { projectId: 'app' }, identityWorkspacePath: '/app', cwd: undefined, executionWorkspaceOverride: undefined,
    createdAt: first.createdAt, status: 'ready', turns: [], live: null, contextUsage: null, unread: false,
    interruptingTurnId: null, pendingApprovals: [], pendingUserInput: null
  }
  vi.mocked(useThreadPulls).mockImplementation((id, project) => id === 'child' && project === 'app' ? [second] : [])
  render(<LocaleProvider loadSettings={false}><SideChatView chat={chat} /></LocaleProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Pull requests', expanded: false }))
  fireEvent.click(screen.getByRole('button', { name: /Auto-fix.*org\/app/ }))
  expect(toggle).toHaveBeenCalledWith('child', second, '/app')
})

it('lists merged pull requests flat after active ones without a separate Merged group', () => {
  const mergedPull: ForgePullSummary = { ...first, number: 19, title: 'Earlier merged change', state: 'merged' }
  vi.mocked(useThreadPulls).mockReturnValue([mergedPull, first, second])
  render(summary())
  const panel = openSummary()
  const items = panel.getAllByRole('listitem')
  expect(items).toHaveLength(3)
  expect(items.map((item) => item.textContent)).toEqual([
    expect.stringContaining('Fix routing'),
    expect.stringContaining('Fix navigation'),
    expect.stringContaining('Earlier merged change')
  ])
  expect(panel.queryByRole('button', { name: /^Merged/ })).toBeNull()
})

it('paginates the combined list after five pull requests with Show more', () => {
  const pulls: ForgePullSummary[] = [
    { ...first, number: 1, title: 'Merged one', state: 'merged' },
    { ...first, number: 2, title: 'Open one' },
    { ...first, number: 3, title: 'Open two' },
    { ...first, number: 4, title: 'Open three' },
    { ...first, number: 5, title: 'Open four' },
    { ...first, number: 6, title: 'Open five' }
  ]
  vi.mocked(useThreadPulls).mockReturnValue(pulls)
  render(summary())
  const panel = openSummary()
  expect(panel.getAllByRole('listitem')).toHaveLength(6)
  expect(panel.queryByText('Merged one')).toBeNull()
  fireEvent.click(panel.getByRole('button', { name: 'Show more' }))
  expect(panel.getByText('Merged one')).toBeInTheDocument()
  expect(panel.getByRole('button', { name: 'Show less' })).toBeInTheDocument()
})
