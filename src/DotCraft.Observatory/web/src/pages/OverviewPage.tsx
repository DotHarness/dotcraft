import { useMemo } from 'react'
import { Link } from 'react-router'
import usageStyles from '@renderer/components/settings/usage/usage.module.css'
import { Skeleton } from '@renderer/components/ui/Skeleton'
import { formatCompactCount } from '@renderer/utils/formatCompactCount'
import { formatUsd } from '@renderer/utils/formatUsd'
import { TrendLine } from '../components/charts'
import { Hint, RangePage, Section } from '../components/parts'
import { TurnTable } from '../components/TurnTable'
import type { ActivityRow, TurnPage, UsageRow } from '../lib/api'
import { useObservatory } from '../lib/context'
import { useHref } from '../lib/filters'
import { formatBucket, formatChange, formatPercent } from '../lib/format'
import { sumUsage } from '../lib/usage'
import { useRangeLoad } from '../lib/useLoad'

interface Slice { usage: UsageRow[]; activity: ActivityRow[] }

interface Measure {
  key: string
  label: string
  path: string
  value: (slice: Slice) => number
  format: (value: number) => string
  rate?: boolean
  note?: string
}

const FAILURE_COUNT = 5

interface OverviewData {
  current: Slice
  previous: Slice
  failed: TurnPage
}

export function OverviewPage() {
  const { copy } = useObservatory()
  const state = useRangeLoad<OverviewData>(async ({ get }) => {
    const [usage, activity, previousUsage, previousActivity, failed] = await Promise.all([
      get<UsageRow[]>('usage'),
      get<ActivityRow[]>('activity'),
      get<UsageRow[]>('usage', { previous: true }),
      get<ActivityRow[]>('activity', { previous: true }),
      get<TurnPage>('turns', { params: { status: 'failed' } }),
    ])
    return { current: { usage, activity }, previous: { usage: previousUsage, activity: previousActivity }, failed }
  })
  return (
    <RangePage title={copy.nav.overview} state={state}>
      {(data) => (
        <>
          <Measures data={data} />
          <Section title={copy.recentFailures}>
            {data && data.failed.items.length === 0
              ? <p className="obs-quiet">{copy.noRecentFailures}</p>
              : <TurnTable turns={data?.failed.items.slice(0, FAILURE_COUNT)} />}
          </Section>
        </>
      )}
    </RangePage>
  )
}

const EMPTY: Slice = { usage: [], activity: [] }

function sliceByBucket(slice: Slice, buckets: string[]): Slice[] {
  const slices = new Map(buckets.map((bucket): [string, Slice] => [bucket, { usage: [], activity: [] }]))
  for (const row of slice.usage) slices.get(row.bucket)?.usage.push(row)
  for (const row of slice.activity) slices.get(row.bucket)?.activity.push(row)
  return [...slices.values()]
}

function Measures({ data }: { data?: OverviewData & { buckets: string[] } }) {
  const { copy, locale } = useObservatory()
  const href = useHref()
  const loading = !data
  const current = data?.current ?? EMPTY
  const points = useMemo(() => (data ? sliceByBucket(data.current, data.buckets) : []), [data])
  const unpriced = sumUsage(current.usage).unpricedCalls

  const measures: Measure[] = [
    {
      key: 'cost', label: copy.hero.cost, path: '/usage',
      value: ({ usage }) => sumUsage(usage).costUsd, format: (value) => formatUsd(value, locale),
      note: unpriced > 0 ? copy.unpriced(unpriced.toLocaleString(locale)) : undefined,
    },
    {
      key: 'tokens', label: copy.hero.tokens, path: '/usage',
      value: ({ usage }) => { const totals = sumUsage(usage); return totals.inputTokens + totals.outputTokens }, format: formatCompactCount,
    },
    {
      key: 'cached', label: copy.cachedShare, path: '/usage', rate: true,
      value: ({ usage }) => { const totals = sumUsage(usage); return totals.cachedInputTokens / totals.inputTokens }, format: formatPercent,
    },
    {
      key: 'members', label: copy.activeMembers, path: '/usage',
      value: ({ activity }) => new Set(activity.map((row) => row.user)).size, format: String,
    },
    {
      key: 'turns', label: copy.turnCount, path: '/turns',
      value: ({ activity }) => activity.reduce((sum, row) => sum + row.turns, 0), format: (value) => value.toLocaleString(locale),
    },
    {
      key: 'failures', label: copy.failureRateLabel, path: '/reliability', rate: true,
      value: ({ usage }) => { const totals = sumUsage(usage); return totals.failedCalls / totals.calls }, format: formatPercent,
    },
  ]

  return (
    <div className={`${usageStyles.frame} obs-overview`} aria-busy={loading}>
      {measures.map((measure) => {
        const value = measure.value(current)
        const change = formatChange(value, measure.value(data?.previous ?? EMPTY), measure.rate === true, copy.points)
        return (
          <div key={measure.key} className="obs-measure">
            <div className="obs-measure__line">
              <Link to={href(measure.path)} className="obs-measure__open">{measure.label}</Link>
              {!loading && measure.note ? <span className="obs-summary__note obs-truncate">{measure.note}</span> : null}
            </div>
            <div className="obs-measure__line">
              <span className="obs-measure__value">{loading || !Number.isFinite(value) ? '—' : measure.format(value)}</span>
              {!loading && change ? <Hint label={copy.versusPrevious}><span className="obs-summary__note obs-measure__change" tabIndex={0}>{change}</span></Hint> : null}
            </div>
            <div className="obs-measure__trend">
              {loading ? <Skeleton height={48} radius={6} /> : (
                <TrendLine
                  points={data.buckets.map((bucket, index) => {
                    const point = measure.value(points[index])
                    return { date: bucket, total: Number.isFinite(point) ? point : null }
                  })}
                  label={measure.label}
                  formatDate={(bucket) => formatBucket(bucket, locale)}
                  formatValue={measure.format}
                />
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
