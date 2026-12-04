import type { JSX } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { useConfigSetting } from '../../../../stores/configStore'
import { useConversationStore } from '../../../../stores/conversationStore'
import { useThreadStore } from '../../../../stores/threadStore'
import { formatCompactCount } from '../../../../utils/formatCompactCount'
import {
  noteAutoCompactDefaultChanged,
  notePendingAutoCompactRefresh,
  refreshThreadContextUsage
} from '../../../../utils/threadContextUsage'
import { AUTO_COMPACT_WINDOWS } from '../../../conversation/summary/autoCompactWindow'
import { SettingsRow } from '../../SettingsGroup'
import { SettingsSelect } from '../../ui/SettingsSelect'

const SELECT_ID = 'settings-auto-compact-window'
const AUTO = 'auto'

export function AutoCompactWindowSettingsRow(): JSX.Element {
  const t = useT()
  const setting = useConfigSetting('Compaction.AutoCompactWindow', (error) =>
    t('settings.autoCompactWindow.saveFailed', { error }))
  const tokens = typeof setting.value === 'number' ? setting.value : null
  const sizes = [...new Set<number>([...AUTO_COMPACT_WINDOWS, ...(tokens === null ? [] : [tokens])])].sort((a, b) => b - a)
  const value = tokens === null ? AUTO : String(tokens)

  const change = async (next: string): Promise<void> => {
    if (next === value) return
    const saved = await setting.set(next === AUTO ? null : Number(next))
    if (!saved) return
    noteAutoCompactDefaultChanged()
    const threadId = useThreadStore.getState().activeThreadId
    if (!threadId) return
    const conversation = useConversationStore.getState()
    const running = conversation.turnStatus !== 'idle' || conversation.maintenanceKind != null
    if (running) {
      notePendingAutoCompactRefresh(threadId)
    } else {
      void refreshThreadContextUsage(threadId).catch(() => {})
    }
  }

  return (
    <SettingsRow
      label={t('settings.autoCompactWindow.label')}
      description={t('settings.autoCompactWindow.description')}
      htmlFor={SELECT_ID}
      control={
        <SettingsSelect
          id={SELECT_ID}
          value={value}
          disabled={setting.pending}
          ariaLabel={t('settings.autoCompactWindow.label')}
          onValueChange={(next) => { void change(next) }}
          options={[
            { value: AUTO, label: t('settings.autoCompactWindow.auto') },
            ...sizes.map((size) => ({ value: String(size), label: formatCompactCount(size) }))
          ]}
        />
      }
    />
  )
}
