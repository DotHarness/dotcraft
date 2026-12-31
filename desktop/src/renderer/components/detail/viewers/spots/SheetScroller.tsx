import { useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ImageZoomPill, ViewerHeaderSlotContext } from '../ImageZoomPill'
import { clampZoom, useWheelZoom } from '../viewerZoom'
import styles from './spots.module.css'

const MARGIN = 48

export interface SheetSize {
  width: number
  height: number
}

export function SheetScroller({ size, paged = false, inset = 0, rail, tools, children }: {
  size: SheetSize | null
  paged?: boolean
  inset?: number
  rail?: false | ((scroller: RefObject<HTMLDivElement | null>) => ReactNode)
  tools?: ReactNode
  children: (scale: number, scroller: RefObject<HTMLDivElement | null>) => ReactNode
}): JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const headerSlot = useContext(ViewerHeaderSlotContext)
  const [available, setAvailable] = useState<SheetSize | null>(null)
  const [zoom, setZoom] = useState<number | null>(null)

  useLayoutEffect(() => {
    const element = scroller.current!
    const measure = (): void => setAvailable({ width: element.clientWidth - inset - MARGIN, height: element.clientHeight - MARGIN })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [inset])

  const fit = size && available
    ? clampZoom(Math.min(1, available.width / size.width, paged ? 1 : available.height / size.height))
    : 1
  const scale = zoom ?? fit
  const fitRef = useRef(fit)
  fitRef.current = fit
  const onZoom = useCallback((update: (value: number) => number) => setZoom((value) => clampZoom(update(value ?? fitRef.current))), [])
  useWheelZoom(scroller, onZoom)

  // Read before the commit: a smaller sheet clamps the scroll position.
  const { scrollTop = 0, scrollLeft = 0 } = scroller.current ?? {}
  const previous = useRef(scale)
  useLayoutEffect(() => {
    const element = scroller.current!
    const ratio = scale / previous.current
    previous.current = scale
    element.scrollTop = (scrollTop + element.clientHeight / 2) * ratio - element.clientHeight / 2
    element.scrollLeft = (scrollLeft + element.clientWidth / 2) * ratio - element.clientWidth / 2
  }, [scale])

  return (
    <div className={styles.viewer}>
      {headerSlot && size && createPortal(
        <ImageZoomPill percent={scale * 100} fit={zoom === null} onZoom={(percent) => setZoom(percent === null ? null : percent / 100)} />,
        headerSlot
      )}
      <div ref={scroller} className={styles.scroller} data-paged={paged || undefined} style={{ paddingLeft: inset }}>
        <div className={styles.stack}>{children(scale, scroller)}</div>
      </div>
      {rail && rail(scroller)}
      {tools && <div className={styles.footer} style={{ marginLeft: inset }}>{tools}</div>}
    </div>
  )
}
