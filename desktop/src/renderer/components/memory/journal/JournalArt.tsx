import { useId, type JSX } from 'react'
import { useLocale } from '../../../contexts/LocaleContext'
import type { JournalLetter } from './journalDays'
import styles from './JournalArt.module.css'

const LINE_CHARS = 19
const ENVELOPE_LINES = 3
const SHEET_LINES = 5
const LINE_HEIGHT = 13
const STARS = [[42, 48, 1.3], [66, 31, 0.9], [92, 24, 1.4], [112, 42, 0.9], [134, 50, 1.2], [78, 48, 0.8]] as const
const SUN_RAYS = [0, 45, 90, 135, 180, 225, 270, 315]

function paperLine(name: string): string {
  return name.length > LINE_CHARS ? `${name.slice(0, LINE_CHARS - 1)}…` : name
}

function Names({ names, lines, y }: { names: readonly string[]; lines: number; y: number }): JSX.Element {
  return (
    <>
      {names.slice(0, lines).map((name, index) => (
        <text key={index} className={styles.paperText} x="36" y={y + index * LINE_HEIGHT}>{paperLine(name)}</text>
      ))}
    </>
  )
}

function Page({ names, date }: { names: readonly string[]; date: string }): JSX.Element {
  return (
    <g className={styles.pageDrop}>
      <rect className={styles.pageBehind} x="28" y="14" width="122" height="130" rx="4" transform="rotate(4 89 79)" />
      <g className={styles.page}>
        <g transform="rotate(-2 88 78)">
          <rect className={styles.paper} x="26" y="12" width="124" height="130" rx="4" />
          <text className={styles.pageDate} x="36" y="34">{date}</text>
          <g className={styles.sun}>
            <circle className={styles.wax} cx="132" cy="30" r="5" />
            {SUN_RAYS.map((angle) => <path key={angle} className={styles.ray} d="M132 22.5 V20" transform={`rotate(${angle} 132 30)`} />)}
          </g>
          {Array.from({ length: SHEET_LINES }, (_, index) => (
            <path key={index} className={styles.pageRule} d={`M36 ${64 + index * LINE_HEIGHT} H140`} />
          ))}
          <Names names={names} lines={SHEET_LINES} y={60} />
        </g>
      </g>
    </g>
  )
}

function Envelope({ names, date, sealed }: { names: readonly string[]; date: string; sealed: boolean }): JSX.Element {
  const lining = useId()
  return (
    <>
      <defs>
        <linearGradient id={lining} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className={styles.liningTop} />
          <stop offset="1" className={styles.liningBottom} />
        </linearGradient>
      </defs>
      <path d="M10 70 L80 15 Q88 9 96 15 L166 70 V140 Q166 148 158 148 H18 Q10 148 10 140 Z" fill={`url(#${lining})`} />
      {STARS.map(([cx, cy, r]) => <circle key={cx} className={styles.star} cx={cx} cy={cy} r={r} />)}
      <g className={styles.letterDrop}>
        <g className={styles.letter}>
          <rect className={styles.paper} x="26" y="44" width="124" height="80" rx="4" />
          <Names names={names} lines={ENVELOPE_LINES} y={60} />
        </g>
      </g>
      <path className={styles.pocket} d="M10 78 Q10 69 18 73 L82 107 Q88 110 94 107 L158 73 Q166 69 166 78 V140 Q166 148 158 148 H18 Q10 148 10 140 Z" />
      {sealed ? (
        <>
          <text className={styles.date} x="20" y="138">{date}</text>
          <g className={styles.sealStamp}>
            <g className={styles.seal}>
              <circle className={styles.wax} cx="88" cy="110" r="14" />
              <circle className={styles.waxRim} cx="88" cy="110" r="10.5" />
              <path className={styles.moon} d="M93.4 112.6 A6 6 0 1 1 86.2 104.4 A4.8 4.8 0 0 0 93.4 112.6 Z" />
            </g>
          </g>
        </>
      ) : null}
    </>
  )
}

export function JournalArt({ letter, running }: { letter: JournalLetter | undefined; running: boolean }): JSX.Element {
  const locale = useLocale()
  const names = letter?.names ?? []
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(letter?.date ?? new Date())
  return (
    <span className={styles.art} data-running={running || undefined}>
      <svg className={styles.drawing} viewBox="0 0 176 156" aria-hidden="true">
        {running || letter?.run ? <Envelope names={names} date={date} sealed={!running} /> : <Page names={names} date={date} />}
      </svg>
    </span>
  )
}
