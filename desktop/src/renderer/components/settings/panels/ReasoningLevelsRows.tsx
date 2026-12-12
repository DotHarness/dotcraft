import { useEffect, type JSX } from 'react'
import { SELECTABLE_REASONING_LEVELS, type VisibleReasoningEffort } from '../../../../shared/reasoningVisibility'
import type { MessageKey } from '../../../../shared/locales'
import { useT } from '../../../contexts/LocaleContext'
import { useModelCatalog } from '../../../hooks/useModelCatalog'
import { useComposerPreferencesStore } from '../../../stores/composerPreferencesStore'
import { useConnectionStore } from '../../../stores/connectionStore'
import { useModelCatalogStore } from '../../../stores/modelCatalogStore'
import { useProvidersStore } from '../../../stores/providersStore'
import { addToast } from '../../../stores/toastStore'
import { Checkbox } from '../../ui/Checkbox'
import { PillDropdown } from '../../ui/PillDropdown'
import { PillSwitch } from '../../ui/PillSwitch'
import { SettingsRow } from '../SettingsGroup'

const levelLabelKeys: Record<(typeof SELECTABLE_REASONING_LEVELS)[number], MessageKey> = {
  low: 'composer.reasoning.low',
  medium: 'composer.reasoning.medium',
  high: 'composer.reasoning.high',
  extraHigh: 'composer.reasoning.extraHigh',
  max: 'composer.reasoning.max',
  ultra: 'composer.reasoning.ultra'
}

export function ReasoningLevelsRows(): JSX.Element {
  const t = useT()
  const visible = useComposerPreferencesStore((state) => state.visibleReasoningEfforts)
  useModelCatalog()
  const catalogs = useModelCatalogStore((state) => state.catalogs)
  const catalogScope = useModelCatalogStore((state) => state.scope)
  const catalogScopeKey = useModelCatalogStore((state) => state.scopeKey)
  const catalogRevision = useModelCatalogStore((state) => state.revision)
  const providers = useProvidersStore((state) => state.providers)
  const providersStatus = useProvidersStore((state) => state.status)
  const providerManagementAvailable = useConnectionStore((state) =>
    state.status === 'connected' && state.capabilities?.providerManagement === true
  )
  const catalogAvailable = useConnectionStore((state) =>
    state.status === 'connected'
    && state.capabilities?.modelCatalogManagement === true
    && catalogScope != null
    && state.connectionKey === catalogScope.connectionKey
    && state.connectionId === catalogScope.connectionId
  )

  useEffect(() => {
    if (providerManagementAvailable && providersStatus === 'idle') {
      void useProvidersStore.getState().reload()
    }
  }, [providerManagementAvailable, providersStatus])

  useEffect(() => {
    if (!catalogAvailable || !catalogScopeKey) return
    const store = useModelCatalogStore.getState()
    if (store.scopeKey !== catalogScopeKey) return
    for (const provider of providers) {
      void store.loadIfNeeded(false, provider.id)
    }
  }, [catalogAvailable, catalogRevision, catalogScopeKey, providers])

  const configuredProviderIds = providerManagementAvailable && providersStatus === 'ready'
    ? new Set(providers.map((provider) => provider.id.toLowerCase()))
    : null
  const persistentAdvertised = Array.from(catalogs.values()).some((catalog) =>
    (configuredProviderIds === null || (catalog.providerId !== null && configuredProviderIds.has(catalog.providerId.toLowerCase())))
    && catalog.models.some((model) =>
      model.reasoning?.supportedEfforts.some((option) => option.effort === 'persistent')
    )
  )
  const levelCount = visible.filter((effort) => effort !== 'persistent').length

  function save(next: VisibleReasoningEffort[]): void {
    void useComposerPreferencesStore.getState().saveVisibleReasoningEfforts(next).catch((error: unknown) => {
      addToast(t('settings.saveFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    })
  }

  function toggle(effort: VisibleReasoningEffort, on: boolean): void {
    save(on ? [...visible, effort] : visible.filter((item) => item !== effort))
  }

  return (
    <>
      <SettingsRow
        label={t('settings.general.reasoningLevels')}
        description={t('settings.general.reasoningLevelsHint')}
        control={
          <PillDropdown
            label={t('settings.general.reasoningLevelsSelected', { count: levelCount })}
            ariaLabel={t('settings.general.reasoningLevels')}
          >
            {() => (
              <div role="group" aria-label={t('settings.general.reasoningLevels')} style={{ display: 'grid', gap: '2px', padding: '4px' }}>
                {SELECTABLE_REASONING_LEVELS.map((effort) => (
                  <Checkbox
                    key={effort}
                    checked={visible.includes(effort)}
                    // Keep one level so the picker always has a scale.
                    disabled={levelCount === 1 && visible.includes(effort)}
                    label={t(levelLabelKeys[effort])}
                    onChange={(checked) => toggle(effort, checked)}
                    style={{ padding: '6px 8px' }}
                  />
                ))}
              </div>
            )}
          </PillDropdown>
        }
      />
      {persistentAdvertised && (
        <SettingsRow
          label={t('settings.general.persistentMode')}
          description={t('settings.general.persistentModeHint')}
          control={
            <PillSwitch
              checked={visible.includes('persistent')}
              aria-label={t('settings.general.persistentMode')}
              onChange={(checked) => toggle('persistent', checked)}
            />
          }
        />
      )}
    </>
  )
}
