import type { JSX } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { useConfigSetting } from '../../../../stores/configStore'
import { PillSwitch } from '../../../ui/PillSwitch'
import { SettingsRow } from '../../SettingsGroup'

export function MessageBoardSettingsRow(): JSX.Element {
  const t = useT()
  const setting = useConfigSetting('SubAgent.MessageBoardEnabled', (error) =>
    t('settings.messageBoard.saveFailed', { error }))
  return (
    <SettingsRow
      label={t('settings.messageBoard.label')}
      description={t('settings.messageBoard.description')}
      control={
        <PillSwitch
          checked={setting.value === true}
          disabled={setting.pending}
          aria-label={t('settings.messageBoard.label')}
          onChange={(checked) => { void setting.set(checked) }}
        />
      }
    />
  )
}
