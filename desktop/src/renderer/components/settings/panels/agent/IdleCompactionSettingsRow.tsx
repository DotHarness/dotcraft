import type { JSX } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { readConfigValue, useConfig, useConfigSetting } from '../../../../stores/configStore'
import { PillSwitch } from '../../../ui/PillSwitch'
import { SettingsRow } from '../../SettingsGroup'

export function IdleCompactionSettingsRow(): JSX.Element {
  const t = useT()
  const config = useConfig()
  const setting = useConfigSetting('Compaction.IdleCompactionEnabled', (error) => t('settings.saveFailed', { error }))
  const available = readConfigValue(config, 'Compaction.AutoCompactEnabled') !== false
    && readConfigValue(config, 'Compaction.PrecomputeCompactionEnabled') !== false

  return (
    <IdleCompactionRow
      enabled={setting.value !== false}
      available={available}
      pending={config == null || setting.pending}
      onChange={(checked) => { void setting.set(checked) }}
    />
  )
}

export function IdleCompactionRow({ enabled, available, pending, onChange }: {
  enabled: boolean
  available: boolean
  pending: boolean
  onChange: (checked: boolean) => void
}): JSX.Element {
  const t = useT()
  const label = t('settings.idleCompaction.label')
  return (
    <SettingsRow
      label={label}
      description={t('settings.idleCompaction.description')}
      control={
        <PillSwitch
          checked={available && enabled}
          disabled={!available || pending}
          aria-busy={pending}
          aria-label={label}
          onChange={onChange}
        />
      }
    />
  )
}
