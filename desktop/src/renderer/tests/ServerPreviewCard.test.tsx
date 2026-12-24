import './setupPluginRuntime'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DevServerSnapshot } from '../../shared/devServers'
import { AgentResponseBlock } from '../components/conversation/AgentResponseBlock'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConversationStore } from '../stores/conversationStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useServerPreviewStore } from '../stores/serverPreviewStore'
import { useUIStore } from '../stores/uiStore'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'

const threadId = 'thread-1'
const folder = '/work/app'
const url = 'http://localhost:5173'
const createdAt = '2026-12-24T00:00:00Z'
const picture = 'data:image/png;base64,AAAA'
const running: DevServerSnapshot = { serverId: 'web-1', name: 'web', threadId, folder, port: 5173, url, status: 'running', startedAt: createdAt }
const capture = vi.fn(async () => picture)
const stop = vi.fn(async () => undefined)
let servers: DevServerSnapshot[]

function start(id: string, structuredResult: unknown, success = true): ConversationItem {
  return { id, type: 'dynamicToolCall', status: 'completed', success, createdAt, toolName: 'StartServer', pluginNamespace: 'desktop', structuredResult }
}

const started = start('started', { ...running, reused: false })
const reply: ConversationItem = { id: 'reply', type: 'agentMessage', phase: 'final', status: 'completed', text: 'Done', createdAt }

function response(status: 'running' | 'completed', items: ConversationItem[], readOnly = false): JSX.Element {
  const turn: ConversationTurn = { id: 'turn', threadId, status, startedAt: createdAt, items: status === 'completed' ? [...items, reply] : items }
  return <LocaleProvider loadSettings={false}><AgentResponseBlock turn={turn} isRunning={status === 'running'} readOnly={readOnly} /></LocaleProvider>
}

async function settle(): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
}

const cards = () => screen.queryAllByRole('button', { name: /in DotCraft browser$/ })

function openTab(visible = false): string {
  const panels = useDetailPanelStore.getState()
  const tabId = panels.openBrowser({ threadId, initialUrl: `${url}/`, initialLabel: 'web', activate: visible })
  panels.updateBrowserTab(threadId, tabId, { loading: false, title: 'Garden planner' })
  if (visible) panels.setActiveViewerTab(tabId)
  panels.setDetailPanelVisible(visible)
  return tabId
}

beforeEach(() => {
  vi.useFakeTimers()
  servers = [running]
  installDesktopApiMock({
    devServers: { list: async () => ({ folder, launch: { status: 'missing', path: '' }, servers }), watch: () => () => undefined, stop },
    workspace: { viewer: { browser: { capture } } }
  })
  useUIStore.setState({ activeMainView: 'conversation', responsiveLayout: 'full' })
  useDetailPanelStore.getState().onThreadSwitched(threadId)
  useConversationStore.setState({ workspacePath: folder, remoteWorkspaceActive: false })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  useDetailPanelStore.getState().reset()
  useConversationStore.getState().reset()
  useServerPreviewStore.setState({ snapshots: new Map() })
})

it('shows a card for each started server and none for a failed or reused start', async () => {
  render(response('running', [
    start('failed', { ...running, serverId: 'web-0' }, false),
    started,
    start('reused', { ...running, reused: true }),
    start('attached', { name: 'docs', folder, url: 'http://localhost:4000', attached: true })
  ]))
  await settle()
  expect(cards()).toHaveLength(2)
})

it('keeps the card in view after the turn folds, but not in a read-only transcript', async () => {
  const view = render(response('running', [started]))
  await settle()
  expect(cards()).toHaveLength(1)
  view.rerender(response('completed', [started]))
  await settle()
  expect(cards()).toHaveLength(1)
  expect(cards()[0].closest('[inert]')).toBeNull()
  view.rerender(response('completed', [started], true))
  expect(cards()).toHaveLength(0)
})

it('pictures a background tab without opening the browser, then once more when the turn completes', async () => {
  const tabId = openTab(false)
  const view = render(response('running', [started]))
  await settle()
  expect(capture).toHaveBeenCalledExactlyOnceWith({ tabId })
  capture.mockResolvedValueOnce('data:image/png;base64,BBBB')
  view.rerender(response('completed', [started]))
  await settle()
  await settle()
  expect(capture).toHaveBeenCalledTimes(2)
  act(() => {
    const panels = useDetailPanelStore.getState()
    panels.setActiveViewerTab(tabId)
    panels.setDetailPanelVisible(true)
  })
  await settle()
  expect(capture).toHaveBeenCalledTimes(2)
  act(() => useDetailPanelStore.getState().closeTab(threadId, tabId))
  expect(screen.getByRole('button', { name: /^Open Garden planner/ })).toBeTruthy()
  expect([...useServerPreviewStore.getState().snapshots.values()]).toMatchObject([{ picture: 'data:image/png;base64,BBBB' }])
})

it('waits for page load and retries a missed first frame during the turn', async () => {
  const tabId = openTab()
  const panels = useDetailPanelStore.getState()
  panels.updateBrowserTab(threadId, tabId, { loading: true })
  render(response('running', [started]))
  await settle()
  expect(capture).not.toHaveBeenCalled()

  capture.mockRejectedValueOnce(new Error('Not painted yet'))
  act(() => panels.updateBrowserTab(threadId, tabId, { loading: false }))
  await settle()
  expect([...useServerPreviewStore.getState().snapshots.values()]).toMatchObject([{ picture, final: false }])
})

it('cancels retries away from the conversation view and resumes when returning', async () => {
  openTab(false)
  capture.mockRejectedValueOnce(new Error('Not painted yet'))
  render(response('running', [started]))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  await act(async () => { await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce()) })
  act(() => useUIStore.setState({ activeMainView: 'agents' }))
  await settle()
  expect(capture).toHaveBeenCalledOnce()
  expect(useServerPreviewStore.getState().snapshots.size).toBe(0)
  act(() => useUIStore.setState({ activeMainView: 'conversation' }))
  await settle()
  expect([...useServerPreviewStore.getState().snapshots.values()]).toMatchObject([{ picture, final: false }])
})

it('never pictures a suspended tab or a server that already stopped', async () => {
  const tabId = openTab(false)
  useDetailPanelStore.getState().updateBrowserTab(threadId, tabId, { suspended: true })
  const view = render(response('completed', [started]))
  await settle()
  view.unmount()
  useDetailPanelStore.getState().updateBrowserTab(threadId, tabId, { suspended: false })
  servers = [{ ...running, status: 'stopped' }]
  render(response('completed', [started]))
  await settle()
  expect(capture).not.toHaveBeenCalled()
})

it('reopens the server tab and stops the running server', async () => {
  const tabId = openTab()
  act(() => useDetailPanelStore.getState().setDetailPanelVisible(false))
  render(response('running', [started]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  expect(useDetailPanelStore.getState().getPanel(threadId)).toMatchObject({
    tabs: [{ id: tabId }], activeDetailTab: { kind: 'viewer', id: tabId }, detailPanelPreferredVisible: true
  })
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Stop server' }))
  expect(stop).toHaveBeenCalledWith('web-1')
})
