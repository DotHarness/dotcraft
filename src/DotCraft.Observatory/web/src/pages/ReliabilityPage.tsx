import { useMemo } from 'react'
import { buildChartPoints, buildChartSeries } from '@renderer/components/settings/usage/chartSeries'
import { CHART_HEIGHT, ChartLegend } from '@renderer/components/settings/usage/UsageChartParts'
import usageStyles from '@renderer/components/settings/usage/usage.module.css'
import { Skeleton } from '@renderer/components/ui/Skeleton'
import { formatCompactCount } from '@renderer/utils/formatCompactCount'
import { StackedChart } from '../components/charts'
import { CountBar, FailureCell, failureLabel, failureReason, LatencyCells, RangePage, Section } from '../components/parts'
import type { ModelFailureRow, ModelStatsRow } from '../lib/api'
import { useObservatory } from '../lib/context'
import { useFilters } from '../lib/filters'
import { formatBucket, formatPercent } from '../lib/format'
import { historyOf } from '../lib/usage'
import { useRangeLoad } from '../lib/useLoad'

/** A provider that fails one call in twenty is already felt, well before a tool that does. */
const MODEL_ATTENTION_RATE = 0.05

interface ReliabilityData {
  models: ModelStatsRow[]
  failures: ModelFailureRow[]
}

export function ReliabilityPage() {
  const { copy } = useObservatory()
  const state = useRangeLoad<ReliabilityData>(async ({ get }) => {
    const [models, failures] = await Promise.all([get<ModelStatsRow[]>('models'), get<ModelFailureRow[]>('model-failures')])
    return { models, failures }
  })
  return (
    <RangePage title={copy.nav.reliability} state={state}>
      {(data) => <ReliabilityContent data={data} />}
    </RangePage>
  )
}

function ReliabilityContent({ data }: { data?: ReliabilityData & { buckets: string[] } }) {
  const { copy, locale } = useObservatory()
  const [filters, setFilters] = useFilters()
  const loading = !data
  const models = data?.models ?? []
  const history = useMemo(
    () => historyOf((data?.failures ?? []).map((row) => ({
      bucket: row.bucket,
      key: failureReason(row.statusCode, row.error),
      value: row.failures,
    })), 'reason'),
    [data],
  )
  // Four reasons are the whole set, so none folds. The vague one takes the neutral colour.
  const series = useMemo(
    () => buildChartSeries(history, 4).map((entry) => (entry.key === 'other' ? { ...entry, color: 'var(--chart-series-other)' } : entry)),
    [history],
  )
  const points = useMemo(() => buildChartPoints(history, data?.buckets ?? [], series), [history, data, series])
  const failed = models.reduce((sum, row) => sum + row.failures, 0)
  const calls = models.reduce((sum, row) => sum + row.calls, 0)
  const maxCalls = Math.max(...models.map((row) => row.calls))
  const maxMs = Math.max(...models.map((row) => row.p95Ms ?? 0))
  const labelFor = (key: string) => copy.reasons[key]

  return (
    <>
      <div className={`${usageStyles.frame} ${usageStyles.card}`} aria-busy={loading}>
        <div className={usageStyles.hero}>
          <span className={usageStyles.heroLabel}>{copy.failedCalls}</span>
          <span className={usageStyles.heroValue}>{loading ? '—' : failed.toLocaleString(locale)}</span>
          <span className="obs-summary__note">{loading || failed === 0 ? '' : copy.failureShare(formatPercent(failed / calls))}</span>
        </div>
        <div className={usageStyles.chart}>
          {loading ? <Skeleton height={CHART_HEIGHT} radius={8} /> : failed === 0 ? <div className={usageStyles.empty}>{copy.noFailures}</div> : (
            <StackedChart
              points={points}
              series={series}
              labelFor={labelFor}
              totalLabel={copy.total}
              formatDate={(bucket) => formatBucket(bucket, locale)}
              formatValue={formatCompactCount}
              formatAxis={formatCompactCount}
              allowDecimals={false}
            />
          )}
        </div>
        <div className={usageStyles.historyLegend}>{loading || failed === 0 ? null : <ChartLegend series={series} labelFor={labelFor} />}</div>
      </div>

      <Section title={copy.models}>
        <div className={usageStyles.frame}>
          <div className="obs-table obs-models" role="table" aria-label={copy.models}>
            <div className="obs-table__head" role="row">
              <span role="columnheader">{copy.model}</span>
              <span role="columnheader">{copy.calls}</span>
              <span role="columnheader">{copy.failureRate}</span>
              <span role="columnheader" data-column="latency" data-span="3">{copy.typicalToSlow}</span>
              <span role="columnheader">{copy.people}</span>
            </div>
            {loading
              ? Array.from({ length: 5 }, (_, index) => <div key={index} className="obs-table__row"><Skeleton width={130} height={12} /></div>)
              : models.map((row) => (
                  <div key={row.model} className="obs-table__row" role="row" data-interactive="" onClick={() => setFilters({ model: filters.model === row.model ? '' : row.model })}>
                    <span role="cell"><button type="button" className="obs-row-button" aria-pressed={filters.model === row.model}><span className="obs-truncate">{row.model}</span></button></span>
                    <CountBar value={row.calls} max={maxCalls} />
                    <FailureCell failures={row.failures} total={row.calls} attention={MODEL_ATTENTION_RATE} />
                    <LatencyCells p50Ms={row.p50Ms} p95Ms={row.p95Ms} min={1000} max={maxMs} />
                    <span role="cell">{row.users}</span>
                  </div>
                ))}
          </div>
        </div>
      </Section>
      {loading || failed === 0 ? null : <Reasons rows={data.failures} />}
    </>
  )
}

function Reasons({ rows }: { rows: ModelFailureRow[] }) {
  const { copy } = useObservatory()
  const groups = useMemo(() => {
    const byCode = new Map<string, ModelFailureRow[]>()
    for (const row of rows) {
      const key = `${failureLabel(row.statusCode, row.error, copy)}/${row.statusCode}`
      byCode.set(key, [...(byCode.get(key) ?? []), row])
    }
    return [...byCode]
      .map(([key, group]) => ({
        key,
        label: failureLabel(group[0].statusCode, group[0].error, copy),
        statusCode: group[0].statusCode,
        failures: group.reduce((sum, row) => sum + row.failures, 0),
        models: new Set(group.map((row) => row.model)).size,
        users: new Set(group.map((row) => row.user)).size,
      }))
      .sort((a, b) => b.failures - a.failures)
  }, [rows, copy])
  return (
    <Section title={copy.failureReasons}>
      <div className={usageStyles.frame}>
        <div className="obs-table obs-reasons" role="table" aria-label={copy.reason}>
          <div className="obs-table__head" role="row">
            <span role="columnheader">{copy.reason}</span>
            <span role="columnheader">{copy.statusCode}</span>
            <span role="columnheader">{copy.failureRate}</span>
            <span role="columnheader">{copy.modelsAffected}</span>
            <span role="columnheader">{copy.people}</span>
          </div>
          {groups.map((row) => (
            <div key={row.key} className="obs-table__row" role="row">
              <span role="cell">{row.label}</span>
              <span role="cell" className={row.statusCode ? undefined : 'obs-quiet'}>{row.statusCode || '—'}</span>
              <CountBar value={row.failures} max={groups[0].failures} />
              <span role="cell">{row.models}</span>
              <span role="cell">{row.users}</span>
            </div>
          ))}
        </div>
      </div>
    </Section>
  )
}
