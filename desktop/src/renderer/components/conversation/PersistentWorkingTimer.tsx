import { useEffect, useState, type JSX } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { formatDurationShort } from '../../utils/formatDurationShort'
import css from './PersistentWorkingTimer.module.css'

const INFINITY_PATH =
  'M8 8C6.5 6.35 5.55 5.15 3.6 5.15A2.85 2.85 0 1 0 3.6 10.85C5.55 10.85 6.5 9.65 8 8S10.45 5.15 12.4 5.15A2.85 2.85 0 1 1 12.4 10.85C10.45 10.85 9.5 9.65 8 8Z'
const ELAPSED_SENTINEL = '\u0000'

function parseStartMs(startedAt: string): number {
  const parsed = Date.parse(startedAt)
  return Number.isFinite(parsed) ? parsed : Date.now()
}

function InfinityGlyph({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      className={className}
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.45}
      strokeLinecap="round"
      aria-hidden
    >
      <path pathLength={100} d={INFINITY_PATH} />
    </svg>
  )
}

export function PersistentWorkingTimer({ startedAt }: { startedAt: string }): JSX.Element {
  const t = useT()
  const [startMs, setStartMs] = useState(() => parseStartMs(startedAt))
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    setStartMs(parseStartMs(startedAt))
    setNow(Date.now())
  }, [startedAt])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const elapsed = formatDurationShort(Math.max(1000, now - startMs))
  const [prefix = '', suffix = ''] = t('composer.persistentWorking', { elapsed: ELAPSED_SENTINEL }).split(ELAPSED_SENTINEL)

  return (
    <span className={css.pill} role="timer" aria-live="off">
      <span className={css.icon} aria-hidden>
        <InfinityGlyph className={css.outline} />
        <InfinityGlyph className={css.trace} />
      </span>
      <span className={css.label}>
        {prefix}
        <span className={css.elapsed}>{elapsed}</span>
        {suffix}
      </span>
    </span>
  )
}
