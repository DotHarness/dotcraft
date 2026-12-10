import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react'
import { useT } from '../../../../contexts/LocaleContext'
import { IconButton } from '../../../ui/IconButton'
import { ViewerZoomControl } from '../ViewerZoomControl'
import { clampZoom, useWheelZoom } from '../viewerZoom'
import styles from './spots.module.css'

const STEP = 1.25
const MARGIN = 48

export interface SheetSize {
  width: number
  height: number
}

export function SheetScroller({ size, paged = false, info, onScroll, children }: {
  size: SheetSize | null
  paged?: boolean
  info: ReactNode
  onScroll?: (scroller: HTMLDivElement) => void
  children: (scale: number, scroller: RefObject<HTMLDivElement | null>) => ReactNode
}): JSX.Element {
  const t = useT()
  const scroller = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState<SheetSize | null>(null)
  const [zoom, setZoom] = useState<number | null>(null)

  useLayoutEffect(() => {
    const element = scroller.current!
    const measure = (): void => setAvailable({ width: element.clientWidth - MARGIN, height: element.clientHeight - MARGIN })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const fit = size && available
    ? clampZoom(Math.min(1, available.width / size.width, paged ? 1 : available.height / size.height))
    : 1
  const scale = zoom ?? fit
  const fitRef = useRef(fit)
  fitRef.current = fit
  const onZoom = useCallback((update: (value: number) => number) => setZoom((value) => clampZoom(update(value ?? fitRef.current))), [])
  useWheelZoom(scroller, onZoom)

  const previous = useRef(scale)
  useLayoutEffect(() => {
    const element = scroller.current!
    const ratio = scale / previous.current
    previous.current = scale
    element.scrollTop = (element.scrollTop + element.clientHeight / 2) * ratio - element.clientHeight / 2
    element.scrollLeft = (element.scrollLeft + element.clientWidth / 2) * ratio - element.clientWidth / 2
  }, [scale])

  return (
    <div className={styles.viewer}>
      <div className={styles.toolbar}>
        <IconButton size={24} radius={6} label={t('viewer.zoomOut')} tooltipLabel={t('viewer.zoomOut')} tooltipPlacement="bottom" onClick={() => onZoom((value) => value / STEP)} icon={<ZoomOut size={14} aria-hidden />} />
        <ViewerZoomControl zoom={scale} onZoom={setZoom} onFit={() => setZoom(null)} />
        <IconButton size={24} radius={6} label={t('viewer.zoomIn')} tooltipLabel={t('viewer.zoomIn')} tooltipPlacement="bottom" onClick={() => onZoom((value) => value * STEP)} icon={<ZoomIn size={14} aria-hidden />} />
        <IconButton size={24} radius={6} label={t('viewer.zoomFit')} tooltipLabel={t('viewer.zoomFit')} tooltipPlacement="bottom" onClick={() => setZoom(null)} icon={<Maximize2 size={14} aria-hidden />} />
        <span className={styles.info}>{info}</span>
      </div>
      <div ref={scroller} className={styles.scroller} onScroll={onScroll && ((event) => onScroll(event.currentTarget))}>
        <div className={styles.stack}>{children(scale, scroller)}</div>
      </div>
    </div>
  )
}
