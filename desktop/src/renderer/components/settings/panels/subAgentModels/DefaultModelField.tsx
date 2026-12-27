import { useEffect, useState, type JSX } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { useModelCatalog } from '../../../../hooks/useModelCatalog'
import { readConfigValue, useConfig } from '../../../../stores/configStore'
import { useModelCatalogStore } from '../../../../stores/modelCatalogStore'
import {
  cloneModelPreference,
  createManualModelPreference,
  findProviderPreference,
  readProviderPreferences,
  type ModelSelection,
  type ModelPreference
} from '../../../../../shared/modelPreference'
import {
  createCatalogDefaultPreference,
  normalizePreferenceForModel,
  PreferenceModelPicker
} from '../../../conversation/PreferenceModelPicker'
import type { ProviderInfoWire } from '../../providerInfo'
import { settingsLabelStyle, settingsSectionLabelStyle } from '../../settingsTypography'
import { SettingsTroubleNotice } from '../../SettingsTroubleNotice'
import { SegmentedControl } from '../../ui/SegmentedControl'
import { ProviderSelect } from '../../providers/ProviderSelect'
import { findProvider, providerTrouble } from './subAgentModels'
import styles from './SubAgentModels.module.css'

export interface DefaultModelFieldProps {
  mainProviderId: string
  mainPreference: ModelPreference
  providers: ProviderInfoWire[]
  disabled?: boolean
  onEditProvider?: (provider: ProviderInfoWire) => void
}

interface FieldProps extends DefaultModelFieldProps {
  kind: 'subagent' | 'conductor' | 'worker' | 'agent'
  current: ModelSelection | null
  persist: (value: ModelSelection | null) => void
  showProviderTrouble?: boolean
}

