import { useEffect, useState, type JSX } from 'react'
import { normalizeStartScreenMode, type StartScreenMode } from '../../../../shared/startupSessionRestore'
import { useT } from '../../../contexts/LocaleContext'
import { addToast } from '../../../stores/toastStore'
import { SettingsRow } from '../SettingsGroup'
import { SettingsSelect } from '../ui/SettingsSelect'

export function StartScreenRow(): JSX.Element {
  const t = useT()
  const [mode, setMode] = useState<StartScreenMode>('last')

  useEffect(() => {
    let cancelled = false
    void window.api.settings.get().then((settings) => {
      if (cancelled) return
      setMode(normalizeStartScreenMode(settings.startScreen))
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [])

  async function changeMode(next: StartScreenMode): Promise<void> {
    const previous = mode
    setMode(next)
    try {
      await window.api.settings.set({ startScreen: next })
    } catch (error) {
      setMode(previous)
      addToast(t('settings.saveFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    }
  }

  return (
    <SettingsRow
      label={t('settings.general.startScreen')}
      description={t('settings.general.startScreenHint')}
      control={
        <SettingsSelect
          id="settings-start-screen"
          ariaLabel={t('settings.general.startScreen')}
          value={mode}
          onValueChange={(value) => {
            void changeMode(normalizeStartScreenMode(value))
          }}
          options={[
            { value: 'last', label: t('settings.general.startScreen.last') },
            { value: 'newChat', label: t('settings.general.startScreen.newChat') }
          ]}
        />
      }
    />
  )
}
