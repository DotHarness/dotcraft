import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { Search } from 'lucide-react'
import { useMemo, useState, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import type { DreamsSettings } from '../../settings/panels/memory/useDreamsSettings'
import { SettingsBreadcrumb } from '../../settings/SettingsBreadcrumb'
import { SettingsPanelShell } from '../../settings/SettingsPanelShell'
import { SettingsTroubleNotice } from '../../settings/SettingsTroubleNotice'
import { Skeleton } from '../../ui/Skeleton'
import type { StoreContents } from '../data/stores'
import type { Loaded } from '../useMemoryData'
import { AskBar } from './AskBar'
import { Journal } from './Journal'
import { latestLetter } from './journalDays'
import { JournalOpening } from './JournalOpening'
import type { TidyMemory } from './useTidyMemory'
import styles from './JournalPage.module.css'

export function JournalPage({ stores, runs, tidying, settings, memoryEnabled, canTurnOn, workspacePath, onBack }: {
  stores: Loaded<StoreContents[]>
  runs: Loaded<DreamsRunState[]>
  tidying: TidyMemory
  settings: DreamsSettings
  memoryEnabled: boolean
  canTurnOn: boolean
  workspacePath: string
  onBack(): void
}): JSX.Element {
  const t = useT()
  const [query, setQuery] = useState('')
  const contents = stores.value
  const listedRuns = useMemo(() => runs.value ?? [], [runs.value])
  const letter = useMemo(() => contents ? latestLetter(contents, listedRuns) : undefined, [contents, listedRuns])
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
    >
      <div className={styles.journal}>
        <JournalOpening letter={letter} stores={stores} runs={runs} tidying={tidying} settings={settings} canTurnOn={canTurnOn} />
        {stores.status === 'error' ? <SettingsTroubleNotice message={stores.error} /> : null}
        {stores.status === 'loading' ? <Skeleton height={180} /> : null}
        {contents ? (
          <>
            {listedRuns.length > 0 || contents.some(({ entries }) => entries.length > 0) ? (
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
              stores={contents}
              runs={listedRuns}
              query={query}
              featuredRunId={tidying.running ? undefined : letter?.run?.id}
            />
            {memoryEnabled ? <AskBar workspacePath={workspacePath} /> : null}
          </>
        ) : null}
      </div>
    </SettingsPanelShell>
  )
}
