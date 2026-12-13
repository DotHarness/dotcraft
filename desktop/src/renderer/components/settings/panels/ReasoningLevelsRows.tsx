import { useEffect, useState, type JSX } from 'react'
import { Check } from 'lucide-react'
import {
  DEFAULT_VISIBLE_REASONING_EFFORTS,
  SELECTABLE_REASONING_LEVELS,
  type VisibleReasoningEffort
} from '../../../../shared/reasoningVisibility'
import type { MessageKey } from '../../../../shared/locales'
import { useT } from '../../../contexts/LocaleContext'
import { useModelCatalog } from '../../../hooks/useModelCatalog'
import { useComposerPreferencesStore } from '../../../stores/composerPreferencesStore'
import { useConnectionStore } from '../../../stores/connectionStore'
import { useModelCatalogStore } from '../../../stores/modelCatalogStore'
import { tryNormalizeProviderProtocol } from '../../../../shared/providerProtocols'
import { useProvidersStore } from '../../../stores/providersStore'
import { addToast } from '../../../stores/toastStore'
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

const DEFAULT_LEVEL_SET = new Set<VisibleReasoningEffort>(DEFAULT_VISIBLE_REASONING_EFFORTS)

function ReasoningMenuItem({
  label,
  role,
  checked,
  disabled = false,
  muted = false,
  onSelect
}: {
  label: string
  role: 'menuitem' | 'menuitemcheckbox'
  checked?: boolean
  disabled?: boolean
  muted?: boolean
  onSelect: () => void
}): JSX.Element {
  const [hover, setHover] = useState(false)
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === 'menuitemcheckbox' ? checked : undefined}
      disabled={disabled}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={onSelect}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        border: 'none',
        borderRadius: '8px',
        padding: '7px 9px',
        background: hover && !disabled ? 'var(--sidebar-control-hover)' : 'transparent',
        color: muted ? 'var(--text-secondary)' : checked ? 'var(--text-primary)' : 'var(--text-secondary)',
        fontSize: '12.5px',
        fontWeight: checked ? 500 : 400,
        lineHeight: 1.35,
        textAlign: 'left',
        cursor: disabled ? 'not-allowed' : 'var(--cursor-interaction)',
        opacity: disabled ? 0.45 : 1,
        transition: 'background-color 80ms ease'
      }}
    >
      <span>{label}</span>
      {role === 'menuitemcheckbox' && (
        <span
          aria-hidden
          style={{
            width: '14px',
            height: '14px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            color: 'var(--text-primary)'
          }}
        >
          {checked && <Check size={14} strokeWidth={2.2} />}
        </span>
      )}
    </button>
  )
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
      if (!provider.backendId && tryNormalizeProviderProtocol(provider.protocol) === null) continue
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
  const selectedLevels = visible.filter((effort) => effort !== 'persistent')
  const levelCount = selectedLevels.length
  const usingDefaults = levelCount === DEFAULT_LEVEL_SET.size
    && selectedLevels.every((effort) => DEFAULT_LEVEL_SET.has(effort))
  const triggerLabel = usingDefaults
    ? t('settings.general.reasoningLevelsDefault')
    : t('settings.general.reasoningLevelsSelected', { count: levelCount })

  function save(next: VisibleReasoningEffort[]): void {
    void useComposerPreferencesStore.getState().saveVisibleReasoningEfforts(next).catch((error: unknown) => {
      addToast(t('settings.saveFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    })
  }

  function toggle(effort: VisibleReasoningEffort, on: boolean): void {
    save(on ? [...visible, effort] : visible.filter((item) => item !== effort))
  }

  function resetToDefault(close: () => void): void {
    const next: VisibleReasoningEffort[] = visible.includes('persistent')
      ? [...DEFAULT_VISIBLE_REASONING_EFFORTS, 'persistent']
      : [...DEFAULT_VISIBLE_REASONING_EFFORTS]
    save(next)
    close()
  }

  return (
    <>
      <SettingsRow
        label={t('settings.general.reasoningLevels')}
        description={t('settings.general.reasoningLevelsHint')}
        control={
          <PillDropdown
            label={triggerLabel}
            ariaLabel={t('settings.general.reasoningLevels')}
            panelMinWidth={210}
          >
            {(close) => (
              <div role="group" aria-label={t('settings.general.reasoningLevels')} style={{ display: 'grid', gap: '2px' }}>
                <ReasoningMenuItem
                  role="menuitem"
                  label={t('settings.general.reasoningLevelsDefault')}
                  muted={!usingDefaults}
                  onSelect={() => resetToDefault(close)}
                />
                <div role="separator" style={{ height: '1px', background: 'var(--border-subtle)', margin: '4px 6px' }} />
                {SELECTABLE_REASONING_LEVELS.map((effort) => {
                  const checked = visible.includes(effort)
                  // Keep one level so the picker always has a scale.
                  const disabled = levelCount === 1 && checked
                  return (
                    <ReasoningMenuItem
                      key={effort}
                      role="menuitemcheckbox"
                      checked={checked}
                      disabled={disabled}
                      label={t(levelLabelKeys[effort])}
                      onSelect={() => toggle(effort, !checked)}
                    />
                  )
                })}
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
