import { REDACTED } from './api'
import type { ObservatoryCopy } from './copy'
import { dayKey } from './range'

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1).replace(/\.0$/, '') : Math.round(seconds)}s`
  const whole = Math.round(seconds)
  const minutes = Math.floor(whole / 60)
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return whole % 60 ? `${minutes}m ${whole % 60}s` : `${minutes}m`
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '—'
  const percent = value * 100
  return `${percent > 0 && percent < 10 ? percent.toFixed(1).replace(/\.0$/, '') : Math.round(percent)}%`
}

export function formatClock(iso: string, locale: string, seconds = false): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined, hourCycle: 'h23' })
}

export function formatDateTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

/** A day, or an hour when the bucket carries one. */
export function formatBucket(bucket: string, locale: string): string {
  if (bucket.includes('T')) return formatClock(bucket, locale)
  return new Date(`${bucket}T12:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric' })
}

export function dayHeading(iso: string, locale: string, copy: ObservatoryCopy): string {
  const day = dayKey(new Date(iso))
  const now = new Date()
  if (day === dayKey(now)) return copy.today
  if (day === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return copy.yesterday
  return new Date(iso).toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' })
}

export function prettyJson(value: string): string {
  if (!/^\s*[[{]/.test(value)) return value
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

/** The one argument that identifies a call, so a row reads as what the tool did. */
export function argumentSummary(json: string | undefined): string {
  if (!json || json === REDACTED) return ''
  try {
    const args = JSON.parse(json) as Record<string, unknown>
    const value = args.command ?? args.pattern ?? args.query ?? args.path ?? args.name ?? Object.values(args)[0]
    return typeof value === 'string' ? value : ''
  } catch {
    return ''
  }
}

/** Change against the previous period, in points for rates. Empty when there is nothing to compare with. */
export function formatChange(current: number, previous: number, isRate: boolean, points: string): string {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || (!isRate && previous === 0)) return ''
  const value = isRate ? (current - previous) * 100 : (current / previous - 1) * 100
  const text = Math.abs(value) < 10 ? Math.abs(value).toFixed(1).replace(/\.0$/, '') : String(Math.round(Math.abs(value)))
  if (text === '0') return ''
  return `${value > 0 ? '+' : '−'}${text}${isRate ? points : '%'}`
}

/** How long ago, in the largest whole unit. */
export function formatRecent(iso: string, locale: string): string {
  const minutes = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60_000))
  const format = new Intl.RelativeTimeFormat(locale, { style: 'short' })
  if (minutes < 60) return format.format(-minutes, 'minute')
  if (minutes < 1440) return format.format(-Math.floor(minutes / 60), 'hour')
  return format.format(-Math.floor(minutes / 1440), 'day')
}
