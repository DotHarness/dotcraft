import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { useMemo, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import type { StoreContents } from '../data/stores'
import { EntryDate } from './EntryDate'
import { JournalArt } from './JournalArt'
import { latestLetter } from './journalDays'
import styles from './JournalCard.module.css'

export function JournalCard({ stores, runs, running, onOpen }: {
  stores: readonly StoreContents[]
  runs: readonly DreamsRunState[]
  running: boolean
  onOpen(): void
}): JSX.Element {
  const t = useT()
  const letter = useMemo(() => latestLetter(stores, runs), [stores, runs])
  return (
    <button type="button" className={styles.card} aria-label={t('memory.journal.title')} onClick={onOpen}>
      <span className={styles.cardText}>
        <span className={styles.cardDate}>{letter ? <EntryDate date={letter.date} /> : t('memory.journal.title')}</span>
        <span className={styles.cardSummary}>{letter ? letter.text || t('memory.journal.noChanges') : t('memory.journal.about')}</span>
      </span>
      <JournalArt letter={letter} running={running} />
    </button>
  )
}
