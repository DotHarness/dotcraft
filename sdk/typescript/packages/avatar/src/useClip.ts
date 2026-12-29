import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { preparePoseSnapshot } from './sharedClock.js'
import { MOVED_SELECTOR } from './clipKit.js'
import { clipTimeline, type AvatarClip } from './motionClips.js'

const BLEND_MS = 240

function capture(root: Element) {
  preparePoseSnapshot(root)
  const taken = new Map<Element, string>()
  root.querySelectorAll(MOVED_SELECTOR).forEach(element => {
    const value = getComputedStyle(element).transform
    taken.set(element, value === 'none' ? 'matrix(1, 0, 0, 1, 0, 0)' : value)
  })
  return taken
}

// Layered above whatever drives the rig next, so it eases out of the captured pose instead of jumping.
function blendFrom(taken: Map<Element, string>) {
  for (const [element, from] of taken) {
    element.animate([{ transform: from, offset: 0 }], { duration: BLEND_MS, easing: 'cubic-bezier(.22, .7, .3, 1)' })
  }
}

export function useClip(ref: RefObject<Element | null>, clip: AvatarClip | undefined, sequence: number,
  ready: boolean, enabled: boolean, paused: boolean, onComplete?: (sequence: number) => void) {
  const complete = useRef(onComplete)
  complete.current = onComplete
  const running = useRef<Animation[]>([])
  useLayoutEffect(() => {
    if (!clip || !ready) return
    const root = ref.current
    if (!enabled || !root || typeof root.animate !== 'function') { complete.current?.(sequence); return }
    const { duration, tracks } = clipTimeline(clip)
    const before = capture(root)
    const created: Animation[] = []
    for (const { selector, frames } of tracks) {
      root.querySelectorAll(selector).forEach(element => {
        created.push(element.animate(frames, { id: 'dca-clip', duration, fill: 'both' }))
      })
    }
    blendFrom(before)
    running.current = created
    let live = true
    Promise.all(created.map(animation => animation.finished))
      .then(() => { if (live) complete.current?.(sequence) }, () => {})
    return () => {
      live = false
      running.current = []
      const after = capture(root)
      created.forEach(animation => animation.cancel())
      blendFrom(after)
    }
  }, [ref, clip, sequence, ready, enabled])
  useEffect(() => {
    for (const animation of running.current) {
      if (paused && animation.playState === 'running') animation.pause()
      if (!paused && animation.playState === 'paused') animation.play()
    }
  }, [paused, clip, sequence, ready])
}
