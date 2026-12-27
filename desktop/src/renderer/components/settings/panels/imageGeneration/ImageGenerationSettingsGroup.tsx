import type { JSX } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { useConfigSetting } from '../../../../stores/configStore'
import { ActionTooltip } from '../../../ui/ActionTooltip'
import { PillSwitch } from '../../../ui/PillSwitch'
import { ProviderName } from '../../../ui/ProviderName'
import type { ProviderInfoWire } from '../../providerInfo'
import { SettingsGroup, SettingsRow } from '../../SettingsGroup'
import { SettingsTroubleNotice } from '../../SettingsTroubleNotice'
import { SettingsSelect, type SettingsSelectOption } from '../../ui/SettingsSelect'
import { ProviderPresetMark } from '../../providers/ProviderPresetMark'
import { providerPresetMark } from '../../providers/providerPresets'
import { canProviderCreateImages, resolveImageGenerationTrouble } from './imageGenerationModel'

const SELECT_ID = 'settings-image-generation-provider'

interface ImageGenerationSettingsGroupProps {
  providers: ProviderInfoWire[]
  providersLoading: boolean
  workspaceProviderId: string
  onEditProvider?: (provider: ProviderInfoWire) => void
  onAddProvider?: () => void
}

export function ImageGenerationSettingsGroup({
  providers,
  providersLoading,
  workspaceProviderId,
  onEditProvider,
  onAddProvider
}: ImageGenerationSettingsGroupProps): JSX.Element {
  const t = useT()
  const failureMessage = (error: string): string => t('settings.llm.imageGeneration.saveFailed', { error })
  const enabledSetting = useConfigSetting('Tools.ImageGeneration.Enabled', failureMessage)
  const providerSetting = useConfigSetting('Tools.ImageGeneration.Provider', failureMessage)
  const pending = enabledSetting.pending || providerSetting.pending
  const config = {
    enabled: enabledSetting.value === true,
    providerId: typeof providerSetting.value === 'string' ? providerSetting.value : ''
  }
  const anyEligible = providers.some(canProviderCreateImages)
  const trouble = providersLoading ? null : resolveImageGenerationTrouble(config, providers, workspaceProviderId)
  const workspaceProvider = providers.find((provider) => provider.id === workspaceProviderId)
  const cantCreate = t('settings.llm.imageGeneration.cantCreate')

  const options: SettingsSelectOption[] = [
    {
      value: '',
      label: t('settings.llm.imageGeneration.sameAsChat'),
      description: workspaceProvider && (
        <ProviderName name={workspaceProvider.displayName} serviceName={workspaceProvider.serviceName} dimmed />
      )
    },
    ...providers.map((provider) => {
      const eligible = canProviderCreateImages(provider)
      return {
        value: provider.id,
        label: <ProviderName name={provider.displayName} serviceName={provider.serviceName} />,
        icon: <ProviderPresetMark mark={providerPresetMark(provider)} pluginId={provider.pluginId} size={15} />,
        disabled: !eligible,
        description: eligible ? undefined : cantCreate
      }
    })
  ]
  if (config.providerId && !providers.some((provider) => provider.id === config.providerId)) {
    options.push({ value: config.providerId, label: config.providerId, disabled: true, description: cantCreate })
  }

  const troubleProvider = trouble?.kind === 'provider' ? trouble.provider : null
  const troubleAction = trouble?.kind === 'none'
    ? onAddProvider && { label: t('settings.llm.imageGeneration.addProvider'), run: onAddProvider }
    : troubleProvider && troubleProvider.managedBy !== 'modelService' && onEditProvider
      ? { label: t('settings.llm.imageGeneration.editProvider'), run: () => onEditProvider(troubleProvider) }
      : undefined

  return (
    <SettingsGroup title={t('settings.llm.imageGeneration.title')}>
      <SettingsRow
        label={t('settings.llm.imageGeneration.enabled')}
        description={t('settings.llm.imageGeneration.enabledHint')}
        control={
          <PillSwitch
            checked={config.enabled}
            disabled={pending}
            aria-busy={pending || undefined}
            aria-label={t('settings.llm.imageGeneration.enabled')}
            onChange={(enabled) => void enabledSetting.set(enabled)}
          />
        }
      />
      <SettingsRow
        label={t('settings.llm.imageGeneration.provider')}
        description={t('settings.llm.imageGeneration.providerHint')}
        control={
          <ActionTooltip
            label=""
            disabledReason={config.enabled ? undefined : t('settings.llm.imageGeneration.turnOnFirst')}
          >
            <SettingsSelect
              id={SELECT_ID}
              value={config.providerId}
              options={options}
              disabled={!config.enabled || pending || (!providersLoading && !anyEligible)}
              ariaLabel={t('settings.llm.imageGeneration.provider')}
              onValueChange={(providerId) => void providerSetting.set(providerId || null)}
            />
          </ActionTooltip>
        }
      />
      {trouble && (
        <SettingsRow>
          <SettingsTroubleNotice
            message={trouble.kind === 'none'
              ? t('settings.llm.imageGeneration.none')
              : t('settings.llm.imageGeneration.providerCantCreate', {
                name: trouble.provider?.displayName ?? trouble.providerId
              })}
            action={troubleAction || undefined}
          />
        </SettingsRow>
      )}
    </SettingsGroup>
  )
}
