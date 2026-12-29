import type { ChartHistory } from '@renderer/components/settings/usage/chartSeries'
import type { UsageRow } from './api'

export type UsageMetric = 'cost' | 'tokens' | 'calls'
export type UsageGroup = 'model' | 'user' | 'purpose' | 'channel' | 'tokenType'
export type UsageTotals = Omit<UsageRow, 'bucket' | 'user' | 'model' | 'channel' | 'purpose'>

export function sumUsage(rows: UsageRow[]): UsageTotals {
  const totals: UsageTotals = { calls: 0, failedCalls: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, reasoningOutputTokens: 0, costUsd: 0, unpricedCalls: 0 }
  for (const row of rows) {
    for (const key of Object.keys(totals) as Array<keyof UsageTotals>) totals[key] += row[key]
  }
  return totals
}

export function groupTotals(rows: UsageRow[], dimension: 'user' | 'model'): Array<[string, UsageTotals]> {
  const groups = new Map<string, UsageRow[]>()
  for (const row of rows) groups.set(row[dimension], [...(groups.get(row[dimension]) ?? []), row])
  return [...groups]
    .map(([key, group]): [string, UsageTotals] => [key, sumUsage(group)])
    .sort((a, b) => b[1].costUsd - a[1].costUsd || b[1].calls - a[1].calls)
}

function valuesOf(row: UsageRow, metric: UsageMetric, group: UsageGroup): Array<[string, number]> {
  if (group === 'tokenType') {
    return [
      ['uncached', row.inputTokens - row.cachedInputTokens - row.cacheWriteInputTokens],
      ['cached', row.cachedInputTokens],
      ['cacheWrite', row.cacheWriteInputTokens],
      ['output', row.outputTokens],
    ]
  }
  const value = metric === 'cost' ? row.costUsd : metric === 'calls' ? row.calls : row.inputTokens + row.outputTokens
  return [[row[group], value]]
}

/** Shapes rows like Desktop's usage history, which its chart code reads. */
export function historyFrom(rows: UsageRow[], metric: UsageMetric, group: UsageGroup): ChartHistory {
  return historyOf(rows.flatMap((row) => valuesOf(row, metric, group).map(([key, value]) => ({ bucket: row.bucket, key, value }))), group)
}

export function historyOf(values: Array<{ bucket: string; key: string; value: number }>, groupBy: string): ChartHistory {
  const series = new Map<string, number>()
  const days = new Map<string, Map<string, number>>()
  for (const { bucket, key, value } of values) {
    const day = days.get(bucket) ?? new Map<string, number>()
    days.set(bucket, day)
    series.set(key, (series.get(key) ?? 0) + value)
    day.set(key, (day.get(key) ?? 0) + value)
  }
  return {
    groupBy,
    series: [...series].map(([key, total]) => ({ key, total })).filter(({ total }) => total > 0).sort((a, b) => b.total - a.total),
    days: [...days].map(([date, values]) => ({
      date,
      total: [...values.values()].reduce((sum, value) => sum + value, 0),
      values: [...values].map(([key, value]) => ({ key, value })),
    })),
  }
}
