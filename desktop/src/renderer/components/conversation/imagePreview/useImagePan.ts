import { useState, type PointerEvent, type RefObject } from 'react'

export function useImagePan(scrollRef: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [pan, setPan] = useState<{ pointerId: number; x: number; y: number } | null>(null)

  const endPan = (event: PointerEvent): void => {
    if (pan?.pointerId === event.pointerId) setPan(null)
  }

  return {
    panning: pan !== null,
    panHandlers: {
      onPointerDown: (event: PointerEvent) => {
        const scroller = scrollRef.current
        if (!enabled || !scroller || event.button !== 0 || event.pointerType === 'touch') return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        setPan({
          pointerId: event.pointerId,
          x: scroller.scrollLeft + event.clientX,
          y: scroller.scrollTop + event.clientY
        })
      },
      onPointerMove: (event: PointerEvent) => {
        const scroller = scrollRef.current
        if (pan?.pointerId !== event.pointerId || !scroller) return
        event.preventDefault()
        scroller.scrollLeft = pan.x - event.clientX
        scroller.scrollTop = pan.y - event.clientY
      },
      onPointerUp: endPan,
      onPointerCancel: endPan,
      onLostPointerCapture: endPan
    }
  }
}
