import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import type { JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { DreamEnvelope } from './DreamEnvelope'
import { EntryDate } from './EntryDate'
import { runDate, succeededRuns } from './memoryActivity'
import styles from './JournalCard.module.css'

export function JournalCard({ runs, running, onOpen }: {
  runs: readonly DreamsRunState[]
  running: boolean
  onOpen(): void
}): JSX.Element {
  const t = useT()
  const latest = succeededRuns(runs)[0]
  return (
    <button type="button" className={styles.card} aria-label={t('memory.journal.title')} onClick={onOpen}>
      <span className={styles.cardText}>
        <span className={styles.cardDate}>{latest ? <EntryDate date={runDate(latest)} /> : t('memory.journal.title')}</span>
        <span className={styles.cardSummary}>{latest ? latest.summary || t('memory.journal.noChanges') : t('memory.journal.about')}</span>
      </span>
      <DreamEnvelope letter={latest} running={running} />
    </button>
  )
}
