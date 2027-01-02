import { useEffect, useState, type JSX } from 'react'
import type { TaskCompletionNotificationMode } from '../../../../shared/desktopSettings'
import { useT } from '../../../contexts/LocaleContext'
import { addToast } from '../../../stores/toastStore'
import { Button } from '../../ui/Button'
import { PillSwitch } from '../../ui/PillSwitch'
import { SettingsGroup, SettingsRow } from '../SettingsGroup'
import { SettingsSelect } from '../ui/SettingsSelect'

interface NotificationPreferences {
  taskCompletionMode: TaskCompletionNotificationMode
  approvalRequests: boolean
  questions: boolean
  sound: boolean
}

const TASK_COMPLETION_SELECT_ID = 'settings-task-completion-notification'

export function NotificationsSettingsGroup(): JSX.Element {
  const t = useT()
  const [preferences, setPreferences] = useState<NotificationPreferences>({
    taskCompletionMode: 'whenUnfocused',
    approvalRequests: true,
    questions: true,
    sound: true
  })
  const [systemOff, setSystemOff] = useState(false)

  useEffect(() => {
    let cancelled = false
    window.api.settings
      .get()
      .then((settings) => {
        if (cancelled) return
        const saved = settings.notifications
        setPreferences({
          taskCompletionMode:
            saved?.taskCompletionMode === 'always' || saved?.taskCompletionMode === 'never'
              ? saved.taskCompletionMode
              : 'whenUnfocused',
          approvalRequests: saved?.approvalRequests !== false,
          questions: saved?.questions !== false,
          sound: saved?.sound !== false
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const refresh = (): void => {
      window.api.settings
        .areSystemNotificationsOff()
        .then((off) => {
          if (!cancelled) setSystemOff(off)
        })
        .catch(() => {})
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      cancelled = true
      window.removeEventListener('focus', refresh)
    }
  }, [])

  async function save(patch: Partial<NotificationPreferences>): Promise<void> {
    const previous = preferences
    setPreferences({ ...previous, ...patch })
    try {
      await window.api.settings.set({ notifications: patch })
    } catch (err) {
      setPreferences(previous)
      addToast(
        t('settings.saveFailed', {
          error: err instanceof Error ? err.message : String(err)
        }),
        'error'
      )
    }
  }

  return (
    <SettingsGroup title={t('settings.notifications.title')}>
      {systemOff && (
        <SettingsRow
          label={t('settings.notifications.systemOff')}
          description={t('settings.notifications.systemOffHint')}
          control={
            <Button variant="secondary" onClick={() => { void window.api.settings.openSystemNotificationSettings() }}>
              {t('settings.notifications.openSystemSettings')}
            </Button>
          }
        />
      )}
      <SettingsRow
        label={t('settings.notifications.taskCompletion')}
        description={t('settings.notifications.taskCompletionHint')}
        control={
          <SettingsSelect
            id={TASK_COMPLETION_SELECT_ID}
            ariaLabel={t('settings.notifications.taskCompletion')}
            value={preferences.taskCompletionMode}
            onValueChange={(mode) => {
              void save({ taskCompletionMode: mode as TaskCompletionNotificationMode })
            }}
            options={[
              {
                value: 'whenUnfocused',
                label: t('settings.notifications.taskCompletion.whenUnfocused')
              },
              { value: 'always', label: t('settings.notifications.taskCompletion.always') },
              { value: 'never', label: t('settings.notifications.taskCompletion.never') }
            ]}
          />
        }
      />
      <SettingsRow
        label={t('settings.notifications.approvalRequests')}
        description={t('settings.notifications.approvalRequestsHint')}
        control={
          <PillSwitch
            checked={preferences.approvalRequests}
            aria-label={t('settings.notifications.approvalRequests')}
            onChange={(checked) => {
              void save({ approvalRequests: checked })
            }}
          />
        }
      />
      <SettingsRow
        label={t('settings.notifications.questions')}
        description={t('settings.notifications.questionsHint')}
        control={
          <PillSwitch
            checked={preferences.questions}
            aria-label={t('settings.notifications.questions')}
            onChange={(checked) => {
              void save({ questions: checked })
            }}
          />
        }
      />
      {window.api.platform !== 'linux' && (
        <SettingsRow
          label={t('settings.notifications.sound')}
          description={t('settings.notifications.soundHint')}
          control={
            <PillSwitch
              checked={preferences.sound}
              aria-label={t('settings.notifications.sound')}
              onChange={(checked) => {
                void save({ sound: checked })
              }}
            />
          }
        />
      )}
    </SettingsGroup>
  )
}
