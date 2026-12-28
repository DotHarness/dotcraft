import { Moon } from 'lucide-react'
import { useMemo, type JSX } from 'react'
import { useLocale, useT } from '../../../contexts/LocaleContext'
import type { DreamsSettings } from '../../settings/panels/memory/useDreamsSettings'
import { Button } from '../../ui/Button'
import { Skeleton } from '../../ui/Skeleton'
import { memoryProjectLabel } from '../data/memoryProjects'
import { ProjectNotes } from '../MemoryNotes'
import { ActivityBand, type MemoryFigure } from './ActivityBand'
import { EntryDate } from './EntryDate'
import { JournalArt } from './JournalArt'
import type { JournalLetter } from './journalDays'
import { latestFailure, tidiedCount, type JournalSource } from './journalScope'
import { changedSince, memoryActivity, runDate } from './memoryActivity'
import styles from './JournalOpening.module.css'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export function JournalOpening({ sources, letter, loading, running, settings, canTurnOn, onTidy }: {
  sources: readonly JournalSource[]
  letter: JournalLetter | undefined
  loading: boolean
  running: boolean
  settings: DreamsSettings
  canTurnOn: boolean
  onTidy?(): void
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const failure = useMemo(() => latestFailure(sources), [sources])
  const off = canTurnOn && !settings.enabled
  const several = sources.length > 1
  const total = sources.flatMap(({ stores }) => stores).reduce((sum, { entries }) => sum + entries.length, 0)
  const tidied = tidiedCount(sources)
  const activity = useMemo(() => {
    const now = new Date()
    return { days: memoryActivity(sources, now), recent: changedSince(sources, now.getTime() - WEEK_MS) }
  }, [sources])
  const figures: MemoryFigure[] = [
    { label: t('memory.journal.memories'), value: total },
    { label: t('memory.journal.changedThisWeek'), value: activity.recent },
    ...(tidied > 0 ? [{ label: t('memory.journal.timesTidied'), value: tidied }] : [])
  ]

  const failureText = (): string | null => {
    if (!failure || running) return null
    const { source: { project }, run } = failure
    const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(runDate(run))
    const text = several && project
      ? t('memory.journal.failedIn', { project: memoryProjectLabel(project, t), date })
      : t('memory.journal.failed', { date })
    return run.message ? `${text} ${run.message}` : text
  }

  const story = (): JSX.Element => {
    if (loading) return <div className={styles.loading}><Skeleton height={24} width="40%" /><Skeleton height={14} /><Skeleton height={14} width="80%" /></div>
    const entry = running ? undefined : letter
    const project = several ? entry?.source?.project : undefined
    const failed = failureText()
    return (
      <>
        <h2 className={styles.date}>{running ? t('memory.journal.tidying') : <EntryDate date={entry?.date ?? new Date()} />}</h2>
        <p className={styles.summary}>
          {entry ? entry.text || t('memory.journal.noChanges') : t('memory.journal.about')}
        </p>
        {project ? <ProjectNotes project={project} /> : null}
        {failed ? <p className={styles.failed}>{failed}</p> : null}
        <div className={styles.actions}>
          {off ? (
            <>
              <Button variant="primary" size="sm" onClick={() => void settings.toggleEnabled(true)}>{t('memory.journal.turnOn')}</Button>
              <span className={styles.hint}>{t('memory.journal.invite')}</span>
            </>
          ) : onTidy && !running ? (
            <button type="button" className={styles.tidy} disabled={settings.settingsBusy} onClick={onTidy}><Moon size={14} aria-hidden />{t('memory.journal.tidyNow')}</button>
          ) : null}
        </div>
      </>
    )
  }

  return (
    <div className={styles.home}>
      <div className={styles.hero}>
        <div className={styles.text}>{story()}</div>
        {loading ? null : (
          <div className={styles.art}>
            <JournalArt letter={letter} running={running} />
          </div>
        )}
      </div>
      {total > 0 ? <ActivityBand figures={figures} days={activity.days} /> : null}
    </div>
  )
}
