import { useEffect, type CSSProperties, type JSX } from 'react'
import { Image as ImageIcon, Pencil, Plus } from 'lucide-react'
import type { ProviderBackendInfo } from '@dotcraft/sdk/contracts'
import { useT } from '../../../contexts/LocaleContext'
import { useProvidersStore } from '../../../stores/providersStore'
import {
  findProviderPreference,
  type ModelPreference,
  type ProviderPreferences
} from '../../../../shared/modelPreference'
import { ActionTooltip } from '../../ui/ActionTooltip'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { canProviderCreateImages } from '../panels/imageGeneration/imageGenerationModel'
import type { ProviderInfoWire } from '../providerInfo'
import { ProviderModelSummary } from '../ProviderModelSummary'
import { SettingsEmptyRow, SettingsGroup, SettingsRow } from '../SettingsGroup'
import { providerDetails, providerHasUnsupportedProtocol, providerProblem } from './providerDraft'
import { ProviderIdentityIcon } from './ProviderIdentityIcon'
import { ProviderUsageMeter } from './ProviderUsageMeter'

interface ProviderListGroupProps {
  providers: ProviderInfoWire[]
  providersLoading: boolean
  providerBackends: ProviderBackendInfo[] | null
  selectedProviderId: string
  workspacePreference: ModelPreference
  providerPreferences: ProviderPreferences
  applying: boolean
  editingEnabled: boolean
  onUse: (providerId: string) => void
  onEdit: (provider: ProviderInfoWire) => void
  onAdd: () => void
}

function providerRowStyle(active: boolean): CSSProperties {
  return {
    border: '1px solid var(--border-default)',
    borderRadius: '10px',
    padding: '14px 16px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '16px',
    textAlign: 'left',
    background: active
      ? 'color-mix(in srgb, var(--accent) 8%, var(--bg-secondary))'
      : 'var(--bg-secondary)',
    borderColor: active
      ? 'color-mix(in srgb, var(--accent) 45%, var(--border-default))'
      : 'var(--border-default)'
  }
}

export function ProviderListGroup({
  providers,
  providersLoading,
  providerBackends,
  selectedProviderId,
  workspacePreference,
  providerPreferences,
  applying,
  editingEnabled,
  onUse,
  onEdit,
  onAdd
}: ProviderListGroupProps): JSX.Element {
  const t = useT()
  const scopeKey = useProvidersStore((state) => state.scopeKey)
  const refreshUsage = useProvidersStore((state) => state.refreshUsage)
  useEffect(() => {
    for (const provider of providers) void refreshUsage(provider.id)
  }, [providers, scopeKey, refreshUsage])
  const countLabel = providers.length === 1
    ? t('settings.llm.providersCount.one', { count: providers.length })
    : t('settings.llm.providersCount.other', { count: providers.length })

  return (
    <SettingsGroup
      title={t('settings.llm.providersTitle')}
      description={providersLoading ? t('settings.llm.providersLoading') : countLabel}
      headerAction={
        <Button variant="primary" iconLeft={<Plus size={15} aria-hidden />} disabled={!editingEnabled} onClick={onAdd}>
          {t('settings.llm.addProvider')}
        </Button>
      }
      flush={!providersLoading && providers.length > 0}
    >
      {providersLoading && <SettingsEmptyRow>{t('settings.llm.providersLoading')}</SettingsEmptyRow>}

      {!providersLoading && providers.length === 0 && (
        <SettingsRow label={t('settings.llm.emptyProvidersTitle')} description={t('settings.llm.emptyProvidersHint')} />
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {!providersLoading && providers.map((provider) => {
          const active = provider.id === selectedProviderId
          const rememberedMainAgentPreference = active
            ? workspacePreference
            : findProviderPreference(providerPreferences, provider.id)
          const problem = providerProblem(provider, providerBackends, t)
          const unsupportedProtocol = providerHasUnsupportedProtocol(provider)
          const activateRow = (): void => {
            if (applying) return
            if (unsupportedProtocol) {
              if (editingEnabled) onEdit(provider)
              return
            }
            if (!active) onUse(provider.id)
          }
          return (
            <div
              key={provider.id}
              role="button"
              tabIndex={0}
              aria-label={unsupportedProtocol
                ? t('settings.llm.editProviderAria', { name: provider.displayName })
                : t('settings.llm.useProviderAria', { name: provider.displayName })}
              aria-pressed={unsupportedProtocol ? undefined : active}
              aria-disabled={applying || (unsupportedProtocol && !editingEnabled) || undefined}
              onClick={activateRow}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  activateRow()
                }
              }}
              style={{
                ...providerRowStyle(active),
                ...(unsupportedProtocol
                  ? {
                      borderColor: 'color-mix(in srgb, var(--warning-text) 40%, var(--border-default))',
                      cursor: editingEnabled ? 'var(--cursor-interaction)' : 'default'
                    }
                  : {})
              }}
            >
              <ActionTooltip label={providerDetails(provider, providerBackends, t)}>
                <span style={{ display: 'inline-flex', flexShrink: 0 }}>
                  <ProviderIdentityIcon provider={provider} size={30} />
                </span>
              </ActionTooltip>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <div style={{
                    flexShrink: 0,
                    maxWidth: '60%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontSize: '15px',
                    fontWeight: 600,
                    color: 'var(--text-primary)'
                  }}>
                    {provider.displayName}
                  </div>
                  {canProviderCreateImages(provider) && (
                    <ActionTooltip label={t('settings.llm.imageGeneration.createsImages')}>
                      <span
                        role="img"
                        aria-label={t('settings.llm.imageGeneration.createsImages')}
                        style={{ display: 'inline-flex', flexShrink: 0, color: 'var(--text-dimmed)' }}
                      >
                        <ImageIcon aria-hidden size={14} strokeWidth={1.75} />
                      </span>
                    </ActionTooltip>
                  )}
                  {problem && (
                    <span style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontSize: '12px',
                      color: 'var(--warning-text)'
                    }}>
                      {problem}
                    </span>
                  )}
                </div>
                {rememberedMainAgentPreference ? (
                  <ProviderModelSummary main={rememberedMainAgentPreference} />
                ) : (
                  <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--text-dimmed)' }}>
                    {t('settings.llm.providerSummaryNoModel')}
                  </div>
                )}
              </div>
              <ProviderUsageMeter provider={provider} />
              <span
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
                style={{ flexShrink: 0, display: 'inline-flex' }}
              >
                <IconButton
                  icon={<Pencil size={15} />}
                  label={t('settings.llm.editProviderAria', { name: provider.displayName })}
                  tooltipLabel={t('settings.llm.editTitle')}
                  disabled={!editingEnabled}
                  onClick={() => onEdit(provider)}
                />
              </span>
            </div>
          )
        })}
      </div>
    </SettingsGroup>
  )
}
