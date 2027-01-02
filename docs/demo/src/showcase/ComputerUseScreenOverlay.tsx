import { useLayoutEffect, useRef, type JSX } from 'react'
import { createComputerUseOverlay, type ComputerUseOverlay } from '@renderer/computerUse/computerUseOverlay'
import { useT } from '@renderer/contexts/LocaleContext'
import type { ComputerUseOverlayCursor } from '../../../../desktop/src/shared/computerUseOverlay'
import { DEFAULT_SEEDS } from '../../../../desktop/src/shared/themeSeed'

const PRESS_MS = 160

export function ComputerUseScreenOverlay({ active, target, clicks, values, stopHint, onStop }: {
  active: boolean
  target: string | null
  clicks: number
  values: unknown
  stopHint: string
  onStop: () => void
}): JSX.Element {
  const t = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<ComputerUseOverlay | null>(null)
  const move = useRef({ target: null as string | null, sequence: 0 })
  const pressedClicks = useRef(clicks)
  const usingComputer = t('computerUse.pill.usingComputer')
  const escToCancel = t('computerUse.pill.escToCancel')

  useLayoutEffect(() => {
    const overlay = createComputerUseOverlay(hostRef.current!, () => {})
    overlayRef.current = overlay
    return () => overlay.destroy()
  }, [])

  useLayoutEffect(() => {
    const host = hostRef.current!
    if (target && target !== move.current.target) move.current.sequence += 1
    move.current.target = target

    const publish = (pressed: boolean): void => {
      const element = target ? host.parentElement!.querySelector(`[data-cu-target="${target}"]`) : null
      let cursor: ComputerUseOverlayCursor | undefined
      if (element) {
        const box = host.getBoundingClientRect()
        const rect = element.getBoundingClientRect()
        cursor = {
          x: rect.left - box.left + Math.min(rect.width / 2, 40),
          y: rect.top - box.top + rect.height / 2,
          moveSequence: move.current.sequence,
          from: { x: box.width * 0.5, y: box.height * 0.85 },
          pressed
        }
      }
      overlayRef.current?.update({
        shown: active,
        topInset: 0,
        accent: DEFAULT_SEEDS.dark.accent,
        reduceMotion: 'system',
        strings: { usingComputer, escToCancel },
        cursor
      })
    }

    const pressed = clicks > pressedClicks.current
    pressedClicks.current = clicks
    publish(pressed)
    const release = pressed ? window.setTimeout(() => publish(false), PRESS_MS) : undefined
    let first = true
    const observer = new ResizeObserver(() => {
      if (!first) publish(false)
      first = false
    })
    observer.observe(host)
    return () => {
      window.clearTimeout(release)
      observer.disconnect()
    }
  }, [active, target, clicks, values, usingComputer, escToCancel])

  return (
    <div
      ref={hostRef}
      className="cu-overlay"
      title={active ? stopHint : undefined}
      onClick={(event) => {
        if (active && (event.target as Element).closest('.dc-computer-use-pill')) onStop()
      }}
    />
  )
}
