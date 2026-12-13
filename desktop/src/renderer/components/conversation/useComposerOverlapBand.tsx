import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

export function useComposerOverlapBandHeight(
  popupRef: RefObject<HTMLElement | null>,
  open: boolean,
  anchorRef?: RefObject<HTMLElement | null>
): number {
  const [height, setHeight] = useState(0)

  useLayoutEffect(() => {
    const popup = popupRef.current
    if (!open || !popup) {
      setHeight(0)
      return
    }
    // Footer menus are siblings of the card. Portaled menus can only reach it through the trigger.
    const anchor = anchorRef?.current ?? null
    const card =
      popup.closest('[data-composer-card]') ??
      popup.closest('[data-composer-root]')?.querySelector('[data-composer-card]') ??
      anchor?.closest('[data-composer-card]') ??
      anchor?.closest('[data-composer-root]')?.querySelector('[data-composer-card]') ??
      null
    if (!card) {
      setHeight(0)
      return
    }
    const measure = (): void => {
      const popupRect = popup.getBoundingClientRect()
      const cardRect = card.getBoundingClientRect()
      const overlap = Math.max(0, Math.min(popupRect.height, Math.round(popupRect.bottom - cardRect.top)))
      setHeight((current) => (current === overlap ? current : overlap))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(card)
    observer.observe(popup)
    return () => observer.disconnect()
  }, [open, popupRef, anchorRef])

  return height
}

export function ComposerOverlapBand({ height, radius = 12 }: { height: number; radius?: number }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  const [full, setFull] = useState(false)

  useLayoutEffect(() => {
    const popup = ref.current?.offsetParent as HTMLElement | null
    setFull(popup != null && height >= popup.offsetHeight - 1)
  }, [height])

  return (
    <span
      ref={ref}
      aria-hidden
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height,
        borderTop: full ? '1px solid var(--glass-border)' : 'none',
        borderLeft: '1px solid var(--glass-border)',
        borderRight: '1px solid var(--glass-border)',
        borderBottom: '1px solid var(--glass-border)',
        borderRadius: full ? `${radius}px` : `0 0 ${radius}px ${radius}px`,
        pointerEvents: 'none'
      }}
    />
  )
}
