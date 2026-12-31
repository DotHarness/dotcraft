import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from 'react'
import { flushSync } from 'react-dom'
import { pinchImageZoom, wheelImageZoom } from './imageZoom'

const STAGE_PADDING = 16

interface Size {
  width: number
  height: number
}

interface ClientPoint {
  clientX: number
  clientY: number
}

interface ImageStage {
  scrollRef: RefObject<HTMLDivElement | null>
  sheetRef: RefObject<HTMLDivElement | null>
  zoom: number | null
  percent: number
  size: Size | null
  overflowing: boolean
  panning: boolean
  applyZoom: (next: number | null, anchor?: ClientPoint) => void
  reset: () => void
  panHandlers: {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void
    onPointerUp: () => void
    onPointerCancel: () => void
    onLostPointerCapture: () => void
  }
}

export function useImageStage(natural: Size | null, canPan: boolean): ImageStage {
  const scrollRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [stage, setStage] = useState<Size | null>(null)
  const [panning, setPanning] = useState(false)
  const panRef = useRef<{ pointerId: number; x: number; y: number; left: number; top: number } | null>(null)
  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null)

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const measure = (): void => setStage({
      width: scroller.offsetWidth - STAGE_PADDING * 2,
      height: scroller.offsetHeight - STAGE_PADDING * 2
    })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [])

  const fit = natural && stage && stage.width > 0 && stage.height > 0
    ? Math.min(1, stage.width / natural.width, stage.height / natural.height) * 100
    : 100
  const percent = zoom ?? fit
  const size = natural && { width: natural.width * percent / 100, height: natural.height * percent / 100 }
  const overflowing = zoom !== null && size !== null && stage !== null &&
    (size.width > stage.width || size.height > stage.height)

  const applyZoom = useCallback((next: number | null, anchor?: ClientPoint): void => {
    const scroller = scrollRef.current
    const sheet = sheetRef.current
    if (!scroller || !sheet) {
      setZoom(next)
      return
    }
    const before = sheet.getBoundingClientRect()
    const box = scroller.getBoundingClientRect()
    const point = anchor ?? { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }
    const fx = before.width > 0 ? clamp01((point.clientX - before.left) / before.width) : 0.5
    const fy = before.height > 0 ? clamp01((point.clientY - before.top) / before.height) : 0.5
    flushSync(() => setZoom(next))
    if (next === null) {
      scroller.scrollTo?.(0, 0)
      return
    }
    const after = sheet.getBoundingClientRect()
    scroller.scrollLeft += after.left + after.width * fx - point.clientX
    scroller.scrollTop += after.top + after.height * fy - point.clientY
  }, [])

  const percentRef = useRef(percent)
  percentRef.current = percent

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const next = wheelImageZoom(percentRef.current, event.deltaY)
      if (next !== Math.round(percentRef.current)) applyZoom(next, event)
    }
    const onTouchStart = (event: TouchEvent): void => {
      if (event.touches.length !== 2) {
        pinchRef.current = null
        return
      }
      event.preventDefault()
      pinchRef.current = { distance: touchDistance(event.touches), zoom: percentRef.current }
    }
    const onTouchMove = (event: TouchEvent): void => {
      const pinch = pinchRef.current
      if (event.touches.length !== 2 || !pinch) return
      event.preventDefault()
      const distance = touchDistance(event.touches)
      if (distance <= 0 || pinch.distance <= 0) return
      const next = pinchImageZoom(pinch.distance, pinch.zoom, distance)
      if (next === Math.round(percentRef.current)) return
      const [a, b] = [event.touches[0], event.touches[1]]
      applyZoom(next, { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 })
    }
    const onTouchEnd = (event: TouchEvent): void => {
      if (event.touches.length < 2) pinchRef.current = null
    }
    scroller.addEventListener('wheel', onWheel, { passive: false })
    scroller.addEventListener('touchstart', onTouchStart, { passive: false })
    scroller.addEventListener('touchmove', onTouchMove, { passive: false })
    scroller.addEventListener('touchend', onTouchEnd)
    scroller.addEventListener('touchcancel', onTouchEnd)
    return () => {
      scroller.removeEventListener('wheel', onWheel)
      scroller.removeEventListener('touchstart', onTouchStart)
      scroller.removeEventListener('touchmove', onTouchMove)
      scroller.removeEventListener('touchend', onTouchEnd)
      scroller.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [applyZoom])

  const reset = useCallback((): void => {
    setZoom(null)
    scrollRef.current?.scrollTo?.(0, 0)
  }, [])

  const endPan = (): void => {
    panRef.current = null
    setPanning(false)
  }

  return {
    scrollRef,
    sheetRef,
    zoom,
    percent,
    size,
    overflowing,
    panning,
    applyZoom,
    reset,
    panHandlers: {
      onPointerDown: (event) => {
        const scroller = scrollRef.current
        if (!canPan || !overflowing || !scroller || event.button !== 0 || event.pointerType === 'touch') return
        event.preventDefault()
        panRef.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          left: scroller.scrollLeft,
          top: scroller.scrollTop
        }
        event.currentTarget.setPointerCapture?.(event.pointerId)
        setPanning(true)
      },
      onPointerMove: (event) => {
        const pan = panRef.current
        const scroller = scrollRef.current
        if (!pan || !scroller || pan.pointerId !== event.pointerId) return
        event.preventDefault()
        scroller.scrollLeft = pan.left - (event.clientX - pan.x)
        scroller.scrollTop = pan.top - (event.clientY - pan.y)
      },
      onPointerUp: endPan,
      onPointerCancel: endPan,
      onLostPointerCapture: endPan
    }
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function touchDistance(touches: TouchList): number {
  return Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
}
