import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isWindowFocused, subscribeWindowFocus } from '../../utils/windowFocus'
import { PetSurface } from './surface'
import styles from './AcceleratedPet.module.css'

const UNFOCUSED_PET_FRAME_MS = 83
const Surface = createContext<PetSurface | null>(null)

function useSurface(shared: PetSurface | null) {
  const [local] = useState(() => new PetSurface())
  useLayoutEffect(() => {
    if (shared) return
    const syncCadence = (focused: boolean) => {
      local.setMinFrameMs(focused ? 0 : UNFOCUSED_PET_FRAME_MS)
    }
    syncCadence(isWindowFocused())
    const stopFocus = subscribeWindowFocus(syncCadence)
    window.addEventListener('resize', local.resize)
    return () => {
      stopFocus()
      window.removeEventListener('resize', local.resize)
      local.dispose()
    }
  }, [local, shared])
  return shared ?? local
}

export function ComposerPetSurface({ children }: { children: ReactNode }) {
  const surface = useSurface(null)
  return <Surface.Provider value={surface}>{children}</Surface.Provider>
}

export function AcceleratedPet({ children, palette, independent = false }: {
  children: ReactNode
  palette?: number
  independent?: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const shared = useContext(Surface)
  const surface = useSurface(independent ? null : shared)
  useLayoutEffect(() => {
    const seat = ref.current!
    if (!HTMLCanvasElement.prototype.transferControlToOffscreen) return
    const composer = seat.closest('[data-composer-mascot-motion]')
    const root = seat.closest<HTMLElement>('[data-mascot-effort]')
    const outfit = seat.closest<HTMLElement>('.composer-mascot-outfit')
    let release: (() => void) | undefined
    let cancel: (() => void) | undefined

    // A projected figure's own window may not receive animation frames.
    const later = (run: () => void, remote: boolean) => {
      if (remote) {
        const timer = window.setTimeout(run, 1000 / 60)
        cancel = () => window.clearTimeout(timer)
      } else {
        const frame = requestAnimationFrame(run)
        cancel = () => cancelAnimationFrame(frame)
      }
    }

    const update = () => {
      cancel?.()
      const robot = seat.querySelector<HTMLElement>('.dca-robot')
      const svg = robot?.querySelector<SVGSVGElement>('svg.dca-canvas')
      const remote = !!composer?.closest('[data-pet-projection]')
      const hidden = document.hidden || (composer && document.documentElement.hasAttribute('data-desktop-pet-detached'))
      if (!robot || !svg || (!remote && (hidden || robot.dataset.paused === 'true'))) {
        surface.suspend(seat)
        return
      }
      // Retracting a prop takes 160 ms. The current scene carries it, and the pose that follows prepares its own.
      if (surface.refresh(svg, seat) && robot.dataset.exiting === 'true') return
      const prepare = () => {
        const animations = svg.getAnimations({ subtree: true })
        const loops = animations.filter(a => a.effect?.getTiming().iterations === Infinity &&
          (a.playState === 'running' || surface.owns(a)))
        if (!remote && loops.some(a => a.startTime == null && !surface.owns(a))) {
          later(prepare, remote)
          return
        }
        const { pose, motion, head, face, hand, back, skin, baseFace, clip, exiting, effects } = robot.dataset
        const rig = svg.querySelector<SVGElement>('.dca-part-robot')
        const key = JSON.stringify([
          svg.width.baseVal.value, seat.dataset.palette, root?.dataset.mascotName, root?.dataset.mascotTheme,
          root?.dataset.mascotEffort, outfit?.dataset.mascotOutfitPhase,
          head, face, hand, back, skin, baseFace, pose, motion, effects, clip, exiting,
          rig?.dataset.expression, rig?.style.getPropertyValue('--dca-part-shadow-color'),
          ...loops.map(a => a instanceof CSSAnimation ? a.animationName : a.id)
        ])
        release = surface.attach(svg, key, loops, seat)
      }
      later(prepare, remote)
    }

    const observer = new MutationObserver(records => {
      if (records.some(r => r.type !== 'childList' ||
          [...r.addedNodes, ...r.removedNodes].some(n => !(n instanceof HTMLCanvasElement)))) update()
    })
    observer.observe(seat, { subtree: true, childList: true, attributes: true, attributeFilter: [
      'data-head', 'data-face', 'data-back', 'data-hand', 'data-skin', 'data-base-face', 'data-pose',
      'data-paused', 'data-motion', 'data-exiting', 'data-gesture', 'data-clip', 'data-expression', 'data-palette', 'width'
    ] })
    if (root) observer.observe(root, { attributes: true, attributeFilter: ['data-mascot-name', 'data-mascot-effort', 'data-mascot-theme'] })
    if (outfit) observer.observe(outfit, { attributes: true, attributeFilter: ['data-mascot-outfit-phase'] })
    const owner = composer?.closest('[data-composer-root]')
    if (owner) observer.observe(owner, { attributes: true, attributeFilter: ['data-pet-projection'] })
    if (composer) observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-desktop-pet-detached'] })
    seat.addEventListener('dca-work-story', update)
    document.addEventListener('visibilitychange', update)
    update()
    return () => {
      observer.disconnect()
      seat.removeEventListener('dca-work-story', update)
      document.removeEventListener('visibilitychange', update)
      cancel?.()
      release?.()
    }
  }, [surface])
  return <span className={styles.seat} data-palette={palette} ref={ref}>{children}</span>
}
