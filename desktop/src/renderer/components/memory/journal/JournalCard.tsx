import { useMemo, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { ProjectNotes } from '../MemoryNotes'
import { EntryDate } from './EntryDate'
import { JournalArt } from './JournalArt'
import { latestLetter } from './journalDays'
import type { JournalSource } from './journalScope'
import styles from './JournalCard.module.css'

export function JournalCard({ sources, running, onOpen }: {
  sources: readonly JournalSource[]
  running: boolean
  onOpen(): void
}): JSX.Element {
  const t = useT()
  const letter = useMemo(() => latestLetter(sources), [sources])
  const project = sources.length > 1 ? letter?.source?.project : undefined
  return (
    <button type="button" className={styles.card} aria-label={t('memory.journal.title')} onClick={onOpen}>
      <span className={styles.cardText}>
        <span className={styles.cardDate}>{letter ? <EntryDate date={letter.date} /> : t('memory.journal.title')}</span>
        <span className={styles.cardSummary}>{letter ? letter.text || t('memory.journal.noChanges') : t('memory.journal.about')}</span>
        {project ? <ProjectNotes project={project} /> : null}
      </span>
      <JournalArt letter={letter} running={running} />
    </button>
  )
}
