import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { Moon } from 'lucide-react'
import { useMemo, type JSX } from 'react'
import { useLocale, useT } from '../../../contexts/LocaleContext'
import type { DreamsSettings } from '../../settings/panels/memory/useDreamsSettings'
import { Button } from '../../ui/Button'
import { Skeleton } from '../../ui/Skeleton'
import type { StoreContents } from '../data/stores'
import type { Loaded } from '../useMemoryData'
import { ActivityBand, type MemoryFigure } from './ActivityBand'
import { EntryDate } from './EntryDate'
import { JournalArt } from './JournalArt'
import type { JournalLetter } from './journalDays'
import { changedSince, memoryActivity, newestFirst, runDate, succeededRuns } from './memoryActivity'
import type { TidyMemory } from './useTidyMemory'
import styles from './JournalOpening.module.css'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export function JournalOpening({ letter, stores, runs: dreams, tidying, settings, canTurnOn }: {
  letter: JournalLetter | undefined
  stores: Loaded<StoreContents[]>
  runs: Loaded<DreamsRunState[]>
  tidying: TidyMemory
  settings: DreamsSettings
  canTurnOn: boolean
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const runs = useMemo(() => succeededRuns(dreams.value ?? []), [dreams.value])
  const newest = newestFirst(dreams.value ?? [])[0]
  const { running } = tidying
  const off = canTurnOn && !settings.enabled
  const contents = stores.value
  const loading = dreams.status === 'loading' || stores.status === 'loading'
  const total = contents?.reduce((sum, { entries }) => sum + entries.length, 0) ?? 0
  const activity = useMemo(() => {
    if (!contents) return null
    const now = new Date()
    return { days: memoryActivity(contents, runs, now), recent: changedSince(contents, now.getTime() - WEEK_MS) }
  }, [contents, runs])
  const figures: MemoryFigure[] = [
    { label: t('memory.journal.memories'), value: total },
    { label: t('memory.journal.changedThisWeek'), value: activity?.recent ?? 0 },
    ...(runs.length > 0 ? [{ label: t('memory.journal.timesTidied'), value: runs.length }] : [])
  ]

  const story = (): JSX.Element => {
    if (loading) return <div className={styles.loading}><Skeleton height={24} width="40%" /><Skeleton height={14} /><Skeleton height={14} width="80%" /></div>
    const entry = running ? undefined : letter
    return (
      <>
        <h2 className={styles.date}>{running ? t('memory.journal.tidying') : <EntryDate date={entry?.date ?? new Date()} />}</h2>
        <p className={styles.summary}>
          {entry ? entry.text || t('memory.journal.noChanges') : t('memory.journal.about')}
        </p>
        {newest?.status === 'failed' && !running ? (
          <p className={styles.failed}>
            {t('memory.journal.failed', { date: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(runDate(newest)) })}
            {newest.message ? ` ${newest.message}` : ''}
          </p>
        ) : null}
        <div className={styles.actions}>
          {off ? (
            <>
              <Button variant="primary" size="sm" onClick={() => void settings.toggleEnabled(true)}>{t('memory.journal.turnOn')}</Button>
              <span className={styles.hint}>{t('memory.journal.invite')}</span>
            </>
          ) : settings.enabled && !running ? (
            <button type="button" className={styles.tidy} disabled={settings.settingsBusy} onClick={() => void tidying.run()}><Moon size={14} aria-hidden />{t('memory.journal.tidyNow')}</button>
          ) : null}
        </div>
      </>
    )
  }

  return (
    <div className={styles.home}>
      <div className={styles.hero} data-art={loading || contents != null || undefined}>
        <div className={styles.text}>{story()}</div>
        {contents && !loading ? (
          <div className={styles.art}>
            <JournalArt letter={letter} running={running} />
          </div>
        ) : null}
      </div>
      {activity && total > 0 ? <ActivityBand figures={figures} days={activity.days} /> : null}
    </div>
  )
}
