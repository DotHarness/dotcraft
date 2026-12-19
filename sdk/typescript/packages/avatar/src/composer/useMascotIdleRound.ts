import { useCallback, useEffect, useLayoutEffect, useRef, useState, type AnimationEvent, type RefObject } from 'react'
import {
  MASCOT_ACTIVE_IDLE_HOLD_MS,
  MASCOT_ACTIVE_IDLE_TRAVEL_MS,
  isMascotIdleFidget,
  type MascotActiveIdle,
  type MascotActiveIdleMotion,
  type MascotIdleDirection
} from './constants.js'
import { QUICK_RETURN_MS, accelerateReturn, returnHome, sampleTrip } from './mascotReturn.js'

export interface ComposerTrip {
  focused: boolean
  sendSignal: number
  rootRef: RefObject<HTMLElement | null>
}

type Round = MascotActiveIdle & { rush?: 'accelerate' | ReturnType<typeof sampleTrip> }
const LEG_SETTLE_MS = 160

function inbound(trip: Round): Round {
  const travel: MascotIdleDirection = trip.direction === 'left' ? 'right' : 'left'
  return { ...trip, phase: 'inbound', travel }
}

function finisherOf(trip: Round): string {
  if (trip.motion === 'hop') return 'composer-mascot-idle-hop-travel'
  if (trip.motion === 'rocket') return 'composer-mascot-idle-rocket-flight-x'
  return trip.phase === 'outbound' ? 'composer-mascot-idle-hover-launch-body' : 'composer-mascot-idle-hover-land-body'
}

export function useMascotIdleRound(composer?: ComposerTrip) {
  const [round, setRound] = useState<Round | null>(null)
  const trip = round && !isMascotIdleFidget(round.motion) ? round : null
  const previousSend = useRef(composer?.sendSignal)
  const skipStop = useRef(false)
  const start = useCallback((motion: MascotActiveIdleMotion, direction: MascotIdleDirection = 'left') => {
    skipStop.current = false
    setRound({ motion, phase: isMascotIdleFidget(motion) ? 'away' : 'outbound', direction, travel: direction })
  }, [])
  const cancel = useCallback(() => setRound(null), [])
  const keepTrip = composer !== undefined
  const interrupt = useCallback(() => {
    setRound(current => current && keepTrip && !isMascotIdleFidget(current.motion) ? current : null)
  }, [keepTrip])

  useLayoutEffect(() => {
    const sent = composer && previousSend.current !== undefined && previousSend.current !== composer.sendSignal
    previousSend.current = composer?.sendSignal
    if (!composer || !trip || trip.rush) return
    if (sent) {
      const rush = trip.phase === 'inbound' ? 'accelerate' : sampleTrip(composer.rootRef.current!)
      setRound({ ...inbound(trip), rush })
    } else if (composer.focused || skipStop.current) {
      skipStop.current = true
      if (trip.phase === 'away') {
        // Flush the parked frame so the same CSS animation can run again in reverse direction.
        void composer.rootRef.current?.offsetWidth
        setRound(inbound(trip))
      }
    }
  }, [composer, trip])

  const root = composer?.rootRef
  useLayoutEffect(() => {
    if (!trip?.rush || !root?.current) return
    if (trip.rush === 'accelerate') {
      accelerateReturn(root.current, trip.motion)
      return
    }
    return returnHome(root.current, trip.motion, trip.rush, cancel)
  }, [trip, root, cancel])

  const advance = useCallback((animationName?: string) => {
    setRound(current => {
      if (!current || (animationName && animationName !== finisherOf(current))) return current
      if (isMascotIdleFidget(current.motion) || current.phase === 'inbound') return null
      if (current.phase === 'away') return inbound(current)
      return { ...current, phase: 'away' }
    })
  }, [])

  useEffect(() => {
    if (!round) return
    const duration = round.phase === 'away'
      ? MASCOT_ACTIVE_IDLE_HOLD_MS[round.motion]
      : (round.rush ? QUICK_RETURN_MS : MASCOT_ACTIVE_IDLE_TRAVEL_MS[round.motion]) + LEG_SETTLE_MS
    const timer = window.setTimeout(advance, duration)
    return () => window.clearTimeout(timer)
  }, [round, advance])

  const onAnimationEnd = useCallback((event: AnimationEvent<Element>) => advance(event.animationName), [advance])
  const attributes = trip ? {
    'data-mascot-active-idle': trip.motion,
    'data-mascot-idle-phase': trip.phase,
    'data-mascot-idle-direction': trip.direction,
    'data-mascot-idle-travel': trip.travel,
    'data-mascot-recall': typeof trip.rush === 'object' || undefined
  } : {}
  return { activeIdle: round, trip, start, cancel, interrupt, attributes, onAnimationEnd }
}
