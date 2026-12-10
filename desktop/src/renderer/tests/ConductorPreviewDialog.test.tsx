import { act, fireEvent, render, screen } from '@testing-library/react'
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

  fireEvent.keyDown(screen.getByRole('button', { name: 'Comment on hero.png' }), { key: 'Enter' })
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
