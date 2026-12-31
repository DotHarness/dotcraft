import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from 'react'
import type { FileAnnotationContext } from '../../../../../shared/composerContext'
import type { FileRevealRequest } from '../../../../../shared/viewer/types'
import { useT } from '../../../../contexts/LocaleContext'
import { useLineCommentDraftStore } from '../../../../stores/lineCommentDraftStore'
import { basename } from '../../../../utils/path'
import { PreviewCommentAction, PreviewCommentCard, PreviewCommentMarker, useFileAnnotations } from '../PreviewComments'
import { around, passageAnnotation, spotAnnotation, spotBetween, spotOf, type Passage, type Spot } from './spotTarget'
import styles from './spots.module.css'

const DRAG_PX = 5
const CARD_WIDTH = 340
const CARD_EDGE = 12
const CARD_GAP = 12
const ACTION_WIDTH = 120
const REVEAL_MARGIN = 80
// Fixed, so focusing the comment field does not scroll the page to an unplaced card.
const UNPLACED: CSSProperties = { position: 'fixed', top: 0, left: 0, opacity: 0, width: CARD_WIDTH }
const ORIGIN = { top: 0, left: 0, width: 0, height: 0 }

interface SpotLayerProps {
  path: string
  page?: number
  scroller: RefObject<HTMLDivElement | null>
  commenting: boolean
  passage?: Passage | null
  reveal: FileRevealRequest | null
  onRevealed: (revision: number) => void
}

export function SpotLayer({ path, page, scroller, commenting, passage, reveal, onRevealed }: SpotLayerProps): JSX.Element | null {
  const t = useT()
  const layer = useRef<HTMLDivElement>(null)
  const { threadId, saved, drafts, start } = useFileAnnotations(path)
  const [openId, setOpenId] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<FileAnnotationContext['location'] | null>(null)
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null)
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null)
  const here = ({ location }: FileAnnotationContext): boolean => location.page === page
  const markers = saved.filter(here)
  const cards = [...drafts, ...markers.filter(({ id }) => id === openId)].filter(here)

  const point = ({ clientX, clientY }: { clientX: number; clientY: number }): { x: number; y: number } => {
    const rect = layer.current!.getBoundingClientRect()
    const within = (value: number): number => Math.min(100, Math.max(0, value * 100))
    return { x: within((clientX - rect.left) / rect.width), y: within((clientY - rect.top) / rect.height) }
  }

  const open = (annotation: Parameters<typeof start>[0]): void => {
    for (const draft of drafts) if (!draft.comment.trim()) useLineCommentDraftStore.getState().close(threadId!, draft.id)
    setRevealed(null)
    setOpenId(start(annotation))
  }
  const comment = (spot: Spot): void => open(spotAnnotation(spot, page))

  const finish = (event: PointerEvent<HTMLDivElement>): void => {
    if (!origin) return
    const rect = layer.current!.getBoundingClientRect()
    const spot = spotBetween(origin, point(event))
    const dragged = spot.width * rect.width > DRAG_PX * 100 || spot.height * rect.height > DRAG_PX * 100
    setOrigin(null)
    if (!dragged && markers.some(({ id }) => id === openId)) setOpenId(null)
    else comment(dragged ? spot : spotBetween(origin, origin))
  }

  const markersRef = useRef(markers)
  markersRef.current = markers
  useEffect(() => {
    if (!reveal || reveal.location.page !== page) return
    const spot = spotOf(reveal.location)
    const view = scroller.current!
    const rect = layer.current?.getBoundingClientRect()
    if (rect) {
      const frame = view.getBoundingClientRect()
      view.scrollBy({
        left: rect.left + spot.x / 100 * rect.width - frame.left - REVEAL_MARGIN,
        top: rect.top + spot.y / 100 * rect.height - frame.top - REVEAL_MARGIN
      })
    }
    setRevealed(reveal.location)
    setOpenId(markersRef.current.find(({ location }) => {
      const own = spotOf(location)
      return own.x === spot.x && own.y === spot.y && own.width === spot.width && own.height === spot.height
    })?.id ?? null)
    onRevealed(reveal.revision)
  }, [onRevealed, page, reveal, scroller])

  if (!threadId) return null
  const aim = commenting && !origin && cards.length === 0 ? pointer : null
  const dragging = origin && pointer ? spotBetween(origin, pointer) : null
  const quoted = passage && !commenting ? around(passage.lines) : null
  return (
    <div ref={layer} className={styles.layer} data-commenting={cards.length > 0 || undefined}>
      <div
        className={styles.surface}
        data-aiming={aim ? '' : undefined}
        hidden={!commenting}
        role="button"
        tabIndex={0}
        aria-label={page ? t('viewer.comment.page', { file: basename(path), page }) : t('viewer.comment.file', { file: basename(path) })}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          setRevealed(null)
          setOrigin(point(event))
        }}
        onPointerMove={(event) => setPointer(point(event))}
        onPointerLeave={() => setPointer(null)}
        onPointerCancel={() => setOrigin(null)}
        onPointerUp={finish}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          comment({ x: 50, y: 50, width: 0, height: 0 })
        }}
      />
      {dragging ? <Outline spot={dragging} /> : null}
      {revealed && cards.length === 0 ? <Place location={revealed} /> : null}
      {aim ? <Outline spot={{ ...aim, width: 0, height: 0 }} /> : null}
      {cards.map((annotation) => <Place key={annotation.id} location={annotation.location} />)}
      {markers.filter(({ id }) => id !== openId).map((annotation) => {
        const spot = spotOf(annotation.location)
        return (
          <span key={annotation.id}>
            {spot.width ? <Place location={annotation.location} /> : null}
            <span className={styles.marker} style={{ left: `${spot.x + spot.width}%`, top: `${spot.y}%` }}>
              <PreviewCommentMarker box={ORIGIN} annotation={annotation} onOpen={() => setOpenId(annotation.id)} />
            </span>
          </span>
        )
      })}
      {quoted ? (
        <span className={styles.action} style={{ left: `min(${quoted.x}%, 100% - ${ACTION_WIDTH}px)`, top: `${quoted.y + quoted.height}%` }}>
          <PreviewCommentAction
            box={ORIGIN}
            onComment={() => {
              document.getSelection()?.removeAllRanges()
              open(passageAnnotation(passage!))
            }}
          />
        </span>
      ) : null}
      {cards.map((annotation) => (
        <SpotCard key={annotation.id} spot={spotOf(annotation.location)} layer={layer} scroller={scroller}>
          <PreviewCommentCard
            box={ORIGIN}
            threadId={threadId}
            annotation={annotation}
            saved={markers.some(({ id }) => id === annotation.id)}
            onClose={() => setOpenId(null)}
          />
        </SpotCard>
      ))}
    </div>
  )
}

