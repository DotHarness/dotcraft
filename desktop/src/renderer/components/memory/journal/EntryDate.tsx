import type { JSX } from 'react'
import { useLocale } from '../../../contexts/LocaleContext'
import { startOfDay } from './memoryActivity'
import styles from './EntryDate.module.css'

const DAY_MS = 24 * 60 * 60 * 1000

export function EntryDate({ date }: { date: Date }): JSX.Element {
  const locale = useLocale()
  const daysAgo = Math.round((startOfDay(new Date()).getTime() - startOfDay(date).getTime()) / DAY_MS)
  const day = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(date)
  if (daysAgo > 1) return <>{day}</>
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-daysAgo, 'day')
  return <>{relative.charAt(0).toLocaleUpperCase(locale) + relative.slice(1)} <span className={styles.dim}>{day}</span></>
}
