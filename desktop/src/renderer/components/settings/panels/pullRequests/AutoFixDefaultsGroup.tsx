import type { JSX } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { AUTO_FIX_REACHES, type AutoFixNewPullRequests, type AutoFixReach } from '../../../../../shared/pullRequestAutoFix'
import { SettingsGroup, SettingsRow } from '../../SettingsGroup'
import { SegmentedControl } from '../../ui/SegmentedControl'
import { SettingsSelect } from '../../ui/SettingsSelect'

export function AutoFixDefaultsGroup({ newPullRequests, reach, onNewPullRequestsChange, onReachChange }: {
  newPullRequests: AutoFixNewPullRequests
  reach: AutoFixReach
  onNewPullRequestsChange: (next: AutoFixNewPullRequests) => void
  onReachChange: (next: AutoFixReach) => void
}): JSX.Element {
  const t = useT()
  return (
    <SettingsGroup title={t('autoFix.label')} description={t('settings.autoFix.description')} flush>
      <SettingsRow
        label={t('settings.autoFix.newPullRequests')}
        description={t('settings.autoFix.newPullRequests.description')}
        control={
          <SegmentedControl
            value={newPullRequests}
            options={[
              { value: 'ask', label: t('settings.autoFix.newPullRequests.ask') },
              { value: 'on', label: t('settings.autoFix.newPullRequests.on') },
              { value: 'off', label: t('settings.autoFix.newPullRequests.off') }
            ]}
            ariaLabel={t('settings.autoFix.newPullRequests')}
            onChange={onNewPullRequestsChange}
          />
        }
      />
      <SettingsRow
        label={t('settings.autoFix.reach')}
        description={t('settings.autoFix.reach.description')}
        control={
          <SettingsSelect
            value={reach}
            options={AUTO_FIX_REACHES.map((value) => ({
              value,
              label: t(`settings.autoFix.reach.${value}`),
              description: t(`settings.autoFix.reach.${value}.description`)
            }))}
            ariaLabel={t('settings.autoFix.reach')}
            onValueChange={onReachChange}
          />
        }
      />
    </SettingsGroup>
  )
}
