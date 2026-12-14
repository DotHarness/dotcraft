import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { CircleCheck, Hand } from 'lucide-react'
import { prefersReducedMotion } from '../../utils/appearance'
import styles from './ChatLineMark.module.css'

export interface StepDotsState {
  step: number
  total: number
  running: boolean
}

interface ChatLineMarkProps {
  resolved: boolean
  dots?: StepDotsState
  waiting: boolean
  parked: boolean
  parkedTone?: 'approval' | 'input'
}

type Span = readonly [number, number]

const EASE = 'cubic-bezier(0.4, 0, 0.2, 1)'
const HOP: Span = [0.4, 0.8]
const SLIDE: Span = [0.03, 1]
const TIMING = { growMs: 300, holdMs: 500, shrinkMs: 220, apartMs: 50 }
const CYCLE_MS = 1260
const DOT_GAP = 6
const SHOWN = 4
const LIMIT = 12

const JUGGLE = [
  { turn: styles.juggle1, ink: styles.juggle1Ink, back: styles.juggle1Back },
  { turn: styles.juggle2, ink: styles.juggle2Ink, back: styles.juggle2Back },
  { turn: styles.juggle3, ink: styles.juggle3Ink, back: undefined }
] as const

function over(property: string, ease: string, [from, to]: Span): string {
  return `${property} ${(to - from) * 630}ms ${ease} ${from * 630}ms`
}

function dotIn(index: number): string {
  return `${styles.dotIn} ${TIMING.growMs}ms ${EASE} ${index * TIMING.apartMs}ms backwards`
}

function dotOut(index: number): string {
  return `${styles.dotOut} ${TIMING.shrinkMs}ms ${EASE} ${index * TIMING.apartMs}ms forwards`
}

function cycle(...names: string[]): string {
  return names.map((name) => `${name} ${CYCLE_MS}ms ${EASE} infinite`).join()
}

function pivot(x: number): string {
  return `${1.5 + x}px 1.5px`
}

/** The first step the dots show, so the current step stays in view with the one before it. */
function windowStart(step: number, total: number): number {
  return Math.max(0, Math.min(step - 1, total - SHOWN))
}

function sameDots(a: StepDotsState | undefined, b: StepDotsState | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && a.step === b.step && a.total === b.total && a.running === b.running)
}

function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value)
  ref.current = value
  return ref
}

export function ChatLineMark({ resolved, dots, waiting, parked, parkedTone = 'input' }: ChatLineMarkProps): JSX.Element | null {
  const [wasResolved, setWasResolved] = useState(resolved)
  const [shownDots, setShownDots] = useState(dots)
  const [checkIn, setCheckIn] = useState(false)
  const [juggle, setJuggle] = useState<'on' | 'off' | 'landed'>(waiting ? 'on' : 'off')

  if (resolved === wasResolved) {
    if (!resolved) {
      if (!sameDots(dots, shownDots)) setShownDots(dots)
      if (waiting ? juggle !== 'on' : juggle === 'landed' && dots === undefined) setJuggle(waiting ? 'on' : 'off')
    }
  } else {
    setWasResolved(resolved)
    setCheckIn(resolved)
    if (!resolved) setJuggle('off')
  }

  useEffect(() => {
    if (!checkIn) return
    const timer = window.setTimeout(() => setCheckIn(false), 1000)
    return () => window.clearTimeout(timer)
  }, [checkIn])

  if (parked && !resolved) {
    return <span className={styles.hand} data-tone={parkedTone} data-testid="chat-line-hand"><Hand size={12} strokeWidth={2} aria-hidden /></span>
  }

  const settle = (): void => setJuggle(dots === undefined ? 'off' : 'landed')
  const showing = resolved ? shownDots : dots
  const leaving = resolved || waiting ? undefined : dots === undefined ? 'shrinks' : 'lands'
  const moving = resolved && !checkIn
    ? undefined
    : juggle === 'on'
      ? <JuggleDots leaving={leaving} onLeft={settle} />
      : showing === undefined ? undefined : <StepDots {...showing} joins={juggle === 'landed'} />
  if (!resolved && moving === undefined) return null

  return (
    <span className={styles.mark}>
      {moving !== undefined ? <span className={styles.slot} data-folding={resolved ? '' : undefined}>{moving}</span> : null}
      {resolved ? (
        <span className={`${styles.check} ${checkIn ? styles.checkIn : ''}`} data-testid="chat-line-check">
          <CircleCheck size={12} strokeWidth={2} aria-hidden />
        </span>
      ) : null}
    </span>
  )
}

