import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { Moon } from 'lucide-react'
import { useMemo, type JSX } from 'react'
import { useLocale, useT } from '../../../contexts/LocaleContext'
import { memoryName } from '../data/memoryFile'
import { openMemoryDialog } from '../memoryDialogStore'
import { ProjectNotes } from '../MemoryNotes'
import { MemoryLine } from './MemoryLine'
import { buildJournal, type JournalDay, type JournalItem } from './journalDays'
import type { JournalSource } from './journalScope'
import { runStoreKey } from './memoryActivity'
import styles from './Journal.module.css'

function RunEntry({ item, featured, when }: {
  item: Extract<JournalItem, { kind: 'run' }>
  featured: boolean
  when: string
}): JSX.Element {
  const t = useT()
  const storeKey = runStoreKey(item.run)
  const { key: projectKey, project, stores } = item.source
  const entries = stores.find(({ store }) => store.key === storeKey)?.entries ?? []
  const count = item.memories.length
  return (
    <div className={styles.run}>
      <div className={styles.runHead}>
        <span className={styles.runTitle}><Moon size={14} aria-hidden />{t(count === 1 ? 'memory.journal.tidied.one' : 'memory.journal.tidied', { count })}</span>
        <span className={styles.when}>{when}</span>
        {project ? <span className={styles.runOwner}><ProjectNotes project={project} /></span> : null}
        {item.run.summary && !featured ? <span className={styles.runSummary}>{item.run.summary}</span> : null}
      </div>
      <ul className={styles.slips}>
        {item.memories.map(({ fileName }) => {
          const entry = entries.find((candidate) => candidate.fileName === fileName)
          return (
            <li key={fileName}>
              {entry
                ? <button type="button" className={styles.slip} onClick={() => openMemoryDialog({ projectKey, storeKey, fileName })}>{entry.name}</button>
                : <span className={styles.slip} data-gone>{memoryName(fileName)}</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export function Journal({ sources, filtering = false, featuredRun }: {
  sources: readonly JournalSource[]
  filtering?: boolean
  featuredRun?: DreamsRunState
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const days = useMemo(() => buildJournal(sources), [sources])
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
              <li key={item.kind === 'run' ? `run:${item.source.key}/${item.run.id}` : `${item.source.key}/${item.store.key}/${item.entry.fileName}`} className={styles.item} data-kind={item.kind}>
                {item.kind === 'run' ? (
                  <RunEntry item={item} featured={!filtering && item.run === featuredRun} when={format.time.format(item.at)} />
                ) : (
                  <MemoryLine
                    entry={item.entry}
                    store={item.store}
                    project={item.source.project}
                    when={format.time.format(item.at)}
                    onOpen={() => openMemoryDialog({ projectKey: item.source.key, storeKey: item.store.key, fileName: item.entry.fileName })}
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