export function DefaultModelField({
  kind,
  current,
  persist,
  mainProviderId,
  mainPreference,
  providers,
  disabled = false,
  onEditProvider,
  showProviderTrouble = true
}: FieldProps): JSX.Element {
  const t = useT()
  const config = useConfig()
  const inputId = `settings-${kind}-model`
  const title = t(kind === 'worker' ? 'conductor.space.settings.workerModel'
    : kind === 'conductor' ? 'settings.llm.conductorModelTitle'
    : kind === 'agent' ? 'agentBuilder.model.model'
    : 'settings.llm.subAgentModelTitle')
  const [pendingProviderId, setPendingProviderId] = useState<string | null>(null)
  const [manualDraft, setManualDraft] = useState('')

  const custom = current != null || pendingProviderId != null
  const targetProviderId = pendingProviderId ?? current?.providerId ?? mainProviderId
  const catalog = useModelCatalog(targetProviderId, custom)
  const catalogLoading = custom && (catalog.status === 'loading' || catalog.status === 'idle')
  const manualFallback = custom && !catalogLoading && catalog.models.length === 0
  const shown = pendingProviderId != null
    ? createManualModelPreference(manualDraft)
    : current?.preference ?? mainPreference
  const preference = manualFallback ? { ...shown, model: manualDraft } : shown
  const trouble = showProviderTrouble && current ? providerTrouble(current.providerId, providers) : null
  const troubleProvider = trouble && current ? findProvider(providers, current.providerId) : undefined
  const troubleKey = kind === 'worker' ? 'conductor.space.settings.workerUnavailable'
    : kind === 'conductor' ? 'settings.llm.conductorProviderUnavailable'
    : kind === 'agent' ? 'agentBuilder.model.providerUnavailable'
    : trouble === 'missing' ? 'settings.llm.subAgentProviderMissing' : 'settings.llm.subAgentProviderSignedOut'

  useEffect(() => {
    setPendingProviderId(null)
  }, [mainProviderId])

  useEffect(() => {
    if (!pendingProviderId) setManualDraft(current?.preference.model ?? '')
  }, [current?.preference.model, pendingProviderId])

  useEffect(() => {
    if (pendingProviderId == null || catalog.status !== 'ready' || catalog.models.length === 0) return
    const mainForTarget = findProviderPreference(
      readProviderPreferences(readConfigValue(config, 'ProviderPreferences')),
      pendingProviderId
    )
    const listed = mainForTarget && catalog.models.some((model) => model.id === mainForTarget.model)
    const next = listed
      ? normalizePreferenceForModel(mainForTarget, catalog.models)
      : createCatalogDefaultPreference(catalog.models[0], '')
    setPendingProviderId(null)
    persist({ providerId: pendingProviderId, preference: next })
  }, [catalog.models, catalog.status, config, pendingProviderId, persist])

  function commitManualModel(): void {
    const model = manualDraft.trim()
    if (!model || (pendingProviderId == null && model === current?.preference.model)) return
    setPendingProviderId(null)
    persist({ providerId: targetProviderId, preference: { ...preference, model } })
  }

  return (
    <div className={styles.field}>
      <div className={styles.fieldHeader}>
        <label
          htmlFor={inputId}
          data-settings-label={kind === 'agent' ? '' : undefined}
          style={kind === 'agent' ? settingsLabelStyle() : { ...settingsSectionLabelStyle(), marginBottom: 0 }}
        >
          {title}
        </label>
        <SegmentedControl<'inherit' | 'custom'>
          value={custom ? 'custom' : 'inherit'}
          options={[
            { value: 'inherit', label: t('settings.llm.modelPreferenceInherit') },
            { value: 'custom', label: t('settings.llm.modelPreferenceCustom') }
          ]}
          onChange={(mode) => {
            setPendingProviderId(null)
            persist(mode === 'custom'
              ? { providerId: mainProviderId, preference: cloneModelPreference(mainPreference) }
              : null)
          }}
          disabled={disabled || (!custom && mainPreference.model.trim() === '')}
          ariaLabel={kind === 'subagent' ? t('settings.llm.subAgentPreferenceAria') : title}
        />
      </div>
      <div className={styles.selectionRow}>
        <ProviderSelect
          requireReady
          id={`settings-${kind}-provider`}
          value={targetProviderId}
          providers={providers}
          disabled={disabled || !custom}
          ariaLabel={t(kind === 'worker' ? 'conductor.space.settings.workerProvider'
            : kind === 'conductor' ? 'settings.llm.conductorProvider'
            : kind === 'agent' ? 'agentBuilder.model.provider'
            : 'settings.llm.subAgentProvider')}
          style={{ width: 200, flexShrink: 0 }}
          onValueChange={(providerId) => {
            if (providerId.toLowerCase() === targetProviderId.toLowerCase()) return
            setManualDraft('')
            setPendingProviderId(providerId)
          }}
        />
        <div className={styles.modelPicker}>
          <PreferenceModelPicker
            preference={preference}
            models={catalog.models}
            loading={catalogLoading}
            disabled={disabled || !custom}
            errorMessage={custom ? catalog.errorMessage : null}
            manualFallback={manualFallback}
            onRetry={() => void useModelCatalogStore.getState().loadIfNeeded(true, targetProviderId)}
            onChange={(next) => {
              if (manualFallback) {
                setManualDraft(next.model)
                return
              }
              persist({ providerId: targetProviderId, preference: normalizePreferenceForModel(next, catalog.models) })
            }}
            onManualCommit={commitManualModel}
            inputId={inputId}
            inputAriaLabel={title}
            placeholder={t(kind !== 'subagent' ? 'settings.llm.workspaceModelPlaceholder' : 'settings.llm.subAgentModelPlaceholder')}
          />
        </div>
      </div>
      {trouble && current && (
        <div className={styles.fieldNotice}>
          <SettingsTroubleNotice
            message={t(troubleKey, {
              name: troubleProvider?.displayName ?? current.providerId,
              provider: troubleProvider?.displayName ?? current.providerId
            })}
            action={troubleProvider && troubleProvider.managedBy !== 'modelService' && onEditProvider
              ? { label: t('settings.llm.subAgentModels.setUpProvider'), run: () => onEditProvider(troubleProvider) }
              : undefined}
          />
        </div>
      )}
    </div>
  )
}
