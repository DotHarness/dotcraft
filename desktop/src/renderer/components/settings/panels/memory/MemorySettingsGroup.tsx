import type { JSX } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { ActionTooltip } from '../../../ui/ActionTooltip'
import { Button } from '../../../ui/Button'
import { PillSwitch } from '../../../ui/PillSwitch'
import { SettingsGroup, SettingsRow } from '../../SettingsGroup'
import { SettingsSelect } from '../../ui/SettingsSelect'
import { formatDreamsIntervalOption } from './dreamsModel'
import type { DreamsSettings } from './useDreamsSettings'

interface MemoryToggle {
  enabled: boolean
  applying: boolean
  onToggle: (checked: boolean) => void
}

interface MemorySettingsGroupProps {
  memoryToggle: MemoryToggle | null
  autoExtractToggle: MemoryToggle | null
  personalToggle: MemoryToggle | null
  dreams: DreamsSettings | null
  deleteMemories: {
    deleting: boolean
    onDelete: () => void
  } | null
}

export function MemorySettingsGroup({
  memoryToggle,
  autoExtractToggle,
  personalToggle,
  dreams,
  deleteMemories
}: MemorySettingsGroupProps): JSX.Element {
  const t = useT()
  const memoryEnabled = memoryToggle?.enabled ?? true

  return (
    <SettingsGroup
      title={t('settings.personalization.group.memory')}
      description={t('settings.personalization.memory.subtitle')}
    >
      {memoryToggle && (
        <SettingsRow
          label={t('settings.personalization.memory.enable')}
          description={t('settings.personalization.memory.enableHint')}
          control={
            <PillSwitch
              checked={memoryToggle.enabled}
              disabled={memoryToggle.applying}
              aria-label={t('settings.personalization.memory.enable')}
              onChange={memoryToggle.onToggle}
            />
          }
        />
      )}
      {autoExtractToggle && (
        <SettingsRow
          label={t('settings.personalization.memory.autoExtract')}
          description={t('settings.personalization.memory.autoExtractHint')}
          control={
            <ActionTooltip
              label=""
              disabledReason={memoryEnabled ? undefined : t('settings.personalization.memory.requiredForAutoExtract')}
            >
              <PillSwitch
                checked={autoExtractToggle.enabled}
                disabled={!memoryEnabled || autoExtractToggle.applying}
                aria-label={t('settings.personalization.memory.autoExtract')}
                onChange={autoExtractToggle.onToggle}
              />
            </ActionTooltip>
          }
        />
      )}
      {personalToggle && (
        <SettingsRow
          label={t('settings.personalization.memory.personal')}
          description={t('settings.personalization.memory.personalHint')}
          control={
            <ActionTooltip
              label=""
              disabledReason={memoryEnabled ? undefined : t('settings.personalization.memory.requiredForPersonal')}
            >
              <PillSwitch
                checked={personalToggle.enabled}
                disabled={!memoryEnabled || personalToggle.applying}
                aria-label={t('settings.personalization.memory.personal')}
                onChange={personalToggle.onToggle}
              />
            </ActionTooltip>
          }
        />
      )}
      {dreams && (
        <SettingsRow
          label={t('settings.personalization.dreams')}
          description={t('settings.personalization.dreamsHint')}
          control={
            <ActionTooltip
              label=""
              disabledReason={memoryEnabled ? undefined : t('settings.personalization.memory.requiredForDreams')}
            >
              <PillSwitch
                checked={dreams.enabled}
                disabled={!memoryEnabled || dreams.settingsBusy}
                aria-label={t('settings.personalization.dreams')}
                onChange={(checked) => {
                  void dreams.toggleEnabled(checked)
                }}
              />
            </ActionTooltip>
          }
        />
      )}
      {dreams?.enabled && (
        <SettingsRow
          label={t('settings.personalization.dreamsInterval')}
          description={t('settings.personalization.dreamsIntervalHint')}
          control={
            <SettingsSelect
              ariaLabel={t('settings.personalization.dreamsInterval')}
              value={dreams.interval}
              disabled={!memoryEnabled || dreams.settingsBusy}
              onValueChange={(next) => {
                void dreams.changeInterval(next)
              }}
              options={dreams.intervalOptions.map((optionValue) => ({
                value: optionValue,
                label: formatDreamsIntervalOption(optionValue, t)
              }))}
            />
          }
        />
      )}
      {deleteMemories && (
        <SettingsRow
          label={t('settings.personalization.memory.delete')}
          description={t('settings.personalization.memory.deleteHint')}
          control={
            <Button
              variant="danger"
              disabled={deleteMemories.deleting}
              onClick={deleteMemories.onDelete}
            >
              {deleteMemories.deleting
                ? t('settings.personalization.memory.deleting')
                : t('settings.personalization.memory.deleteButton')}
            </Button>
          }
        />
      )}
    </SettingsGroup>
  )
}
