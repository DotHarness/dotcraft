import type { MessageKey } from '../../../../../shared/locales'

type Translate = (key: MessageKey | string, vars?: Record<string, string | number>) => string

export const DREAMS_INTERVAL_OPTIONS = ['06:00:00', '12:00:00', '24:00:00', '168:00:00'] as const

export function formatDreamsIntervalOption(value: string, t: Translate): string {
  switch (value) {
    case '06:00:00':
      return t('settings.personalization.dreamsInterval.6h')
    case '12:00:00':
      return t('settings.personalization.dreamsInterval.12h')
    case '24:00:00':
      return t('settings.personalization.dreamsInterval.24h')
    case '168:00:00':
      return t('settings.personalization.dreamsInterval.7d')
    default:
      return value
  }
}

export function normalizeDreamsInterval(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '') return null
  const dayMatch = /^(\d+)\.(\d{1,2}):(\d{2}):(\d{2})$/.exec(trimmed)
  if (dayMatch) {
    const days = Number(dayMatch[1])
    const hours = Number(dayMatch[2])
    const minutes = Number(dayMatch[3])
    const seconds = Number(dayMatch[4])
    if (Number.isFinite(days) && Number.isFinite(hours) && minutes < 60 && seconds < 60) {
      return `${String(days * 24 + hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    }
  }
  return trimmed
}

export function formatDreamsIntervalForConfig(value: string): string {
  const match = /^(\d+):(\d{2}):(\d{2})$/.exec(value)
  if (!match) return value
  const totalHours = Number(match[1])
  const time = `${String(totalHours % 24).padStart(2, '0')}:${match[2]}:${match[3]}`
  return totalHours >= 24 ? `${Math.floor(totalHours / 24)}.${time}` : time
}
