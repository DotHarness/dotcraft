import { useMemo, useState, type JSX } from 'react'
import { useLocale, useT } from '../../../contexts/LocaleContext'
import { ACTIVITY_WEEKS, type ActivityDay } from './memoryActivity'
import styles from './ActivityBand.module.css'

const CELL = 10
const STEP = 13

export interface MemoryFigure {
  label: string
  value: number
}

function level(count: number): number {
  return Math.min(4, count)
}

export function ActivityBand({ figures, days }: { figures: readonly MemoryFigure[]; days: readonly ActivityDay[] }): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const [active, setActive] = useState<ActivityDay | null>(null)
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }), [locale])
  const describe = ({ date, count }: ActivityDay): string => {
    const key = count === 0 ? 'memory.journal.day.none' : count === 1 ? 'memory.journal.day.one' : 'memory.journal.day'
    return t(key, { date: dateFormat.format(date), count: count.toLocaleString(locale) })
  }
  const title = t('memory.journal.activity', { weeks: ACTIVITY_WEEKS })

  return (
    <div className={styles.band}>
      <dl className={styles.figures}>
        {figures.map((figure) => (
          <div key={figure.label} className={styles.figure}>
            <dt className={styles.label}>{figure.label}</dt>
            <dd className={styles.value}>{figure.value.toLocaleString(locale)}</dd>
          </div>
        ))}
      </dl>
      <div className={styles.activity}>
        <svg
          width={ACTIVITY_WEEKS * STEP - (STEP - CELL)}
          height={7 * STEP - (STEP - CELL)}
          role="img"
          aria-label={title}
          onMouseLeave={() => setActive(null)}
        >
          {days.map((day, index) => (
            <rect
              key={day.date.getTime()}
              className={styles.cell}
              data-level={level(day.count)}
              x={Math.floor(index / 7) * STEP}
              y={(index % 7) * STEP}
              width={CELL}
              height={CELL}
              rx={2}
              onMouseEnter={() => setActive(day)}
            />
          ))}
        </svg>
        <div className={styles.caption} aria-hidden="true">{active ? describe(active) : title}</div>
      </div>
    </div>
  )
}
