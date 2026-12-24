import type { DesktopPluginThreadSurfaceContext } from '@dotcraft/plugin'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type JSX, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { SummaryPanel } from './SummaryPanel'
import { desktopSummaryServices, type SummaryServices } from './summaryServices'

const POPOVER_WIDTH = 300
const POPOVER_GAP = 6
const VIEWPORT_INSET = 8
const EXIT_MS = 300

interface PopoverPosition {
  top: number
  right: number
  width: number
  maxHeight: number
  paneRoom: number
}

function positionFor(anchor: HTMLElement): PopoverPosition {
  const rect = anchor.getBoundingClientRect()
  const paneRight = anchor.parentElement?.getBoundingClientRect().right ?? window.innerWidth
  const top = rect.bottom + POPOVER_GAP
  const right = Math.max(VIEWPORT_INSET, window.innerWidth - rect.right)
  return {
    top,
    right,
    width: Math.min(POPOVER_WIDTH, window.innerWidth - VIEWPORT_INSET * 2),
    maxHeight: Math.max(0, window.innerHeight - top - 12),
    paneRoom: Math.max(0, paneRight - (window.innerWidth - right))
  }
}

export function SummaryPopover({
  shown,
  onClose,
  anchorRef,
  label,
  context,
  services = desktopSummaryServices
}: {
  shown: boolean
  onClose: () => void
  anchorRef: RefObject<HTMLElement | null>
  label: string
  context: Pick<DesktopPluginThreadSurfaceContext, 'threadId' | 'workspacePath' | 'busy'>
  services?: SummaryServices
}): JSX.Element | null {
  // React capture also sees presses in the Summary's portaled menus and hover cards.
  const insidePresses = useRef(new WeakSet<Event>())
  const [position, setPosition] = useState<PopoverPosition | null>(null)
  const [renderedThreadId, setRenderedThreadId] = useState<string | null>(null)
  if (shown && renderedThreadId !== context.threadId) setRenderedThreadId(context.threadId)

  useLayoutEffect(() => {
    if (!shown) return
    const anchor = anchorRef.current
    if (!anchor) return
    const place = (): void => setPosition(positionFor(anchor))
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [shown, anchorRef])

  useEffect(() => {
    if (!shown) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      onClose()
      anchorRef.current?.querySelector('button')?.focus()
    }
    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (insidePresses.current.has(event) || anchorRef.current?.contains(target)) return
      onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [shown, onClose, anchorRef])

  useEffect(() => {
    if (shown || renderedThreadId === null) return
    const timer = setTimeout(() => setRenderedThreadId(null), EXIT_MS)
    return () => clearTimeout(timer)
  }, [shown, renderedThreadId])

  if (renderedThreadId !== context.threadId || !position) return null
  const { maxHeight, paneRoom, ...frame } = position

  return createPortal(
    <div
      className="conversation-summary-popover-frame"
      data-leaving={!shown || undefined}
      style={{ ...frame, '--summary-pane-room': `${paneRoom}px` } as CSSProperties}
    >
      <div
        onPointerDownCapture={(event) => insidePresses.current.add(event.nativeEvent)}
        className="conversation-summary-popover"
        role="dialog"
        aria-label={label}
        aria-hidden={!shown || undefined}
        inert={!shown}
        style={{ maxHeight }}
      >
        <SummaryPanel
          key={context.threadId}
          services={services}
          threadId={context.threadId}
          workspacePath={context.workspacePath}
          busy={context.busy}
          variant="popover"
          onOpenSources={() => {
            // Skips the exit, which would slide over the tabs that just opened.
            setRenderedThreadId(null)
            onClose()
          }}
        />
      </div>
    </div>,
    document.body
  )
}
