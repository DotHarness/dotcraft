import type { JSX } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { type ConfigSetting, readConfigValue, useConfig, useConfigSetting } from '../../../../stores/configStore'
import { PillSwitch } from '../../../ui/PillSwitch'
import { SettingsRow } from '../../SettingsGroup'

export function CompactionSettingsRows(): JSX.Element {
  const t = useT()
  const config = useConfig()
  const saveFailed = (error: string) => t('settings.saveFailed', { error })
  const background = useConfigSetting('Compaction.PrecomputeCompactionEnabled', saveFailed)
  const idle = useConfigSetting('Compaction.IdleCompactionEnabled', saveFailed)
  const toSwitch = (setting: ConfigSetting): SwitchSetting => ({
    enabled: setting.value !== false,
    pending: config == null || setting.pending,
    onChange: (checked) => { void setting.set(checked) }
  })

  return (
    <CompactionSwitches
      autoEnabled={readConfigValue(config, 'Compaction.AutoCompactEnabled') !== false}
      background={toSwitch(background)}
      idle={toSwitch(idle)}
    />
  )
}

interface SwitchSetting {
  enabled: boolean
  pending: boolean
  onChange: (checked: boolean) => void
}

export function CompactionSwitches({ autoEnabled, background, idle }: {
  autoEnabled: boolean
  background: SwitchSetting
  idle: SwitchSetting
}): JSX.Element {
  const t = useT()
  const backgroundOn = autoEnabled && background.enabled
  const backgroundLabel = t('settings.backgroundCompaction.label')
  const idleLabel = t('settings.idleCompaction.label')

  return (
    <>
      <SettingsRow
        label={backgroundLabel}
        description={t('settings.backgroundCompaction.description')}
        control={
          <PillSwitch
            checked={backgroundOn}
            disabled={!autoEnabled || background.pending}
            aria-busy={background.pending}
            aria-label={backgroundLabel}
            onChange={background.onChange}
          />
        }
      />
      <SettingsRow
        label={idleLabel}
        description={t('settings.idleCompaction.description')}
        control={
          <PillSwitch
            checked={backgroundOn && idle.enabled}
            disabled={!backgroundOn || background.pending || idle.pending}
            aria-busy={idle.pending}
            aria-label={idleLabel}
            onChange={idle.onChange}
          />
        }
      />
    </>
  )
}