function JuggleDots({ leaving, onLeft }: { leaving: 'shrinks' | 'lands' | undefined; onLeft: () => void }): JSX.Element {
  const reduce = prefersReducedMotion()
  const left = useLatest(onLeft)
  useEffect(() => {
    if (leaving === undefined) return
    if (reduce) {
      left.current()
      return
    }
    const timer = window.setTimeout(() => left.current(), CYCLE_MS)
    return () => window.clearTimeout(timer)
  }, [leaving, reduce, left])

  return (
    <span
      data-testid="chat-line-wait-dots"
      aria-hidden
      className={styles.dots}
      style={{ width: 21 }}
      onAnimationIteration={leaving === 'lands' ? onLeft : undefined}
    >
      {JUGGLE.map((names, index) => {
        const last = index === JUGGLE.length - 1
        const dot = (
          <span
            className={styles.dot}
            style={{ animation: reduce ? undefined : leaving === 'shrinks' ? dotOut(index) : dotIn(index) }}
            onAnimationEnd={last && leaving === 'shrinks' ? onLeft : undefined}
          />
        )
        return (
          <span
            key={index}
            className={styles.juggle}
            style={{
              translate: `${index * DOT_GAP}px`,
              transformOrigin: pivot(last ? -DOT_GAP : 3),
              animation: reduce ? undefined : cycle(names.turn, names.ink)
            }}
          >
            {names.back ? (
              <span style={{ display: 'block', transformOrigin: pivot(-1.5 / 2), animation: reduce ? undefined : cycle(names.back) }}>{dot}</span>
            ) : dot}
          </span>
        )
      })}
    </span>
  )
}

function StepDots({ step, total, running, joins }: StepDotsState & { joins: boolean }): JSX.Element {
  const reduce = prefersReducedMotion()
  const target = Math.min(step, total - 1)
  const [at, setAt] = useState(target)
  if (at > target) setAt(target)
  const windowTarget = windowStart(at, total)
  const [from, setFrom] = useState(windowTarget)
  if (from > windowTarget) setFrom(windowTarget)
  const catching = at < target || from < windowTarget
  const [active, setActive] = useState(running || catching)
  if ((running || catching) && !active) setActive(true)
  const [hopping, setHopping] = useState(false)
  const [phase, setPhase] = useState<'grow' | 'fold' | null>((running || joins) && !reduce ? 'grow' : null)
  const visible = Math.min(total - from, LIMIT)
  const extra = Math.max(0, visible - SHOWN)

  useEffect(() => {
    if (phase === null) return
    const timer = window.setTimeout(
      () => setPhase(phase === 'grow' && extra > 0 ? 'fold' : null),
      phase === 'grow' ? TIMING.growMs + visible * TIMING.apartMs + TIMING.holdMs : TIMING.shrinkMs + extra * TIMING.apartMs
    )
    return () => window.clearTimeout(timer)
  }, [phase, visible, extra])

  const advance = (): void => {
    if (phase !== null) return
    if (from < windowTarget) {
      setHopping(false)
      setFrom(from + 1)
      return
    }
    setHopping(at < target)
    if (at < target) {
      setAt(at + 1)
      setFrom(Math.max(from, windowStart(at + 1, total)))
    } else if (!running) {
      setActive(false)
    }
  }
  const latestAdvance = useLatest(advance)
  useEffect(() => {
    if (phase !== null || !active || (running && !catching)) return
    const timer = window.setTimeout(() => latestAdvance.current(), CYCLE_MS)
    return () => window.clearTimeout(timer)
  }, [phase, active, running, catching, at, from, latestAdvance])

  const place = (position: number, ball: boolean): CSSProperties => {
    const offset = position - from
    const grow = phase === 'grow' && !(joins && offset < 3) ? dotIn(Math.max(0, joins ? offset - 3 : offset)) : undefined
    if (phase !== null && offset >= SHOWN) {
      return { translate: `${offset * DOT_GAP}px`, scale: '1', transition: 'none', animation: phase === 'fold' ? dotOut(offset - SHOWN) : grow }
    }
    const slot = Math.max(-1, Math.min(offset, SHOWN))
    return {
      animation: grow,
      translate: `${slot * DOT_GAP}px`,
      scale: slot >= 0 && slot < SHOWN ? '1' : '0',
      transition: [
        hopping && ball ? over('translate', 'linear', SLIDE) : over('translate', EASE, HOP),
        over('scale', EASE, HOP),
        'opacity 500ms'
      ].join()
    }
  }

  const starting = joins && phase !== null ? styles.starting : ''
  const lastShown = from + (phase === null ? SHOWN : LIMIT - 1)
  const steps: JSX.Element[] = []
  for (let index = 0; index < total - 1; index += 1) {
    const position = index < at ? index : index + 1
    if (position < from - 1 || position > lastShown) continue
    steps.push(
      <span key={index} className={`${styles.stepDot} ${starting} ${index < at ? '' : styles.faint}`} style={place(position, false)} />
    )
  }
  const leftovers = starting !== ''
    ? Array.from({ length: Math.max(0, 3 - total) }, (_, index) => (
      <span
        key={`left-${index}`}
        className={`${styles.juggle} ${styles.dot}`}
        style={{ translate: `${(total + index) * DOT_GAP}px`, animation: dotOut(index) }}
      />
    ))
    : null
  const bounce = active && !reduce ? (hopping ? styles.hop : styles.ball) : ''

  return (
    <span
      data-testid="chat-line-step-dots"
      aria-hidden
      className={styles.dots}
      style={{ width: (joins ? SHOWN : Math.min(total, SHOWN)) * DOT_GAP - 3 }}
    >
      {steps}
      {leftovers}
      <span className={`${styles.place} ${starting} ${active || step > at ? '' : styles.faint}`} style={place(at, true)}>
        <span className={`${styles.dot} ${bounce}`} onAnimationIteration={advance} />
      </span>
    </span>
  )
}
