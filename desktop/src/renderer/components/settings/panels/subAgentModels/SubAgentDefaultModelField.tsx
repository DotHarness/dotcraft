import type { JSX } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { configKeyPath, useConfigSetting } from '../../../../stores/configStore'
import { DefaultModelField, type DefaultModelFieldProps } from './DefaultModelField'
import { readSubAgentSelection, toSubAgentSelectionConfig } from './subAgentModels'

export function SubAgentDefaultModelField(props: DefaultModelFieldProps): JSX.Element {
  const t = useT()
  const { mainProviderId } = props
  const keyPath = configKeyPath('SubAgent', 'ProviderPreferences', mainProviderId.trim())
  const setting = useConfigSetting(keyPath, (error) =>
    t('settings.llm.toast.saveSubAgentModelFailed', { error }))

  return (
    <DefaultModelField
      {...props}
      kind="subagent"
      disabled={props.disabled || setting.pending}
      current={readSubAgentSelection(setting.value, mainProviderId)}
      persist={(next) => {
        if (mainProviderId.trim()) void setting.set(next == null ? null : toSubAgentSelectionConfig(mainProviderId, next))
      }}
    />
  )
}
