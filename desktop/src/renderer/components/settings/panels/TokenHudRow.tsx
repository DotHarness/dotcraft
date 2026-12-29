import type { JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { useComposerPreferencesStore } from '../../../stores/composerPreferencesStore'
import { addToast } from '../../../stores/toastStore'
import { PillSwitch } from '../../ui/PillSwitch'
import { SettingsRow } from '../SettingsGroup'

export function TokenHudRow(): JSX.Element {
  const t = useT()
  const visible = useComposerPreferencesStore((state) => state.tokenHudVisible)
  return (
    <SettingsRow
      label={t('settings.general.tokenHud')}
      description={t('settings.general.tokenHudHint')}
      control={
        <PillSwitch
          checked={visible}
          aria-label={t('settings.general.tokenHud')}
          onChange={(checked) => {
            void useComposerPreferencesStore.getState().saveTokenHudVisible(checked).catch((error: unknown) => {
              addToast(t('settings.saveFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
            })
          }}
        />
      }
    />
  )
}
