import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { useId, type JSX } from 'react'
import { useLocale } from '../../../contexts/LocaleContext'
import { memoryName } from '../data/memoryFile'
import { changedMemories, type ChangedMemory } from './memoryActivity'
import styles from './DreamEnvelope.module.css'

const PAPER_LINES = 3
const PAPER_LINE_CHARS = 19
const STARS = [[42, 48, 1.3], [66, 31, 0.9], [92, 24, 1.4], [112, 42, 0.9], [134, 50, 1.2], [78, 48, 0.8]] as const

function paperLine({ fileName }: ChangedMemory): string {
  const name = memoryName(fileName)
  return name.length > PAPER_LINE_CHARS ? `${name.slice(0, PAPER_LINE_CHARS - 1)}…` : name
}

function shortDate(locale: string, iso: string | null | undefined): string {
  const date = new Date(iso ?? '')
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(date)
}

export function DreamEnvelope({ letter, running }: {
  letter: DreamsRunState | undefined
  running: boolean
}): JSX.Element {
  const locale = useLocale()
  const lining = useId()
  const memories = letter ? changedMemories(letter) : []
  return (
    <span className={styles.envelope} data-running={(letter && running) || undefined}>
      <svg className={styles.art} viewBox="0 0 176 156" aria-hidden="true">
        <defs>
          <linearGradient id={lining} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className={styles.liningTop} />
            <stop offset="1" className={styles.liningBottom} />
          </linearGradient>
        </defs>
        <path d="M10 70 L80 15 Q88 9 96 15 L166 70 V140 Q166 148 158 148 H18 Q10 148 10 140 Z" fill={`url(#${lining})`} />
        {STARS.map(([cx, cy, r]) => <circle key={cx} className={styles.star} cx={cx} cy={cy} r={r} />)}
        {letter ? (
          <g className={styles.letterDrop}>
            <g className={styles.letter}>
              <rect className={styles.paper} x="26" y="44" width="124" height="80" rx="4" />
              {memories.length > 0
                ? memories.slice(0, PAPER_LINES).map((memory, index) => (
                  <text key={memory.fileName} className={styles.paperText} x="36" y={60 + index * 13}>{paperLine(memory)}</text>
                ))
                : [92, 104, 70].map((width, index) => <rect key={width} className={styles.paperRule} x="36" y={56 + index * 13} width={width} height="2" rx="1" />)}
            </g>
          </g>
        ) : null}
        <path className={styles.pocket} d="M10 78 Q10 69 18 73 L82 107 Q88 110 94 107 L158 73 Q166 69 166 78 V140 Q166 148 158 148 H18 Q10 148 10 140 Z" />
        {letter ? (
          <>
            <text className={styles.date} x="20" y="138">{shortDate(locale, letter.endedAt ?? letter.startedAt)}</text>
            <g className={styles.seal}>
              <circle className={styles.wax} cx="88" cy="110" r="14" />
              <circle className={styles.waxRim} cx="88" cy="110" r="10.5" />
              <path className={styles.moon} d="M93.4 112.6 A6 6 0 1 1 86.2 104.4 A4.8 4.8 0 0 0 93.4 112.6 Z" />
            </g>
          </>
        ) : null}
      </svg>
    </span>
  )
}
