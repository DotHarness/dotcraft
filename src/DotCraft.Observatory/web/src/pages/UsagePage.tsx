import { useMemo, useState } from 'react'
import { SegmentedControl } from '@renderer/components/settings/ui/SegmentedControl'
import { buildChartPoints, buildChartSeries } from '@renderer/components/settings/usage/chartSeries'
import { CHART_HEIGHT, ChartLegend } from '@renderer/components/settings/usage/UsageChartParts'
import usageStyles from '@renderer/components/settings/usage/usage.module.css'
import { getChannelVisualMeta } from '@renderer/components/ui/channelMeta'
import { Select } from '@renderer/components/ui/Select'
import { Skeleton } from '@renderer/components/ui/Skeleton'
import { formatCompactCount } from '@renderer/utils/formatCompactCount'
import { formatCompactUsd, formatUsd } from '@renderer/utils/formatUsd'
import { StackedChart } from '../components/charts'
import { Hint, Member, RangePage, Section, ShareBar } from '../components/parts'
import type { UsageRow } from '../lib/api'
import { useObservatory } from '../lib/context'
import { useFilters } from '../lib/filters'
import { formatBucket, formatPercent } from '../lib/format'
import { groupTotals, historyFrom, sumUsage, type UsageGroup, type UsageMetric, type UsageTotals } from '../lib/usage'
import { useRangeLoad } from '../lib/useLoad'

const NO_BUCKETS: string[] = []

export function UsagePage() {
  const { copy } = useObservatory()
  const state = useRangeLoad(async ({ get }) => ({ rows: await get<UsageRow[]>('usage') }))
  return (
    <RangePage title={copy.nav.usage} state={state}>
      {(data) => <UsageContent rows={data?.rows} buckets={data?.buckets ?? NO_BUCKETS} />}
    </RangePage>
  )
}

function UsageContent({ rows, buckets }: { rows?: UsageRow[]; buckets: string[] }) {
  const { copy, locale } = useObservatory()
  const [metric, setMetric] = useState<UsageMetric>('cost')
  const [chosenGroup, setGroup] = useState<UsageGroup>('model')
  const group = metric !== 'tokens' && chosenGroup === 'tokenType' ? 'model' : chosenGroup
  const history = useMemo(() => (rows ? historyFrom(rows, metric, group) : null), [rows, metric, group])
  const series = useMemo(() => buildChartSeries(history, group === 'purpose' ? 4 : undefined), [history, group])
  const points = useMemo(() => buildChartPoints(history, buckets, series), [history, buckets, series])
  const totals = useMemo(() => sumUsage(rows ?? []), [rows])

  const formatValue = metric === 'cost' ? (value: number) => formatUsd(value, locale) : formatCompactCount
  const total = metric === 'cost' ? totals.costUsd : metric === 'calls' ? totals.calls : totals.inputTokens + totals.outputTokens
  const priced = totals.unpricedCalls < totals.calls
  const heroValue = !rows || rows.length === 0 || (metric === 'cost' && !priced) ? '—' : formatValue(total)
  const labelFor = (key: string) => (key === 'other' ? copy.other : group === 'tokenType' ? copy.tokenTypes[key] : group === 'purpose' ? copy.purposes[key] ?? key : group === 'channel' ? getChannelVisualMeta(key).label : key)
  const colors = new Map(series.map((entry) => [entry.key, entry.color]))
  const colorFor = (dimension: UsageGroup, key: string) =>
    dimension === group ? colors.get(key) ?? 'var(--chart-series-other)' : 'var(--chart-series-other)'

  const figures: Array<[string, string]> = [
    [copy.input, formatCompactCount(totals.inputTokens)],
    [copy.output, formatCompactCount(totals.outputTokens)],
    [copy.reasoning, formatCompactCount(totals.reasoningOutputTokens)],
    [copy.cacheHit, formatPercent(totals.cachedInputTokens / totals.inputTokens)],
    [copy.calls, formatCompactCount(totals.calls)],
  ]

  return (
    <>
      <div className={`${usageStyles.frame} ${usageStyles.card}`} aria-busy={!rows}>
        <div className={usageStyles.cardHeader}>
          <SegmentedControl
            value={metric}
            ariaLabel={copy.metric}
            options={(['cost', 'tokens', 'calls'] as const).map((value) => ({ value, label: copy.metrics[value] }))}
            onChange={setMetric}
          />
          <Select
            appearance="frameless"
            value={group}
            ariaLabel={copy.groupBy}
            options={(['model', 'user', 'purpose', 'channel', 'tokenType'] as const).map((value) => ({
              value,
              label: copy.groups[value],
              disabled: value === 'tokenType' && metric !== 'tokens',
            }))}
            onValueChange={setGroup}
          />
        </div>
        <div className="obs-summary">
          <div className={usageStyles.hero}>
            <span className={usageStyles.heroLabel}>{copy.hero[metric]}</span>
            <span className={usageStyles.heroValue}>{heroValue}</span>
            <span className="obs-summary__note">
              {metric === 'cost' && totals.unpricedCalls > 0 ? copy.unpriced(totals.unpricedCalls.toLocaleString(locale)) : ''}
            </span>
          </div>
          <dl className="obs-figures">
            {figures.map(([label, value]) => (
              <div key={label}>
                <dd>{rows && rows.length > 0 ? value : '—'}</dd>
                <dt>{label}</dt>
              </div>
            ))}
          </dl>
        </div>
        <div className={usageStyles.chart}>
          {!rows ? (
            <Skeleton height={CHART_HEIGHT} radius={8} />
          ) : rows.length === 0 || total <= 0 ? (
            <div className={usageStyles.empty}>{rows.length === 0 ? copy.usageEmpty : copy.noPrice}</div>
          ) : (
            <StackedChart
              points={points}
              series={series}
              labelFor={labelFor}
              totalLabel={copy.total}
              formatDate={(bucket) => formatBucket(bucket, locale)}
              formatValue={formatValue}
              formatAxis={metric === 'cost' ? (value) => formatCompactUsd(value, locale) : formatCompactCount}
              allowDecimals={metric === 'cost'}
            />
          )}
        </div>
        <div className={usageStyles.historyLegend}>
          {rows && total > 0 ? <ChartLegend series={series} labelFor={labelFor} /> : null}
        </div>
      </div>

      {rows && rows.length === 0 ? null : (
        <div className="obs-columns">
          <Breakdown dimension="user" rows={rows} colorFor={colorFor} />
          <Breakdown dimension="model" rows={rows} colorFor={colorFor} />
        </div>
      )}
    </>
  )
}

