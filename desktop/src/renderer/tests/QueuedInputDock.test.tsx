import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueuedInputDock } from '../components/conversation/QueuedInputDock'
import { LocaleProvider } from '../contexts/LocaleContext'
import type { QueuedTurnInput } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function makeQueued(overrides: Partial<QueuedTurnInput> & { id: string }): QueuedTurnInput {
  return {
    threadId: 'thread-1',
    displayText: 'Follow-up message',
    status: 'queued',
    createdAt: '2026-07-27T08:12:00.000Z',
    ...overrides
  }
}

describe('QueuedInputDock', () => {
  beforeEach(() => {
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) as never, set: vi.fn().mockResolvedValue(undefined) },
      workspace: {
        readImageAsDataUrl: vi.fn().mockResolvedValue({ dataUrl: TINY_PNG_DATA_URL })
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    cleanup()
  })

  it('omits the reorder handle for a single queued item', () => {
    render(
      <LocaleProvider>
        <QueuedInputDock
          queuedInputs={[makeQueued({ id: 'q-1', displayText: 'Check loading states' })]}
          onQueueSteer={vi.fn()}
          onQueueRemove={vi.fn()}
          onQueueReorder={vi.fn()}
        />
      </LocaleProvider>
    )

    expect(screen.queryByRole('button', { name: 'Reorder queued message' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Steer' })).toBeEnabled()
  })

  it('invokes resume from the paused queue banner', () => {
    const onResume = vi.fn()
    render(
      <LocaleProvider>
        <QueuedInputDock
          queuedInputs={[makeQueued({ id: 'q-1', displayText: 'Continue after interrupt' })]}
          paused
          onQueueResume={onResume}
        />
      </LocaleProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(onResume).toHaveBeenCalledTimes(1)
  })

  it('keeps images in the row and only the full message text in the hover preview', () => {
    vi.useFakeTimers()
    const text = 'Compare the screenshots.\nCheck the second one.'
    const item = makeQueued({
      id: 'q-img',
      displayText: text,
      nativeInputParts: [{ type: 'image', url: TINY_PNG_DATA_URL }, { type: 'text', text }]
    })
    render(
      <LocaleProvider loadSettings={false}>
        <QueuedInputDock queuedInputs={[item]} />
      </LocaleProvider>
    )

    const label = screen.getByText(/Compare the screenshots/)
    fireEvent.mouseEnter(label)
    act(() => { vi.advanceTimersByTime(500) })

    const dialog = screen.getByRole('dialog', { name: 'Queued message preview' })
    expect(dialog.textContent).toBe(text)
    expect(screen.getByRole('button', { name: 'View attached image 1' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('img')).toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Queued message preview' })).not.toBeInTheDocument()
  })

  it('reorders multiple queued items with keyboard arrows', () => {
    const onReorder = vi.fn()
    render(
      <LocaleProvider>
        <QueuedInputDock
          queuedInputs={[
            makeQueued({ id: 'q-1', displayText: 'First item' }),
            makeQueued({ id: 'q-2', displayText: 'Second item' })
          ]}
          onQueueReorder={onReorder}
        />
      </LocaleProvider>
    )

    const handles = screen.getAllByRole('button', { name: 'Reorder queued message' })
    fireEvent.keyDown(handles[0], { key: 'ArrowDown' })
    expect(onReorder).toHaveBeenCalledWith(['q-2', 'q-1'])
  })

  it('copies the selected local attachment and suppresses the text preview while its menu is open', async () => {
    const write = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', class {
      constructor(readonly data: Record<string, Blob>) {}
    })
    const item = makeQueued({
      id: 'q-local-img',
      displayText: 'Compare these images.\nCheck the second one.',
      nativeInputParts: [
        { type: 'image', url: 'data:image/png;base64,QQ==' },
        { type: 'localImage', path: 'shot.png', mimeType: 'image/png', fileName: 'shot.png' }
      ]
    })
    render(
      <LocaleProvider loadSettings={false}>
        <QueuedInputDock queuedInputs={[item]} />
      </LocaleProvider>
    )

    const second = await screen.findByRole('button', { name: 'View attached image 2' })
    fireEvent.contextMenu(second)
    const copy = screen.getByRole('menuitem', { name: 'Copy image' })
    vi.useFakeTimers()
    fireEvent.mouseEnter(screen.getByText(/Compare these images/))
    act(() => { vi.advanceTimersByTime(500) })
    expect(screen.queryByRole('dialog')).toBeNull()
    vi.useRealTimers()

    fireEvent.click(copy)
    await waitFor(() => expect(write).toHaveBeenCalledOnce())
    const [copied] = write.mock.calls[0][0]
    const bytes = await copied.data['image/png'].arrayBuffer()
    expect(btoa(String.fromCharCode(...new Uint8Array(bytes)))).toBe(TINY_PNG_DATA_URL.split(',')[1])
    expect(window.api.workspace.readImageAsDataUrl).toHaveBeenCalledOnce()
  })
})
