import { useMemo, type JSX } from 'react'
import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { useT } from '../../contexts/LocaleContext'
import { Journal } from '../memory/journal/Journal'
import { JournalArt } from '../memory/journal/JournalArt'
import { latestLetter } from '../memory/journal/journalDays'
import { startOfDay } from '../memory/journal/memoryActivity'
import serif from '../memory/memorySerif.module.css'
import styles from './MemoryJournalScene.module.css'

const SAMPLE_TIME_MS = 16 * 60 * 60 * 1000

export function MemoryJournalScene(): JSX.Element {
  const t = useT()
  const { stores, runs } = useMemo(() => {
    const now = new Date()
    const run: DreamsRunState = {
      id: 'sample',
      status: 'succeeded',
      startedAt: now.toISOString(),
      endedAt: now.toISOString(),
      summary: t('featureGuides.memoryJournal.sampleSummary'),
      changes: { updated: ['answer-style.md', 'release-notes.md'], deleted: ['old-deploy.md'] }
    }
    return {
      runs: [run],
      stores: [{
        store: { key: 'workspace', kind: 'workspace' as const, scope: null, id: null, path: '', displayName: '', writable: true },
        entries: [
          { name: 'answer-style', description: '', modifiedAtMs: now.getTime() },
          { name: 'release-notes', description: '', modifiedAtMs: now.getTime() },
          { name: 'design-first', description: t('featureGuides.memoryJournal.sampleMemory'), modifiedAtMs: startOfDay(now, -1).getTime() + SAMPLE_TIME_MS }
        ].map((memory) => ({ ...memory, storeKey: 'workspace', fileName: `${memory.name}.md`, type: 'feedback', body: '' }))
      }]
    }
  }, [t])
  return (
    <div className={`${serif.serif} ${styles.scene}`} inert>
      <div className={styles.envelope}><JournalArt letter={latestLetter(stores, runs)} running={false} /></div>
      <div className={styles.sheet}><Journal stores={stores} runs={runs} query="" /></div>
    </div>
  )
}
