import { useCallback, useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useUIStore } from '../../stores/uiStore'
import type { DreamsSettings } from '../settings/panels/memory/useDreamsSettings'
import { SettingsBreadcrumb } from '../settings/SettingsBreadcrumb'
import { SettingsPanelShell } from '../settings/SettingsPanelShell'
import { SettingsTroubleNotice } from '../settings/SettingsTroubleNotice'
import { JournalCard } from './journal/JournalCard'
import { JournalPage } from './journal/JournalPage'
import { useTidyMemory } from './journal/useTidyMemory'
import type { PolicySetting } from './policy/policy'
import { PolicyGroup } from './policy/PolicyGroup'
import { PolicySettingEditor } from './policy/PolicySettingEditor'
import serif from './memorySerif.module.css'
import { useDreamRuns, useMemoryClient, usePolicyState, useStores } from './useMemoryData'
import styles from './MemorySettings.module.css'

export function MemorySettings({ memoryAvailable, dreamsAvailable, configAvailable, memoryEnabled, dreams, workspacePath, children }: {
  memoryAvailable: boolean
  dreamsAvailable: boolean
  configAvailable: boolean
  memoryEnabled: boolean
  dreams: DreamsSettings
  workspacePath: string
  children: ReactNode
}): JSX.Element {
  const t = useT()
  const configClient = useMemoryClient(configAvailable)
  const dreamsClient = useMemoryClient(dreamsAvailable)
  const policy = usePolicyState(configClient)
  const stores = useStores(useMemoryClient(memoryAvailable))
  const runs = useDreamRuns(dreamsClient)
  const { reload: reloadStores } = stores
  const { reload: reloadRuns } = runs
  const tidying = useTidyMemory(dreamsClient, useCallback(() => {
    reloadStores()
    reloadRuns()
  }, [reloadStores, reloadRuns]))
  const [page, setPage] = useState<PolicySetting | null>(null)
  const journalOpen = useUIStore((state) => state.memoryJournalOpen) && memoryAvailable
  const rootRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const scroller = rootRef.current?.closest('main')
    if (scroller) scroller.scrollTop = 0
  }, [page, journalOpen])

  useEffect(() => {
    if (journalOpen) useFeatureGuideStore.getState().settle('memoryJournal')
  }, [journalOpen])

  const back = (): void => setPage(null)

  const content = (): JSX.Element => {
    if (journalOpen) {
      return (
        <JournalPage
          stores={stores}
          runs={runs}
          tidying={tidying}
          settings={dreams}
          memoryEnabled={memoryEnabled}
          workspacePath={workspacePath}
          canTurnOn={dreamsAvailable && configAvailable && memoryEnabled}
          onBack={() => useUIStore.setState({ memoryJournalOpen: false })}
        />
      )
    }
    if (page && configClient && policy.value) {
      const title = t(`memory.policy.setting.${page}`)
      return (
        <SettingsPanelShell
          title={title}
          description={t(`memory.policy.setting.${page}.description`)}
          breadcrumb={<SettingsBreadcrumb parentLabel={t('settings.tab.personalization')} currentLabel={title} onBack={back} />}
        >
          <PolicySettingEditor client={configClient} state={policy.value} setting={page} onClose={back} onChanged={policy.reload} />
        </SettingsPanelShell>
      )
    }
    return (
      <div className={styles.stack}>
        {stores.value && runs.status !== 'loading' ? <JournalCard stores={stores.value} runs={runs.value ?? []} running={tidying.running} onOpen={() => useUIStore.setState({ memoryJournalOpen: true })} /> : null}
        {children}
        {configClient && policy.value ? <PolicyGroup client={configClient} state={policy.value} onEdit={setPage} onChanged={policy.reload} /> : null}
        {policy.status === 'error' ? <SettingsTroubleNotice message={policy.error} /> : null}
      </div>
    )
  }

  return <div ref={rootRef} className={serif.serif}>{content()}</div>
}
