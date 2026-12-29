import { useMemo, type KeyboardEvent } from 'react'
import { Bot, Sparkles } from 'lucide-react'
import { formatCompactCount } from '@renderer/utils/formatCompactCount'
import { hasFailed, type EventRow, type SpanRow } from '../lib/api'
import { useObservatory } from '../lib/context'
import type { ObservatoryCopy } from '../lib/copy'
import { argumentSummary, formatDuration } from '../lib/format'
import { failureLabel } from './parts'
import { ToolIcon } from './ToolIcon'

interface OrderedSpan {
  span: SpanRow
  depth: number
}

/** Depth-first in start order. A span whose parent never arrived starts its own branch. */
export function orderSpans(spans: SpanRow[]): OrderedSpan[] {
  const sorted = [...spans].sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  const ids = new Set(sorted.map((span) => span.spanId))
  const children = Map.groupBy(sorted, (span) => (ids.has(span.parentSpanId) ? span.parentSpanId : ''))
  const visit = (parent: string, depth: number): OrderedSpan[] =>
    (children.get(parent) ?? []).flatMap((span) => [{ span, depth }, ...visit(span.spanId, depth + 1)])
  return visit('', 0)
}

export function SpanIcon({ span }: { span: SpanRow }) {
  const operation = span.attributes['gen_ai.operation.name']
  if (operation === 'execute_tool') {
    return <ToolIcon tool={span.attributes['gen_ai.tool.name']} source={span.attributes['dotcraft.tool.source']} />
  }
  const Icon = operation === 'chat' ? Sparkles : Bot
  return <Icon size={16} strokeWidth={1.6} aria-hidden="true" />
}

function rowText(span: SpanRow, event: EventRow | undefined, copy: ObservatoryCopy): { label: string; detail: string } {
  const a = span.attributes
  switch (a['gen_ai.operation.name']) {
    case 'execute_tool':
      return {
        label: a['gen_ai.tool.name'],
        detail: argumentSummary(event?.attributes.tool_arguments),
      }
    case 'chat':
      return {
        label: a['gen_ai.request.model'],
        detail: a['gen_ai.usage.input_tokens']
          ? `${formatCompactCount(Number(a['gen_ai.usage.input_tokens']))} → ${formatCompactCount(Number(a['gen_ai.usage.output_tokens']))}`
          : event?.attributes.success === 'false' ? failureLabel(event.attributes.status_code, event.attributes.error, copy) : '',
      }
    default:
      return a['dotcraft.agent.type'] === 'subagent'
        ? { label: copy.subagent, detail: a['gen_ai.agent.name'] ?? '' }
        : { label: 'DotCraft', detail: '' }
  }
}

const OUTCOME_EVENTS = new Set(['dotcraft.tool_result', 'dotcraft.api_request'])
const GRID = [0, 0.25, 0.5, 0.75]

export function Timeline({
  ordered,
  events,
  selectedId,
  onSelect,
}: {
  ordered: OrderedSpan[]
  events: EventRow[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const { copy } = useObservatory()
  const outcomes = useMemo(
    () => new Map(events.filter(({ name }) => OUTCOME_EVENTS.has(name)).map((event) => [event.spanId, event])),
    [events],
  )
  const root = ordered[0].span
  const origin = Date.parse(root.startedAt)
  const total = Math.max(1, ...ordered.map(({ span }) => Date.parse(span.startedAt) + span.durationMs - origin))
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const index = ordered.findIndex(({ span }) => span.spanId === selectedId)
    const next = ordered[Math.min(ordered.length - 1, Math.max(0, index + step))].span.spanId
    onSelect(next)
    event.currentTarget.querySelector<HTMLElement>(`[data-span="${next}"]`)?.focus()
  }
  return (
    <div className="obs-timeline" onKeyDown={move}>
      <div className="obs-timeline__axis" aria-hidden="true">
        <span />
        <span className="obs-timeline__ticks">
          {GRID.map((tick) => <span key={tick} style={{ left: `${tick * 100}%` }}>{tick === 0 ? '0' : formatDuration(tick * total)}</span>)}
        </span>
        <span>{copy.duration}</span>
      </div>
      <div className="obs-timeline__rows" role="listbox" aria-label={copy.timeline}>
        {ordered.map(({ span, depth }) => {
          const { label, detail } = rowText(span, outcomes.get(span.spanId), copy)
          const failed = depth > 0 && hasFailed(span)
          const operation = span.attributes['gen_ai.operation.name']
          const left = ((Date.parse(span.startedAt) - origin) / total) * 100
          return (
            <button
              key={span.spanId}
              type="button"
              role="option"
              data-span={span.spanId}
              aria-selected={span.spanId === selectedId}
              className="obs-timeline__row"
              onClick={() => onSelect(span.spanId)}
            >
              <span className="obs-timeline__name" style={{ paddingLeft: depth * 16 }}>
                <span className="obs-timeline__icon"><SpanIcon span={span} /></span>
                <span className="obs-timeline__label">{label}</span>
                <span className="obs-timeline__detail">{detail}</span>
              </span>
              <span className="obs-timeline__track">
                <span
                  data-kind={operation}
                  data-error={failed || undefined}
                  style={{ left: `${left}%`, width: `${(span.durationMs / total) * 100}%` }}
                />
              </span>
              <span className="obs-timeline__duration" data-tone={failed ? 'error' : undefined}>{formatDuration(span.durationMs)}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
