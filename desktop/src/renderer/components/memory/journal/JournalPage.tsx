import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { Search } from 'lucide-react'
import { useMemo, useState, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { stageChatDraft } from '../../conversation/skillRequestDraft'
import type { DreamsSettings } from '../../settings/panels/memory/useDreamsSettings'
import { SettingsBreadcrumb } from '../../settings/SettingsBreadcrumb'
import { SettingsPanelShell } from '../../settings/SettingsPanelShell'
import { SettingsTroubleNotice } from '../../settings/SettingsTroubleNotice'
import { Skeleton } from '../../ui/Skeleton'
import type { StoreContents } from '../data/stores'
import type { MemoryType } from '../policy/policy'
import type { Loaded } from '../useMemoryData'
import { useStoreLabel } from '../useStoreLabel'
import { AskBar } from './AskBar'
import { Journal } from './Journal'
import { JournalOpening } from './JournalOpening'
import { succeededRuns } from './memoryActivity'
import type { TidyMemory } from './useTidyMemory'
import styles from './JournalPage.module.css'

export function JournalPage({ stores, runs, tidying, settings, canTurnOn, types, onBack }: {
  stores: Loaded<StoreContents[]>
  runs: Loaded<DreamsRunState[]>
  tidying: TidyMemory
  settings: DreamsSettings
  canTurnOn: boolean
  types: readonly MemoryType[]
  onBack(): void
}): JSX.Element {
  const t = useT()
  const label = useStoreLabel()
  const [query, setQuery] = useState('')
  const declaredTypes = useMemo(() => new Set(types.map((type) => type.name)), [types])
  const contents = stores.value
  const listedRuns = runs.value ?? []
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
        <JournalOpening stores={stores} runs={runs} tidying={tidying} settings={settings} canTurnOn={canTurnOn} />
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
              declaredTypes={declaredTypes}
              query={query}
              featuredRunId={tidying.running ? undefined : succeededRuns(listedRuns)[0]?.id}
              storeLabel={label}
            />
            <AskBar onAsk={(prompt) => stageChatDraft(prompt, [{ type: 'text', value: prompt }])} />
          </>
        ) : null}
      </div>
    </SettingsPanelShell>
  )
}
