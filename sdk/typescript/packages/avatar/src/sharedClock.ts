import { useLayoutEffect, type RefObject } from 'react'

// Pose and drag loops are excluded because they must start at their trigger.
const AMBIENT = /^(?:dca-(?:fx|skin|cp|ar|sp)-|composer-mascot-energy-|composer-mascot-fast-soft-echo|composer-mascot-breathe$|dca-breathe$|dca-cursor$)/
const PAINT = new Set(['opacity', 'fill', 'fillOpacity', 'stroke', 'strokeOpacity', 'stopColor', 'stopOpacity', 'color', 'filter', 'floodColor', 'floodOpacity'])
const KEYFRAME_META = new Set(['offset', 'computedOffset', 'easing', 'composite'])

export function sharedClockPeriod(animation: Animation): number | null {
  if (typeof CSSAnimation === 'undefined' || !(animation instanceof CSSAnimation) || !AMBIENT.test(animation.animationName)) return null
  const timing = animation.effect?.getComputedTiming()
  const duration = Number(timing?.duration)
  if (!timing || timing.iterations !== Infinity || !(duration > 0)) return null
  return timing.direction?.startsWith('alternate') ? duration * 2 : duration
}

function lockToWallClock(animation: Animation, now: number): void {
  const period = sharedClockPeriod(animation)
  const timeline = animation.timeline?.currentTime
  if (period == null || animation.playState !== 'running' || typeof timeline !== 'number') return
  const delay = Number(animation.effect?.getComputedTiming().delay) || 0
  let local = now % period
  if (local < delay) local += Math.ceil((delay - local) / period) * period
  animation.startTime = timeline - local
}

// A restarted loop that moves would jump mid-swing, so only recolouring loops rejoin the clock on restart.
function paintsOnly(animation: Animation): boolean {
  return (animation.effect as KeyframeEffect | null)?.getKeyframes()
    .every(frame => Object.keys(frame).every(property => KEYFRAME_META.has(property) || PAINT.has(property))) ?? false
}

// External renderers can advance paused source animations before the browser samples the pose.
export function preparePoseSnapshot(root: Element): void {
  root.dispatchEvent(new window.Event('dca-before-pose-snapshot', { bubbles: true }))
}

export function lockSharedAnimationClock(root: Element): void {
  if (typeof root.getAnimations !== 'function') return
  const now = Date.now()
  root.getAnimations({ subtree: true }).forEach(animation => lockToWallClock(animation, now))
}

// A projected character can stay visible while its own window stops receiving animation frames.
export function avatarFrame(projected: boolean, tick: FrameRequestCallback) {
  if (projected) {
    const id = window.setTimeout(() => tick(performance.now()), 1000 / 60)
    return () => window.clearTimeout(id)
  }
  const id = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(id)
}

export function useSharedAnimationClock(ref: RefObject<Element | null>, active = true): void {
  useLayoutEffect(() => {
    const root = ref.current
    if (!active || !root) return
    lockSharedAnimationClock(root)
    const started = (event: Event): void => {
      const { target, animationName } = event as AnimationEvent
      if (!(target instanceof Element)) return
      target.getAnimations().forEach(animation => {
        if ((animation as CSSAnimation).animationName === animationName && paintsOnly(animation)) lockToWallClock(animation, Date.now())
      })
    }
    root.addEventListener('animationstart', started)
    return () => root.removeEventListener('animationstart', started)
  }, [ref, active])
}
