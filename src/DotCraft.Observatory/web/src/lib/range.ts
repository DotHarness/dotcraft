export type RangeKey = '24h' | '7d' | '30d' | '90d'

export const RANGES: RangeKey[] = ['24h', '7d', '30d', '90d']

const DAYS: Record<RangeKey, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 }
const MINUTE = 60_000
const HOUR = 60 * MINUTE

export interface TimeRange {
  from: Date
  to: Date
  /** The same span one range earlier, so an unfinished day compares with an equally unfinished one. */
  previous: { from: Date; to: Date }
  hourly: boolean
  buckets: string[]
}

export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, '0')}`
}

function hourKey(date: Date): string {
  return `${dayKey(date)}T${String(date.getHours()).padStart(2, '0')}:00`
}

function shiftDays(date: Date, days: number): Date {
  const shifted = new Date(date)
  shifted.setDate(shifted.getDate() + days)
  return shifted
}

export function timeRange(range: RangeKey, now = new Date()): TimeRange {
  const days = DAYS[range]
  const hourly = range === '24h'
  const to = new Date(Math.ceil(now.getTime() / MINUTE) * MINUTE)
  const start = new Date(now)
  if (hourly) start.setMinutes(0, 0, 0)
  else start.setHours(0, 0, 0, 0)
  const from = hourly ? new Date(start.getTime() - 23 * HOUR) : shiftDays(start, 1 - days)
  const buckets = hourly
    ? Array.from({ length: 24 }, (_, index) => hourKey(new Date(from.getTime() + index * HOUR)))
    : Array.from({ length: days }, (_, index) => dayKey(shiftDays(from, index)))
  return {
    from,
    to,
    previous: { from: shiftDays(from, -days), to: shiftDays(to, -days) },
    hourly,
    buckets: [...new Set(buckets)],
  }
}
