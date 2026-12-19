import { useCallback, useEffect, useRef, useState, type AnimationEvent } from 'react'
import {
  MASCOT_ACTIVE_IDLE_ACTIVITY_THROTTLE_MS,
  MASCOT_ACTIVE_IDLE_JITTER_MS,
  MASCOT_ACTIVE_IDLE_MIN_MS,
  pickMascotActiveIdle,
  type MascotActiveIdle,
  type MascotActiveIdleMotion,
  type MascotActiveIdlePhase,
  type MascotActiveIdlePlan,
  type MascotIdleDirection
} from './constants.js'
import { useMascotIdleRound, type ComposerTrip } from './useMascotIdleRound.js'

export interface MascotActiveIdleAttributes {
  'data-mascot-active-idle'?: MascotActiveIdleMotion
  'data-mascot-idle-phase'?: MascotActiveIdlePhase
  'data-mascot-idle-direction'?: MascotIdleDirection
  'data-mascot-idle-travel'?: MascotIdleDirection
  'data-mascot-recall'?: boolean
}

export interface MascotActiveIdleOptions {
  enabled: boolean
  onStart?: () => void
  plan?: () => MascotActiveIdlePlan | null
  interruptOnPointerMove?: boolean
  composer?: ComposerTrip
}

export interface MascotActiveIdleHandle {
  activeIdle: MascotActiveIdle | null
  activityRevision: number
  className: 'composer-mascot-active-idle' | undefined
  attributes: MascotActiveIdleAttributes
  cancel: () => void
  onAnimationEnd: (event: AnimationEvent<Element>) => void
}

const RETRY_MS = 5000

export function useMascotActiveIdle(options: MascotActiveIdleOptions): MascotActiveIdleHandle {
  const { enabled, interruptOnPointerMove = true } = options
  const { activeIdle, trip, start: begin, cancel, interrupt, attributes, onAnimationEnd } = useMascotIdleRound(options.composer)
  const [activityRevision, setActivityRevision] = useState(0)
  const optionsRef = useRef(options)
  optionsRef.current = options
  const activeRef = useRef(activeIdle)
  activeRef.current = activeIdle
  const lastActivityRef = useRef(0)
  const lastMotionRef = useRef<MascotActiveIdleMotion | null>(null)

  const markActivity = useCallback((stop: boolean) => {
    if (stop) interrupt()
    const now = Date.now()
    if (now - lastActivityRef.current < MASCOT_ACTIVE_IDLE_ACTIVITY_THROTTLE_MS) return
    lastActivityRef.current = now
    setActivityRevision((value) => value + 1)
  }, [interrupt])

  useEffect(() => {
    const interrupt = (): void => markActivity(true)
    const pointerMove = (): void => {
      if (Date.now() - lastActivityRef.current >= MASCOT_ACTIVE_IDLE_ACTIVITY_THROTTLE_MS) {
        markActivity(interruptOnPointerMove)
      }
    }
    window.addEventListener('keydown', interrupt)
    window.addEventListener('pointerdown', interrupt)
    window.addEventListener('pointermove', pointerMove, { passive: true })
    window.addEventListener('wheel', interrupt, { passive: true })
    window.addEventListener('focusin', interrupt)
    return () => {
      window.removeEventListener('keydown', interrupt)
      window.removeEventListener('pointerdown', interrupt)
      window.removeEventListener('pointermove', pointerMove)
      window.removeEventListener('wheel', interrupt)
      window.removeEventListener('focusin', interrupt)
    }
  }, [markActivity, interruptOnPointerMove])

  useEffect(() => {
    if (!enabled) {
      interrupt()
      return undefined
    }
    let timer = 0
    const wait = (): number => MASCOT_ACTIVE_IDLE_MIN_MS + Math.random() * MASCOT_ACTIVE_IDLE_JITTER_MS
    const start = (): void => {
      if (document.hidden || activeRef.current) {
        timer = window.setTimeout(start, RETRY_MS)
        return
      }
      const plan = optionsRef.current.plan?.()
      if (plan === null) {
        timer = window.setTimeout(start, wait())
        return
      }
      const motion = pickMascotActiveIdle(Math.random(), lastMotionRef.current, plan?.motions)
      lastMotionRef.current = motion
      optionsRef.current.onStart?.()
      begin(motion, plan?.direction)
    }
    timer = window.setTimeout(start, wait())
    return () => window.clearTimeout(timer)
  }, [enabled, activityRevision, begin, interrupt])
  return {
    activeIdle,
    activityRevision,
    className: trip ? 'composer-mascot-active-idle' : undefined,
    attributes,
    cancel,
    onAnimationEnd
  }
}
