import { useCallback, useMemo, useState } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { readConfigValue, useConfig, writeConfig } from '../../../../stores/configStore'
import {
  DREAMS_INTERVAL_OPTIONS,
  formatDreamsIntervalForConfig,
  normalizeDreamsInterval
} from './dreamsModel'

export type DreamsSettings = ReturnType<typeof useDreamsSettings>

export function useDreamsSettings() {
  const t = useT()
  const config = useConfig()
  const enabled = readConfigValue(config, 'Dreams.Enabled') === true
  const runInterval = normalizeDreamsInterval(readConfigValue(config, 'Dreams.Interval')) ?? ''
  const [applying, setApplying] = useState(false)

  const updateConfig = useCallback(async (keyPath: string, value: unknown): Promise<void> => {
    setApplying(true)
    try {
      await writeConfig([{ keyPath, value }], (error) => t('settings.personalization.dreamsSaveFailed', { error }))
    } finally {
      setApplying(false)
    }
  }, [t])

  const toggleEnabled = useCallback(async (checked: boolean): Promise<void> => {
    await updateConfig('Dreams.Enabled', checked)
  }, [updateConfig])

  const changeInterval = useCallback(async (next: string): Promise<void> => {
    await updateConfig('Dreams.Interval', formatDreamsIntervalForConfig(next))
  }, [updateConfig])

  const intervalOptions = useMemo(() => {
    return !runInterval || DREAMS_INTERVAL_OPTIONS.includes(runInterval as typeof DREAMS_INTERVAL_OPTIONS[number])
      ? [...DREAMS_INTERVAL_OPTIONS]
      : [runInterval, ...DREAMS_INTERVAL_OPTIONS]
  }, [runInterval])

  return {
    enabled,
    interval: runInterval,
    settingsBusy: applying,
    intervalOptions,
    toggleEnabled,
    changeInterval
  }
}