function Breakdown({
  dimension,
  rows,
  colorFor,
}: {
  dimension: 'user' | 'model'
  rows?: UsageRow[]
  colorFor: (dimension: UsageGroup, key: string) => string
}) {
  const { copy, locale } = useObservatory()
  const [filters, setFilters] = useFilters()
  const groups = useMemo(() => (rows ? groupTotals(rows, dimension) : []), [rows, dimension])
  const max = Math.max(0, ...groups.map(([, totals]) => totals.costUsd))
  const cost = (totals: UsageTotals) =>
    totals.unpricedCalls === totals.calls
      ? <Hint label={copy.noPrice}><span tabIndex={0}>—</span></Hint>
      : formatUsd(totals.costUsd, locale)
  return (
    <Section title={dimension === 'user' ? copy.members : copy.models}>
      <div className={usageStyles.frame}>
        <div className="obs-table obs-breakdown" role="table" aria-label={dimension === 'user' ? copy.members : copy.models}>
          <div className="obs-table__head" role="row">
            <span role="columnheader">{dimension === 'user' ? copy.member : copy.model}</span>
            <span role="columnheader">{copy.cost}</span>
            <span role="columnheader">{copy.input}</span>
            <span role="columnheader">{copy.output}</span>
            <span role="columnheader">{copy.cacheHit}</span>
            <span role="columnheader">{copy.calls}</span>
          </div>
          {!rows
            ? Array.from({ length: 5 }, (_, index) => <div key={index} className="obs-table__row"><Skeleton width={120 + (index % 3) * 24} height={12} /></div>)
            : groups.map(([key, totals]) => (
                <div
                  key={key}
                  className="obs-table__row"
                  role="row"
                  data-interactive=""
                  onClick={() => setFilters({ [dimension]: filters[dimension] === key ? '' : key })}
                >
                  <span role="cell" className="obs-breakdown__name">
                    <button type="button" className="obs-row-button" aria-pressed={filters[dimension] === key}>
                      {dimension === 'user' ? <Member name={key} /> : <span className="obs-truncate">{key}</span>}
                    </button>
                    <ShareBar value={totals.costUsd} max={max} color={colorFor(dimension, key)} />
                  </span>
                  <span role="cell">{cost(totals)}</span>
                  <span role="cell">{formatCompactCount(totals.inputTokens)}</span>
                  <span role="cell">{formatCompactCount(totals.outputTokens)}</span>
                  <span role="cell">{formatPercent(totals.cachedInputTokens / totals.inputTokens)}</span>
                  <span role="cell">{totals.calls.toLocaleString(locale)}</span>
                </div>
              ))}
        </div>
      </div>
    </Section>
  )
}
