import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notifyComposerSubmit } from '../components/conversation/composerSend'
import { ConversationFilesContext, type ConversationFiles } from '../components/conversation/conversationFiles'
import { ImageLightbox } from '../components/conversation/ImageLightbox'
import { ComposerDock, ComposerDockProvider } from '../components/conversation/imagePreview/composerDock'
import { ViewerTab } from '../components/detail/ViewerTab'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useLineCommentDraftStore } from '../stores/lineCommentDraftStore'

const IMAGE = { key: 'chart', src: 'data:image/png;base64,AA==', title: 'Chart', revealPath: 'C:\\work\\chart.png' }
const SCREENSHOT = { key: 'tool-image-0', src: IMAGE.src, title: 'Chart' }
const openFile = vi.fn()
const saveImageToTemp = vi.fn()
const dialogFiles: ConversationFiles = { workspacePath: 'C:\\work', open: openFile, openImage: vi.fn() }

function Chat({ image, files }: { image: typeof SCREENSHOT; files: ConversationFiles | null }) {
  const [open, setOpen] = useState(false)
  return (
    <LocaleProvider>
      <ConversationFilesContext.Provider value={files}>
        <ComposerDockProvider threadId="thread" workspacePath="C:\work" remoteWorkspace={false}>
          <main data-testid="chat">
            <button onClick={() => setOpen(true)}>Open</button>
            <ComposerDock><textarea aria-label="Message" /></ComposerDock>
          </main>
          {open && <ImageLightbox images={[image]} initialIndex={0} onClose={() => setOpen(false)} />}
        </ComposerDockProvider>
      </ConversationFilesContext.Provider>
    </LocaleProvider>
  )
}

function openPreview(shown: typeof SCREENSHOT = IMAGE, files: ConversationFiles | null = dialogFiles): HTMLElement {
  render(<Chat image={shown} files={files} />)
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Draft' } })
  fireEvent.click(screen.getByText('Open'))
  const image = screen.getByAltText('Chart')
  fireEvent.load(image)
  return screen.getByRole('dialog')
}

function expectComposerBack(): void {
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByTestId('chat').contains(screen.getByLabelText('Message'))).toBe(true)
  expect(screen.getByLabelText<HTMLTextAreaElement>('Message').value).toBe('Draft')
}

describe('image preview with a chat composer', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        platform: 'win32',
        titleBarOverlayRightReserve: 0,
        settings: { get: vi.fn().mockResolvedValue({ locale: 'en' }), set: vi.fn() },
        shell: { listOpenTargets: vi.fn().mockResolvedValue([]) },
        workspace: { saveImageToTemp }
      }
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('borrows the live composer and returns it with its draft', () => {
    const preview = openPreview()
    expect(preview.contains(screen.getByLabelText('Message'))).toBe(true)
    fireEvent.keyDown(preview, { key: 'Escape' })
    expectComposerBack()
  })

  it('leaves commenting before it closes', async () => {
    const preview = openPreview()
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Comment' }).getAttribute('aria-pressed')).toBe('true'))
    fireEvent.keyDown(preview, { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'Comment' }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.keyDown(preview, { key: 'Escape' })
    expectComposerBack()
  })

  it('closes when the composer sends', () => {
    openPreview()
    act(() => notifyComposerSubmit('other'))
    expect(screen.queryByRole('dialog')).not.toBeNull()
    act(() => notifyComposerSubmit('thread'))
    expectComposerBack()
  })

  it('opens the file before the preview goes away', async () => {
    openPreview()
    openFile.mockImplementation(() => expect(screen.queryByRole('dialog')).not.toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'View in side panel' }))
    await waitFor(expectComposerBack)
    expect(openFile).toHaveBeenCalledWith({ absolutePath: IMAGE.revealPath })
  })

  it('opens an image without a file in the panel and saves it only when commenting starts', async () => {
    useDetailPanelStore.setState({ currentThreadId: 'thread', currentWorkspacePath: 'C:\\work' })
    saveImageToTemp.mockResolvedValue({ path: 'C:\\work\\saved.png' })
    openPreview(SCREENSHOT, null)
    fireEvent.click(screen.getByRole('button', { name: 'View in side panel' }))
    await waitFor(expectComposerBack)
    const [tab] = useDetailPanelStore.getState().getThreadState('thread').tabs
    expect(tab).toMatchObject({ kind: 'image', image: SCREENSHOT })
    expect(saveImageToTemp).not.toHaveBeenCalled()

    render(<LocaleProvider><ViewerTab tabId={tab.id} /></LocaleProvider>)
    fireEvent.load(screen.getByAltText('Chart'))
    expect(screen.queryByRole('button', { name: /^Comment on/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    const surface = await screen.findByRole('button', { name: 'Comment on saved.png' })
    fireEvent.keyDown(surface, { key: 'Enter' })
    expect(useLineCommentDraftStore.getState().getDrafts('thread')).toMatchObject([{ path: 'C:\\work\\saved.png' }])
    expect(saveImageToTemp).toHaveBeenCalledOnce()
    fireEvent.keyDown(surface, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: /^Comment on/ })).toBeNull()
  })
})
