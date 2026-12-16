import { useEffect, useState, type JSX } from 'react'
import {
  DEFAULT_PULL_REQUEST_AUTO_FIX_SETTINGS,
  normalizePullRequestAutoFixSettings,
  type PullRequestAutoFixSettings
} from '../../../../../shared/pullRequestAutoFix'
import { useT } from '../../../../contexts/LocaleContext'
import { addToast } from '../../../../stores/toastStore'
import { SettingsPageHeader } from '../../SettingsPageHeader'
import { AutoFixDefaultsGroup } from './AutoFixDefaultsGroup'

export function PullRequestsPanel(): JSX.Element {
  const t = useT()
  const [settings, setSettings] = useState<PullRequestAutoFixSettings>(DEFAULT_PULL_REQUEST_AUTO_FIX_SETTINGS)

  useEffect(() => {
    let cancelled = false
    window.api.settings
      .get()
      .then((loaded) => {
        if (!cancelled) setSettings(normalizePullRequestAutoFixSettings(loaded.pullRequestAutoFix))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  async function save(patch: Partial<PullRequestAutoFixSettings>): Promise<void> {
    const previous = settings
    const next = normalizePullRequestAutoFixSettings({ ...previous, ...patch })
    setSettings(next)
    try {
      await window.api.settings.set({ pullRequestAutoFix: next })
    } catch (error) {
      setSettings(previous)
      addToast(
        t('settings.saveFailed', {
          error: error instanceof Error ? error.message : String(error)
        }),
        'error'
      )
    }
  }

  return (
    <div className="dc-settings-section">
      <SettingsPageHeader title={t('settings.tab.pullRequests')} description={t('settings.autoFix.description')} />
      <AutoFixDefaultsGroup
        newPullRequests={settings.newPullRequests}
        reach={settings.reach}
        onNewPullRequestsChange={(newPullRequests) => { void save({ newPullRequests }) }}
        onReachChange={(reach) => { void save({ reach }) }}
      />
    </div>
  )
}
