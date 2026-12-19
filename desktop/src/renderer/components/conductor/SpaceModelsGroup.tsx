import { useEffect, useMemo, useState, type JSX } from 'react'
import type { ModelSelection } from '../../../shared/modelPreference'
import { withConductorModel, type ConductorScope, type OwnedThreadRecord } from '../../../shared/ownedThreads'
import { isRemoteProjectKey } from '../../../shared/workspaceProjectKey'
import { useT } from '../../contexts/LocaleContext'
import { useModelCatalog } from '../../hooks/useModelCatalog'
import { useConfig, useConfigStore } from '../../stores/configStore'
import { useConnectionStore } from '../../stores/connectionStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useProvidersStore } from '../../stores/providersStore'
import { useThreadStore } from '../../stores/threadStore'
import { refreshThreadContextUsage } from '../../utils/threadContextUsage'
import { resolveWorkspaceProviderFromConfig } from '../../utils/workspaceCoreConfig'
import { readWorkspacePreference } from '../conversation/composerModelConfiguration'
import { createCatalogDefaultPreference } from '../conversation/PreferenceModelPicker'
import { DefaultModelField } from '../settings/panels/subAgentModels/DefaultModelField'
import { normalizeProviderList } from '../settings/providerInfo'
import { SettingsEmptyRow, SettingsGroup } from '../settings/SettingsGroup'
import { WorkspaceResourceNotice } from '../settings/WorkspaceResourceNotice'
import { updateConductorSpace } from './conductorThread'
import styles from './SpaceSettingsDialog.module.css'

export function SpaceModelsGroup({ record, scope }: { record: OwnedThreadRecord; scope: ConductorScope }): JSX.Element | null {
  const t = useT()
  const config = useConfig()
  const configError = useConfigStore((state) => state.error)
  const local = useConnectionStore((state) => state.status === 'connected' && !isRemoteProjectKey(state.connectionKey ?? '')
    && state.capabilities?.providerManagement === true && state.capabilities.workspaceConfigManagement === true)
  const providerStatus = useProvidersStore((state) => state.status)
  useEffect(() => {
    if (local && providerStatus === 'idle') void useProvidersStore.getState().reload()
  }, [local, providerStatus])
  const list = useProvidersStore((state) => state.listResult)
  const providers = useMemo(() => normalizeProviderList(list), [list])
  const providerError = useProvidersStore((state) => state.error)
  const providerId = resolveWorkspaceProviderFromConfig(config ?? {})
  const remembered = readWorkspacePreference(config ?? {}, providerId)
  const catalog = useModelCatalog(providerId, Boolean(local && providerId && !remembered))
  const main = remembered ?? createCatalogDefaultPreference(catalog.models[0], '')
  const [saving, setSaving] = useState(false)

  async function save(role: 'conductorModel' | 'workerModel', next: ModelSelection | null): Promise<void> {
    setSaving(true)
    const saved = await updateConductorSpace(record, { [role]: next ?? undefined })
    setSaving(false)
    if (!saved || role !== 'conductorModel') return
    if (next) useFeatureGuideStore.getState().settle('conductorModel')
    const { activeThread, setActiveThread } = useThreadStore.getState()
    if (activeThread?.id !== record.threadId) return
    const configuration = withConductorModel(activeThread.configuration ?? {}, next)
    setActiveThread({ ...activeThread, configuration })
    void refreshThreadContextUsage(record.threadId).catch(() => {})
  }

  if (!local) return null
  const title = t('settings.llm.segments.models')
  if (configError || providerError) {
    return (
      <SettingsGroup title={title} flush>
        <WorkspaceResourceNotice providerError={providerError} onRetryProviders={() => void useProvidersStore.getState().reload()} />
      </SettingsGroup>
    )
  }
  if (!list || !config || (!providers.length && !scope.conductorModel && !scope.workerModel)) {
    return (
      <SettingsGroup title={title}>
        <SettingsEmptyRow>{t(!list || !config ? 'settings.llm.providersLoading' : 'settings.llm.emptyProvidersTitle')}</SettingsEmptyRow>
      </SettingsGroup>
    )
  }
  const defaults = { mainProviderId: providerId, mainPreference: main, providers, disabled: saving }
  return (
    <SettingsGroup title={title} flush>
      <div className={styles.models}>
        <DefaultModelField
          kind="conductor"
          current={scope.conductorModel ?? null}
          {...defaults}
          persist={(next) => void save('conductorModel', next)}
        />
        <DefaultModelField
          kind="worker"
          current={scope.workerModel ?? null}
          {...defaults}
          persist={(next) => void save('workerModel', next)}
        />
      </div>
    </SettingsGroup>
  )
}
