import type { ReactNode } from 'react'
import { ArrowLeft, TriangleAlert } from 'lucide-react'
import { useNavigate } from 'react-router'
import { SegmentedControl } from '@renderer/components/settings/ui/SegmentedControl'
import usageStyles from '@renderer/components/settings/usage/usage.module.css'
import { ActionTooltip } from '@renderer/components/ui/ActionTooltip'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Select } from '@renderer/components/ui/Select'
import { UserAvatar } from '@renderer/components/ui/UserAvatar'
import { REDACTED } from '../lib/api'
import { useObservatory } from '../lib/context'
import type { ObservatoryCopy } from '../lib/copy'
import { useFilters, useHref } from '../lib/filters'
import { formatDuration, formatPercent } from '../lib/format'
import { RANGES } from '../lib/range'
import type { Loaded } from '../lib/useLoad'

/** A page over the shared filters. Its content gets no data only while the first load runs. */
export function RangePage<T>({ title, state, toolbar, children }: {
  title: string
  state: Loaded<T>
  toolbar?: ReactNode
  children: (data: T | undefined) => ReactNode
}) {
  return (
    <>
      <header className="obs-header">
        <h1 className="obs-title">{title}</h1>
        <FilterControls />
      </header>
      <div className="obs-body" aria-busy={state.loading}>
        {toolbar}
        {state.error && state.data ? <StaleNotice retry={state.retry} /> : null}
        {state.error && !state.data ? <LoadError retry={state.retry} /> : children(state.data)}
      </div>
    </>
  )
}

function FilterControls() {
  const { copy, facets } = useObservatory()
  const [filters, setFilters] = useFilters()
  const options = (all: string, values: string[], current: string) => [
    { value: '', label: all },
    ...(current && !values.includes(current) ? [current, ...values] : values).map((value) => ({ value, label: value })),
  ]
  return (
    <div className="obs-filters">
      <Select
        appearance="frameless"
        value={filters.user}
        ariaLabel={copy.member}
        options={options(copy.allMembers, facets.users, filters.user)}
        onValueChange={(user) => setFilters({ user })}
      />
      <Select
        appearance="frameless"
        value={filters.model}
        ariaLabel={copy.model}
        options={options(copy.allModels, facets.models, filters.model)}
        onValueChange={(model) => setFilters({ model })}
      />
      <SegmentedControl
        value={filters.range}
        ariaLabel={copy.range}
        options={RANGES.map((value) => ({ value, label: copy.ranges[value] }))}
        onChange={(range) => setFilters({ range })}
      />
    </div>
  )
}

function StaleNotice({ retry }: { retry: () => void }) {
  const { copy } = useObservatory()
  return (
    <div className="obs-stale" role="status">
      <TriangleAlert size={16} strokeWidth={1.8} aria-hidden="true" />
      <span>{copy.staleFailed}</span>
      <Button variant="ghost" size="sm" onClick={retry}>{copy.retry}</Button>
    </div>
  )
}

export function BackToTurns() {
  const { copy } = useObservatory()
  const href = useHref()
  const navigate = useNavigate()
  return <IconButton icon={<ArrowLeft size={16} aria-hidden="true" />} label={copy.back} onClick={() => void navigate(href('/turns'))} />
}

export function LoadError({ retry }: { retry: () => void }) {
  const { copy } = useObservatory()
  return (
    <div className="obs-message" role="alert">
      <span>{copy.loadFailed}</span>
      <Button variant="secondary" onClick={retry}>{copy.retry}</Button>
    </div>
  )
}

export function Message({ children }: { children: ReactNode }) {
  return <div className="obs-message">{children}</div>
}

export function Member({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <span className="obs-member">
      <UserAvatar name={name.replaceAll('.', ' ')} avatarUrl={null} size={size} neutral />
      <span className="obs-truncate">{name}</span>
    </span>
  )
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="obs-section">
      <div className="obs-section__head">
        <h2 className={usageStyles.cardTitle}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

export function ShareBar({ value, max, color }: { value: number; max: number; color: string }) {
  return (
    <span className="obs-share" aria-hidden="true">
      <span style={{ width: `${value > 0 && max > 0 ? Math.max(1.5, (value / max) * 100) : 0}%`, background: color }} />
    </span>
  )
}

export function Hint({ label, children }: { label: string; children: ReactNode }) {
  return <ActionTooltip label={label}>{children}</ActionTooltip>
}

export function promptText(prompt: string | null | undefined, copy: ObservatoryCopy): { text: string; placeholder: boolean } {
  if (prompt === null || prompt === undefined) return { text: copy.promptMissing, placeholder: true }
  if (prompt === REDACTED) return { text: copy.promptHidden, placeholder: true }
  if (!prompt.trim()) return { text: copy.promptBlank, placeholder: true }
  return { text: prompt, placeholder: false }
}

/** Telemetry records a status code and an error type, never the provider's message. */
export function failureReason(statusCode: string | undefined, error: string | undefined): 'rate_limited' | 'unavailable' | 'content_filter' | 'other' {
  if (statusCode === '429') return 'rate_limited'
  if (statusCode?.startsWith('5')) return 'unavailable'
  return error === 'content_filter' ? 'content_filter' : 'other'
}

/** Names a failure by its reason, or by its error type when no reason is known. */
export function failureLabel(statusCode: string | undefined, error: string | undefined, copy: ObservatoryCopy): string {
  const reason = failureReason(statusCode, error)
  return reason === 'other' && !statusCode && error ? error.slice(error.lastIndexOf('.') + 1) : copy.reasons[reason]
}

const ATTENTION_RATE = 0.1

export function FailureCell({ failures, total, attention = ATTENTION_RATE }: { failures: number; total: number; attention?: number }) {
  const { locale } = useObservatory()
  const rate = total > 0 ? failures / total : 0
  return (
    <span role="cell" data-tone={rate >= attention ? 'error' : undefined} className="obs-rate">
      <span className="obs-quiet">{failures.toLocaleString(locale)}</span>
      <span>{formatPercent(rate)}</span>
    </span>
  )
}

export function CountBar({ value, max }: { value: number; max: number }) {
  const { locale } = useObservatory()
  return (
    <span role="cell" className="obs-bar-cell">
      <ShareBar value={value} max={max} color="var(--chart-series-1)" />
      <span>{value.toLocaleString(locale)}</span>
    </span>
  )
}

/** Latencies span several orders of magnitude, so the track is logarithmic. */
function trackPosition(ms: number, min: number, max: number): number {
  return (Math.log10(Math.max(ms, min) / min) / Math.log10(max / min)) * 100
}

/** Three cells: p50, the range between, and p95. */
export function LatencyCells({ p50Ms, p95Ms, min = 10, max }: { p50Ms: number | null; p95Ms: number | null; min?: number; max: number }) {
  if (p50Ms === null || p95Ms === null) return <span role="cell" data-column="latency" data-span="3" className="obs-quiet">—</span>
  return (
    <>
      <span role="cell" data-column="latency">{formatDuration(p50Ms)}</span>
      <span role="cell" data-column="latency" className="obs-range" aria-hidden="true">
        <span style={{ left: `${trackPosition(p50Ms, min, max)}%`, right: `${100 - trackPosition(p95Ms, min, max)}%` }} />
      </span>
      <span role="cell" data-column="latency" data-align="start">{formatDuration(p95Ms)}</span>
    </>
  )
}