function Place({ location }: { location: FileAnnotationContext['location'] }): JSX.Element {
  if (!location.lines) return <Outline spot={spotOf(location)} />
  return (
    <>
      {location.lines.map(({ x, y, width, height }) => (
        <span key={`${x} ${y}`} className={styles.quote} style={{ left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%` }} />
      ))}
    </>
  )
}

function Outline({ spot: { x, y, width, height } }: { spot: Spot }): JSX.Element {
  return (
    <span
      className={styles.outline}
      data-point={(!width && !height) || undefined}
      style={{ left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%` }}
    />
  )
}

function SpotCard({ spot: { x, y, width, height }, layer, scroller, children }: {
  spot: Spot
  layer: RefObject<HTMLDivElement | null>
  scroller: RefObject<HTMLDivElement | null>
  children: ReactNode
}): JSX.Element {
  const card = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>(UNPLACED)
  useLayoutEffect(() => {
    const sheet = layer.current!
    const view = scroller.current!
    const position = (): void => {
      const rect = sheet.getBoundingClientRect()
      const frame = view.getBoundingClientRect()
      const inset = parseFloat(getComputedStyle(view).paddingLeft)
      const cardWidth = Math.min(CARD_WIDTH, view.clientWidth - inset - 2 * CARD_EDGE)
      const cardHeight = card.current!.offsetHeight
      const left = Math.max(frame.left + inset + CARD_EDGE, Math.min(rect.left + x / 100 * rect.width, frame.right - cardWidth - CARD_EDGE))
      const below = rect.top + (y + height) / 100 * rect.height + CARD_GAP
      const above = rect.top + y / 100 * rect.height - CARD_GAP - cardHeight
      const last = frame.bottom - cardHeight - CARD_EDGE
      const top = below <= last ? below : above >= frame.top + CARD_EDGE ? above : last
      setPlace({ left: left - rect.left, top: top - rect.top, width: cardWidth })
    }
    position()
    const observer = new ResizeObserver(position)
    for (const element of [sheet, view, card.current!]) observer.observe(element)
    return () => observer.disconnect()
  }, [height, layer, scroller, width, x, y])
  return <div ref={card} className={styles.card} style={place}>{children}</div>
}
