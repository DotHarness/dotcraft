import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode, type Ref } from 'react'
import type { IslandTheme } from './index.js'

const LINE_HEIGHT = 44
const CARD_WIDTH = 440
const MORPH_MS = 360

export interface IslandBodyContent {
  key: string
  node: ReactNode
}

export interface IslandProps extends HTMLAttributes<HTMLDivElement> {
  theme?: IslandTheme
  reduceMotion?: boolean
  /** Opens the island into a card with this content under its line. */
  body?: IslandBodyContent | null
  leaving?: boolean
  ref?: Ref<HTMLDivElement>
}

export function Island({ theme = 'dark', reduceMotion = false, body = null, leaving = false, className, ref, onPointerEnter, onPointerLeave, children, ...rest }: IslandProps) {
  const content = useRef<HTMLDivElement | null>(null)
  const below = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState<number | null>(null)
  const [bodyHeight, setBodyHeight] = useState(0)
  const [hovered, setHovered] = useState(false)
  const open = body !== null

  // Under the pointer the island only grows, so a control never moves out from under it.
  useLayoutEffect(() => {
    const line = content.current
    const card = below.current
    if (!line || !card) return undefined
    const measure = () => {
      const next = line.offsetWidth
      setWidth((value) => (hovered && value !== null ? Math.max(value, next) : next))
      setBodyHeight(card.offsetHeight)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(line)
    observer.observe(card)
    return () => observer.disconnect()
  }, [hovered])

  const size = {
    height: LINE_HEIGHT + (open ? bodyHeight : 0),
    ...(width === null ? null : { width: open ? Math.max(CARD_WIDTH, width) : width }),
  }

  return (
    <div
      {...rest}
      ref={ref}
      className={className ? `dci-island ${className}` : 'dci-island'}
      data-theme={theme}
      data-reduce-motion={reduceMotion ? 'on' : 'off'}
      data-leaving={leaving || undefined}
      style={{ ...rest.style, ...size }}
      onPointerEnter={(event) => { setHovered(true); onPointerEnter?.(event) }}
      onPointerLeave={(event) => { setHovered(false); onPointerLeave?.(event) }}
    >
      <div ref={content} className="dci-island__content">{children}</div>
      <div ref={below}><IslandBody body={body} /></div>
    </div>
  )
}

function IslandBody({ body }: { body: IslandBodyContent | null }) {
  const last = useRef(body)
  const [mounted, setMounted] = useState(body !== null)
  const open = body !== null
  if (body) last.current = body
  if (open && !mounted) setMounted(true)
  useEffect(() => {
    if (open) return undefined
    const timer = setTimeout(() => setMounted(false), MORPH_MS)
    return () => clearTimeout(timer)
  }, [open])
  const shown = body ?? (mounted ? last.current : null)
  if (!shown) return null
  return (
    <div className="dci-body" key={shown.key} data-leaving={open ? undefined : ''} inert={!open}>
      {shown.node}
    </div>
  )
}
