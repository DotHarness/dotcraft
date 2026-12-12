import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
    expect(screen.getByText('Check loading states')).toBeInTheDocument()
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

  it('shows inline image thumbnails and full hover preview popover for multi-line messages', () => {
    vi.useFakeTimers()
    const longMultiline = [
      'First line explaining the root cause in detail with more than ninety characters so nothing is clipped off.',
      'Second line listing the follow-up verification steps.'
    ].join('\n')

    render(
      <LocaleProvider>
        <QueuedInputDock
          queuedInputs={[
            makeQueued({
              id: 'q-img',
              displayText: longMultiline,
              nativeInputParts: [
                { type: 'image', url: TINY_PNG_DATA_URL },
                { type: 'text', text: longMultiline }
              ]
            })
          ]}
          onQueueSteer={vi.fn()}
          onQueueRemove={vi.fn()}
        />
      </LocaleProvider>
    )

    expect(screen.getByAltText('Image attachment')).toHaveAttribute('src', TINY_PNG_DATA_URL)

    const label = screen.getByText(longMultiline.replace(/\s+/g, ' ').trim())
    fireEvent.mouseEnter(label)
    act(() => {
      vi.advanceTimersByTime(500)
    })

    const dialog = screen.getByRole('dialog', { name: 'Queued message preview' })
    expect(dialog).toHaveTextContent('First line explaining the root cause')
    expect(dialog).toHaveTextContent('Second line listing the follow-up verification steps.')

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

  it('resolves localImage attachments into inline thumbnails', async () => {
    render(
      <LocaleProvider>
        <QueuedInputDock
          queuedInputs={[
            makeQueued({
              id: 'q-local-img',
              displayText: 'Inspect this screenshot',
              nativeInputParts: [
                { type: 'localImage', path: '/tmp/shot.png', mimeType: 'image/png', fileName: 'shot.png' },
                { type: 'text', text: 'Inspect this screenshot' }
              ]
            })
          ]}
        />
      </LocaleProvider>
    )

    await waitFor(() => {
      expect(screen.getByAltText('Image attachment')).toHaveAttribute('src', TINY_PNG_DATA_URL)
    })
  })
})
