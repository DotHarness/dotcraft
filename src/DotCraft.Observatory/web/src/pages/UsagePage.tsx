import { useMemo } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { InlineBar, Section, StatTile, StateMessage } from '../components/common'
import { filterQuery, type UsageRow } from '../lib/api'
import { useFilters } from '../lib/filters'
import { formatCount, formatDay, formatPercent, formatTokens, formatUsd } from '../lib/format'
import { useApi } from '../lib/useApi'

const SERIES = ['var(--chart-series-1)', 'var(--chart-series-2)', 'var(--chart-series-3)', 'var(--chart-series-4)']
const OTHER = 'var(--chart-series-other)'

interface Totals {
  calls: number
  failedCalls: number
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
  costUsd: number
  unpricedCalls: number
}

function sum(rows: UsageRow[]): Totals {
  const totals: Totals = { calls: 0, failedCalls: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0, unpricedCalls: 0 }
  for (const row of rows) {
    totals.calls += row.calls
    totals.failedCalls += row.failedCalls
    totals.inputTokens += row.inputTokens
    totals.outputTokens += row.outputTokens
    totals.cachedInputTokens += row.cachedInputTokens
    totals.costUsd += row.costUsd
    totals.unpricedCalls += row.unpricedCalls
  }
  return totals
}

function groupBy(rows: UsageRow[], key: (row: UsageRow) => string): [string, Totals][] {
  const groups = new Map<string, UsageRow[]>()
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row])
  return [...groups].map(([name, group]) => [name, sum(group)] as [string, Totals]).sort((a, b) => b[1].costUsd - a[1].costUsd)
}

export function UsagePage() {
  const [filters] = useFilters()
  const path = useMemo(() => `/api/usage?${filterQuery(filters)}`, [filters])
  const state = useApi<UsageRow[]>(path)

  return (
    <>
      <h1 className="page-title">用量与成本</h1>
      <StateMessage state={state} isEmpty={(rows) => rows.length === 0} empty="这段时间内没有模型调用记录。">
        {(rows) => <UsageView rows={rows} />}
      </StateMessage>
    </>
  )
}

function UsageView({ rows }: { rows: UsageRow[] }) {
  const totals = sum(rows)
  const byUser = groupBy(rows, (r) => r.user || '（未知）')
  const byModel = groupBy(rows, (r) => r.model || '（未知）')
  const cacheRate = totals.inputTokens > 0 ? totals.cachedInputTokens / totals.inputTokens : NaN

  return (
    <>
      <div className="stat-row">
        <StatTile
          label="成本"
          value={formatUsd(totals.costUsd)}
          note={totals.unpricedCalls > 0 ? `下限：${formatCount(totals.unpricedCalls)} 次调用没有价格` : undefined}
        />
        <StatTile label="输入 token" value={formatTokens(totals.inputTokens)} note={`缓存命中 ${formatPercent(cacheRate)}`} />
        <StatTile label="输出 token" value={formatTokens(totals.outputTokens)} />
        <StatTile
          label="模型调用"
          value={formatCount(totals.calls)}
          note={totals.failedCalls > 0 ? `失败 ${formatCount(totals.failedCalls)} 次（${formatPercent(totals.failedCalls / totals.calls)}）` : '无失败'}
        />
      </div>

      <Section title="每日成本，按模型">
        <DailyCostChart rows={rows} models={byModel.map(([name]) => name)} />
      </Section>

      <div className="two-column">
        <Section title="按成员">
          <BreakdownTable groups={byUser} nameLabel="成员" />
        </Section>
        <Section title="按模型">
          <BreakdownTable groups={byModel} nameLabel="模型" />
        </Section>
      </div>
    </>
  )
}
function DailyCostChart({ rows, models }: { rows: UsageRow[]; models: string[] }) {
  const shown = models.slice(0, SERIES.length)
  const folded = models.length > shown.length
  const days = new Map<string, Record<string, number | string>>()
  for (const row of rows) {
    const day = days.get(row.day) ?? { day: row.day }
    const series = shown.includes(row.model) ? row.model : '其他'
    day[series] = ((day[series] as number | undefined) ?? 0) + row.costUsd
    days.set(row.day, day)
  }
  const data = [...days.values()].sort((a, b) => String(a.day).localeCompare(String(b.day)))
  const series = folded ? [...shown, '其他'] : shown

  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border-default)" />
          <XAxis dataKey="day" tickFormatter={formatDay} tick={{ fill: 'var(--text-dimmed)', fontSize: 12 }} axisLine={false} tickLine={false} />
          <YAxis
            tickFormatter={(v: number) => `$${v}`}
            tick={{ fill: 'var(--text-dimmed)', fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            width={48}
          />
          <Tooltip
            cursor={{ fill: 'var(--bg-hover)' }}
            contentStyle={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-default)', borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: 'var(--text-primary)' }}
            labelFormatter={(day) => String(day)}
            formatter={(value) => formatUsd(Number(value))}
          />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: 'var(--text-secondary)' }} />
          {series.map((name, i) => (
            <Bar key={name} dataKey={name} stackId="cost" fill={SERIES[i] ?? OTHER} maxBarSize={36} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function BreakdownTable({ groups, nameLabel }: { groups: [string, Totals][]; nameLabel: string }) {
  const maxCost = Math.max(...groups.map(([, t]) => t.costUsd))
  return (
    <table className="table">
      <thead>
        <tr>
          <th>{nameLabel}</th>
          <th className="num">成本</th>
          <th className="num">输入</th>
          <th className="num">输出</th>
          <th className="num">缓存命中</th>
          <th className="num">调用</th>
        </tr>
      </thead>
      <tbody>
        {groups.map(([name, t]) => (
          <tr key={name}>
            <td>{name}</td>
            <td className="num bar-cell">
              <InlineBar value={t.costUsd} max={maxCost} />
              <span>{formatUsd(t.costUsd)}</span>
            </td>
            <td className="num">{formatTokens(t.inputTokens)}</td>
            <td className="num">{formatTokens(t.outputTokens)}</td>
            <td className="num">{formatPercent(t.inputTokens > 0 ? t.cachedInputTokens / t.inputTokens : NaN)}</td>
            <td className="num">{formatCount(t.calls)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
