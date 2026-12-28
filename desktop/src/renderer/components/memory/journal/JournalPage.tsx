import { Search } from 'lucide-react'
import { useMemo, useState, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { addToast } from '../../../stores/toastStore'
import type { DreamsSettings } from '../../settings/panels/memory/useDreamsSettings'
import { SettingsBreadcrumb } from '../../settings/SettingsBreadcrumb'
import { SettingsPanelShell } from '../../settings/SettingsPanelShell'
import { SettingsTroubleNotice } from '../../settings/SettingsTroubleNotice'
import { Skeleton } from '../../ui/Skeleton'
import { memoryProjectLabel, type MemoryProject } from '../data/memoryProjects'
import { matchesSearch } from '../data/stores'
import type { ProjectMemories } from '../useMemoryData'
import { AskBar } from './AskBar'
import { Journal } from './Journal'
import { latestLetter } from './journalDays'
import { JournalOpening } from './JournalOpening'
import {
  hasPersonalStore, hasUntidiedMemory, isScopeLoading, journalSources, projectScope, projectsInScope, searchSources, type JournalScope
} from './journalScope'
import { ScopePicker } from './ScopePicker'
import type { TidyMemory } from './useTidyMemory'
import styles from './JournalPage.module.css'

export function JournalPage({ projects, memories, tidying, settings, memoryEnabled, canTurnOn, workspacePath, onBack }: {
  projects: readonly MemoryProject[]
  memories: ProjectMemories
  tidying: TidyMemory
  settings: DreamsSettings
  memoryEnabled: boolean
  canTurnOn: boolean
  workspacePath: string
  onBack(): void
}): JSX.Element {
  const t = useT()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<JournalScope>('all')
  const personal = hasPersonalStore(projects, memories.values)
  const chosen = projects.find((project) => projectScope(project) === picked)
  const scope = chosen || (picked === 'personal' && personal) ? picked : 'all'

  const covered = projectsInScope(projects, scope)
  const sources = useMemo(() => journalSources(projects, memories.values, scope), [projects, memories.values, scope])
  const found = useMemo(
    () => searchSources(sources, query, (project) => memoryProjectLabel(project, t), (entry) => matchesSearch(entry, query)),
    [sources, query, t]
  )
  const letter = useMemo(() => latestLetter(sources), [sources])
  const loading = isScopeLoading(projects, memories.values, scope)
  const failed = covered.filter(({ key }) => memories.values.get(key)?.status === 'error')
  const running = scope !== 'personal' && covered.some(({ key }) => tidying.isRunning(key))
  const tidyable = scope === 'personal' ? [] : covered.filter(({ key }) => tidying.isEnabled(key))
  const foreground = projects.find((project) => project.foreground)

  const tidy = (): void => {
    const targets = scope === 'all'
      ? tidyable.filter(({ key }) => {
          const memory = memories.values.get(key)
          return memory != null && hasUntidiedMemory(memory)
        })
      : tidyable
    if (targets.length === 0) addToast(t('memory.journal.runSkipped'))
    else void tidying.run(targets.map(({ key }) => key))
  }

  return (
    <SettingsPanelShell
      title={t('memory.journal.title')}
      breadcrumb={(
        <SettingsBreadcrumb
          parentLabel={t('settings.tab.personalization')}
          currentLabel={t('memory.journal.title')}
          onBack={onBack}
        />
      )}
      action={<ScopePicker projects={projects} personal={personal} value={scope} onChange={setPicked} />}
    >
      <div className={styles.journal}>
        <JournalOpening
          sources={sources}
          letter={letter}
          loading={loading}
          running={running}
          settings={settings}
          canTurnOn={canTurnOn && scope !== 'personal' && (!chosen || chosen.computer === foreground?.computer)}
          onTidy={tidyable.length > 0 ? tidy : undefined}
        />
        {failed.map(({ key, summary }) => (
          <SettingsTroubleNotice
            key={key}
            message={t('memory.journal.loadFailed', { project: memoryProjectLabel(summary, t) })}
            action={{ label: t('common.retry'), run: () => memories.reload(key) }}
          />
        ))}
        {loading ? <Skeleton height={180} /> : (
          <>
            {sources.some(({ stores, runs }) => runs.length > 0 || stores.some(({ entries }) => entries.length > 0)) ? (
              <label className={styles.search}>
                <Search size={14} aria-hidden />
                <input
                  className={styles.searchInput}
                  value={query}
                  placeholder={t('memory.journal.search')}
                  aria-label={t('memory.journal.search')}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
            ) : null}
            <Journal
              sources={found}
              filtering={query.trim() !== ''}
              featuredRun={running ? undefined : letter?.run}
            />
            {memoryEnabled ? <AskBar project={chosen} workspacePath={workspacePath} /> : null}
          </>
        )}
      </div>
    </SettingsPanelShell>
  )
}
