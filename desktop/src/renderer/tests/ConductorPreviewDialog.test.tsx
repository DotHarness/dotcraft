import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ConductorPreviewDialog } from '../components/conductor/ConductorPreviewDialog'
import '../components/detail/viewers/ImageViewer'
import { registerComposerSend } from '../components/conversation/composerSend'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useComposerContextStore } from '../stores/composerContextStore'
import { useConductorPreviewStore } from '../stores/conductorPreviewStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useSideChatStore, type SideChat } from '../stores/sideChatStore'
import { useUIStore } from '../stores/uiStore'
import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { installDesktopApiMock } from './desktopApiMock'

vi.mock('../components/conversation/InputComposer', () => ({ InputComposer: () => null }))
vi.mock('../components/conversation/VoiceInputControl', () => ({ VoiceInputControl: () => null }))
vi.mock('../components/conversation/OpenTargetButton', () => ({ OpenTargetButton: () => null }))

const chat: SideChat = {
  key: 'followed-key', parentThreadId: 'conductor', threadId: 'followed-thread', tabId: '', label: 'Draw the hero',
  followed: { projectId: 'sample' }, identityWorkspacePath: '/sample', cwd: undefined, executionWorkspaceOverride: undefined,
  createdAt: '2026-12-06T10:00:00Z', status: 'ready', turns: [], live: null, contextUsage: null, unread: false,
  interruptingTurnId: null, pendingApprovals: [], pendingUserInput: null
}

beforeEach(() => {
  installDesktopApiMock({
    platform: 'win32',
    titleBarOverlayHeight: 36,
    settings: { get: async () => ({ locale: 'en' }) },
    workspace: { viewer: {
      authorizeFile: async ({ absolutePath }) => ({ absolutePath }),
      classify: async () => ({ contentClass: 'image', mime: 'image/png', sizeBytes: 1024, mtimeMs: 1 }),
      watchText: async () => () => undefined
    } }
  })
  useUIStore.setState({ activeMainView: 'conversation' })
  useDetailPanelStore.setState({ byThread: new Map(), currentThreadId: 'conductor' })
  useSideChatStore.setState({ chats: new Map([[chat.key, chat]]), watchFollowed: async () => true, unwatchFollowed: () => undefined })
})

it('sends a comment on an image to the chat that made it, not to the conductor', async () => {
  const send = vi.fn()
  const unregister = registerComposerSend(chat.key, send)
  useConductorPreviewStore.getState().open({
    parentThreadId: 'conductor',
    chat: { threadId: 'followed-thread', projectId: 'sample', workspacePath: '/sample', title: chat.label, createdAt: chat.createdAt },
    page: { kind: 'file', path: '/sample/hero.png' }
  })
  render(<LocaleProvider><ConductorPreviewDialog /></LocaleProvider>)
  fireEvent.load(await screen.findByAltText('hero.png'))

  fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
  fireEvent.keyDown(await screen.findByRole('button', { name: 'Comment on hero.png' }), { key: 'Enter' })
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'Lighter sky' } })
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })

  expect(useComposerContextStore.getState().getContexts(chat.key)).toMatchObject([
    { path: '/sample/hero.png', targetKind: 'point', location: { x: 50, y: 50 }, comment: 'Lighter sky' }
  ])
  expect(useComposerContextStore.getState().getContexts('conductor')).toEqual([])
  expect(send).toHaveBeenCalledOnce()
  unregister()
  act(() => useConductorPreviewStore.getState().close())
})

const followed = { threadId: 'followed-thread', projectId: 'sample', workspacePath: '/sample', title: chat.label, createdAt: chat.createdAt }
const projectKey = normalizeWorkspaceProjectKey('sample')

function mockChatBrowser() {
  const browser = {
    create: vi.fn(async ({ tabId, initialUrl }: { tabId: string; initialUrl?: string }) => ({
      tabId, browserStorageId: `storage-${tabId}`, suspended: false, currentUrl: initialUrl ?? '', title: '', canGoBack: false, canGoForward: false, loading: false
    })),
    setVisible: vi.fn(async () => undefined),
    setBounds: vi.fn(async () => undefined),
    setActive: vi.fn(async () => undefined),
    destroy: vi.fn(async () => undefined),
    capture: vi.fn(async () => 'data:image/png;base64,'),
    cancelSelection: vi.fn(async () => undefined),
    downloads: async () => [],
    enableFeedback: async () => ({ find: { open: false, query: '', current: 0, total: 0 }, zoomPercent: 100, device: {} }),
    onFeedback: () => () => undefined,
    onEvent: () => () => undefined
  }
  installDesktopApiMock({ platform: 'win32', titleBarOverlayHeight: 36, settings: { get: async () => ({ locale: 'en' }) }, workspace: { viewer: { browser } } } as never)
  return browser
}

function chatTabs() {
  return useDetailPanelStore.getState().getPanel('followed-thread', projectKey).tabs
}

it('shows the chat\'s own browser tab on the server and leaves it open when the dialog closes', async () => {
  const browser = mockChatBrowser()
  const store = useDetailPanelStore.getState()
  store.openBrowser({ threadId: 'followed-thread', projectKey, tabId: 'docs', initialUrl: 'https://example.com/docs', initialLabel: 'Docs', activate: false })
  store.openBrowser({ threadId: 'followed-thread', projectKey, tabId: 'search', initialUrl: 'http://localhost:4173/search?q=lumen', initialLabel: 'Search', activate: false })
  useConductorPreviewStore.getState().open({ parentThreadId: 'conductor', chat: followed, page: { kind: 'server', url: 'http://localhost:4173/', name: 'search' } })
  render(<LocaleProvider><ConductorPreviewDialog /></LocaleProvider>)

  await waitFor(() => expect(browser.create).toHaveBeenCalledWith(expect.objectContaining({
    tabId: 'search', threadId: 'followed-thread', projectKey, initialUrl: 'http://localhost:4173/search?q=lumen'
  })))
  expect(screen.getAllByRole('tab').map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true'])
  expect(chatTabs().map((tab) => tab.id)).toEqual(['docs', 'search'])

  act(() => useConductorPreviewStore.getState().close())
  expect(browser.setVisible).toHaveBeenLastCalledWith({ tabId: 'search', visible: false })
  expect(browser.destroy).not.toHaveBeenCalled()
  expect(chatTabs().map((tab) => tab.id)).toEqual(['docs', 'search'])
})

it('opens the server in a new tab of the chat\'s browser when no tab shows it', async () => {
  const browser = mockChatBrowser()
  useConductorPreviewStore.getState().open({ parentThreadId: 'conductor', chat: followed, page: { kind: 'server', url: 'http://localhost:4173/', name: 'search' } })
  render(<LocaleProvider><ConductorPreviewDialog /></LocaleProvider>)

  await waitFor(() => expect(chatTabs()).toMatchObject([{ kind: 'browser', currentUrl: 'http://localhost:4173/' }]))
  const [tab] = chatTabs()
  await waitFor(() => expect(browser.create).toHaveBeenCalledWith(expect.objectContaining({
    tabId: tab.id, threadId: 'followed-thread', projectKey, initialUrl: 'http://localhost:4173/'
  })))
  act(() => useConductorPreviewStore.getState().close())
})
