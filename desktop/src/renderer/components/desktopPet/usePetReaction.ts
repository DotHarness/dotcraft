import { useEffect, useRef, useState } from 'react'
import { MASCOT_WAVE_DURATION_MS } from '@dotcraft/avatar/react'

type Reaction = 'greeting' | 'acknowledge' | 'work-wave'

export function usePetReaction(reduced: boolean, working: boolean) {
  const [state, setState] = useState<Reaction | 'idle'>('idle')
  const [sequence, setSequence] = useState(0)
  const [tilt, setTilt] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [direction, setDirection] = useState<'look-left' | 'look-right'>('look-right')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (state === 'work-wave' && (!working || reduced)) {
      clearTimeout(timer.current)
      setState('idle')
    }
  }, [state, working, reduced])
  const react = (next: Reaction, duration: number): void => {
    clearTimeout(timer.current)
    setState(next)
    if (next !== 'work-wave') setSequence(value => value + 1)
    timer.current = setTimeout(() => setState('idle'), duration)
  }
  return {
    state: state === 'work-wave' ? 'idle' as const : state,
    workWave: state === 'work-wave' && working,
    sequence, tilt: reduced ? 0 : tilt, dragging, direction,
    greet: () => {
      if (!working) react('greeting', 1400)
      else if (!reduced && state !== 'work-wave') react('work-wave', MASCOT_WAVE_DURATION_MS)
    },
    move: (delta: number) => {
      clearTimeout(timer.current)
      setState('idle')
      setDragging(true)
      setTilt(Math.max(-9, Math.min(9, delta * 0.7)))
      if (Math.abs(delta) > 1) setDirection(delta < 0 ? 'look-left' : 'look-right')
    },
    land: () => { setDragging(false); setTilt(0); react('acknowledge', 350) }
  }
}
