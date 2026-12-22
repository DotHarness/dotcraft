import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { Moon } from 'lucide-react'
import { useMemo, type JSX } from 'react'
import { useLocale, useT } from '../../../contexts/LocaleContext'
import { memoryName } from '../data/memoryFile'
import { matchesSearch, type MemoryStore, type StoreContents } from '../data/stores'
import { openMemoryDialog } from '../memoryDialogStore'
import { MemoryLine } from './MemoryLine'
import { buildJournal, type JournalDay, type JournalItem } from './journalDays'
import { runStoreKey } from './memoryActivity'
import styles from './Journal.module.css'

function RunEntry({ item, stores, featured, when }: {
  item: Extract<JournalItem, { kind: 'run' }>
  stores: readonly StoreContents[]
  featured: boolean
  when: string
}): JSX.Element {
  const t = useT()
  const storeKey = runStoreKey(item.run)
  const entries = stores.find(({ store }) => store.key === storeKey)?.entries ?? []
  const count = item.memories.length
  return (
    <div className={styles.run}>
      <div className={styles.runHead}>
        <span className={styles.runTitle}><Moon size={14} aria-hidden />{t(count === 1 ? 'memory.journal.tidied.one' : 'memory.journal.tidied', { count })}</span>
        <span className={styles.when}>{when}</span>
        {item.run.summary && !featured ? <span className={styles.runSummary}>{item.run.summary}</span> : null}
      </div>
      <ul className={styles.slips}>
        {item.memories.map(({ fileName }) => {
          const entry = entries.find((candidate) => candidate.fileName === fileName)
          return (
            <li key={fileName}>
              {entry
                ? <button type="button" className={styles.slip} onClick={() => openMemoryDialog({ storeKey, fileName })}>{entry.name}</button>
                : <span className={styles.slip} data-gone>{memoryName(fileName)}</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export function Journal({ stores, runs, declaredTypes, query, featuredRunId, storeLabel }: {
  stores: readonly StoreContents[]
  runs: readonly DreamsRunState[]
  declaredTypes: ReadonlySet<string>
  query: string
  featuredRunId?: string
  storeLabel(store: MemoryStore): string
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const filtering = query.trim() !== ''
  const days = useMemo(() => buildJournal(
    stores.map((contents) => ({ ...contents, entries: contents.entries.filter((entry) => matchesSearch(entry, query)) })),
    runs.filter((run) => (run.summary ?? '').toLowerCase().includes(query.trim().toLowerCase()))
  ), [stores, runs, query])
  const format = useMemo(() => ({
    day: new Intl.DateTimeFormat(locale, { day: 'numeric' }),
    month: new Intl.DateTimeFormat(locale, { month: 'short' }),
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'short' }),
    monthWithYear: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short' }),
    time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
  }), [locale])

  if (days.length === 0) {
    return <p className={styles.empty}>{t(filtering ? 'memory.journal.noMatches' : 'memory.journal.empty')}</p>
  }

  const numeral = (date: Date): string => format.day.formatToParts(date).find((part) => part.type === 'day')?.value ?? String(date.getDate())
  const thisYear = new Date().getFullYear()
  const dayLabel = ({ date }: JournalDay): string => date.getFullYear() === thisYear ? `${format.month.format(date)} · ${format.weekday.format(date)}` : format.monthWithYear.format(date)

  return (
    <ol className={styles.journal}>
      {days.map((day) => (
        <li key={day.date.getTime()} className={styles.day}>
          <h2 className={styles.date}>
            <span className={styles.numeral}>{numeral(day.date)}</span>
            <span className={styles.month}>{dayLabel(day)}</span>
          </h2>
          <ul className={styles.page}>
            {day.items.map((item) => (
              <li key={item.kind === 'run' ? `run:${item.run.id}` : `${item.store.key}/${item.entry.fileName}`} className={styles.item} data-kind={item.kind}>
                {item.kind === 'run' ? (
                  <RunEntry item={item} stores={stores} featured={!filtering && item.run.id === featuredRunId} when={format.time.format(item.at)} />
                ) : (
                  <MemoryLine
                    entry={item.entry}
                    declared={declaredTypes.has(item.entry.type)}
                    store={storeLabel(item.store)}
                    when={format.time.format(item.at)}
                    onOpen={() => openMemoryDialog({ storeKey: item.store.key, fileName: item.entry.fileName })}
                  />
                )}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  )
}
