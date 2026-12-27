import type { useT } from '../../../contexts/LocaleContext'
import type { SelectOption } from '../../ui/Select'
import { ProviderPresetMark } from './ProviderPresetMark'
import type { ProviderPreset } from './providerPresets'

export const MODEL_SERVICE_PRESET = 'modelService'

export function providerPresetOptions(
  presets: readonly ProviderPreset[],
  t: ReturnType<typeof useT>,
  offerModelService: boolean
): SelectOption[] {
  const options: SelectOption[] = presets.map((preset) => ({
    value: preset.id,
    label: preset.label,
    description: preset.hint,
    icon: <ProviderPresetMark mark={preset.mark} iconUrl={preset.iconUrl} />
  }))
  if (!offerModelService) return options
  const custom = options.findIndex((option) => option.value === 'custom')
  options.splice(custom < 0 ? options.length : custom, 0, {
    value: MODEL_SERVICE_PRESET,
    label: t('providerPreset.modelService'),
    description: t('providerPreset.modelServiceHint'),
    icon: <ProviderPresetMark mark={null} />
  })
  return options
}
