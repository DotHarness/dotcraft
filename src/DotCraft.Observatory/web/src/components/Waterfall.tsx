import { Bot, MessageSquare, Wrench } from 'lucide-react'
import type { SpanRow } from '../lib/api'
import { formatDuration } from '../lib/format'

export interface OrderedSpan {
  span: SpanRow
  depth: number
}
export function orderSpans(spans: SpanRow[]): OrderedSpan[] {
  const ids = new Set(spans.map((s) => s.spanId))
  const children = new Map<string, SpanRow[]>()
  const roots: SpanRow[] = []
  for (const span of spans) {
    if (span.parentSpanId && ids.has(span.parentSpanId)) children.set(span.parentSpanId, [...(children.get(span.parentSpanId) ?? []), span])
    else roots.push(span)
  }
  const byStart = (x: SpanRow, y: SpanRow) => x.startedAt.localeCompare(y.startedAt)
  const result: OrderedSpan[] = []
  const visit = (span: SpanRow, depth: number) => {
    result.push({ span, depth })
    for (const child of (children.get(span.spanId) ?? []).sort(byStart)) visit(child, depth + 1)
  }
  for (const root of roots.sort(byStart)) visit(root, 0)
  return result
}

function iconFor(span: SpanRow) {
  switch (span.attributes['gen_ai.operation.name']) {
    case 'chat':
      return MessageSquare
    case 'execute_tool':
      return Wrench
    default:
      return Bot
  }
}

const TICKS = [0, 0.25, 0.5, 0.75, 1]
export function Waterfall(props: { ordered: OrderedSpan[]; root: SpanRow; selectedId: string; onSelect: (spanId: string) => void }) {
  const { ordered, root, selectedId, onSelect } = props
  const origin = Date.parse(root.startedAt)
  const end = Math.max(...ordered.map(({ span }) => Date.parse(span.startedAt) + span.durationMs))
  const total = Math.max(1, end - origin)

  return (
    <div className="waterfall" role="list">
      <div className="waterfall-axis">
        <div />
        <div className="waterfall-ticks">
          {TICKS.map((t) => (
            <span key={t} style={{ left: `${t * 100}%` }}>
              {formatDuration(t * total)}
            </span>
          ))}
        </div>
      </div>
      {ordered.map(({ span, depth }) => {
        const Icon = iconFor(span)
        const offset = ((Date.parse(span.startedAt) - origin) / total) * 100
        const width = Math.max(0.4, (span.durationMs / total) * 100)
        const failed = span.status === 'Error'
        return (
          <button
            key={span.spanId}
            type="button"
            role="listitem"
            className={`waterfall-row${span.spanId === selectedId ? ' selected' : ''}`}
            onClick={() => onSelect(span.spanId)}
          >
            <span className="waterfall-label" style={{ paddingLeft: depth * 16 }}>
              <Icon size={14} aria-hidden className={failed ? 'error-text' : undefined} />
              <span className="waterfall-name">{span.name}</span>
            </span>
            <span className="waterfall-track">
              {TICKS.slice(1, -1).map((t) => (
                <span key={t} className="waterfall-grid" style={{ left: `${t * 100}%` }} />
              ))}
              <span
                className={`waterfall-bar ${failed ? 'error' : (span.attributes['gen_ai.operation.name'] ?? 'agent')}`}
                style={{ left: `${offset}%`, width: `${width}%` }}
              />
              <span className="waterfall-duration" style={offset + width > 82 ? { right: `${100 - offset + 1}%` } : { left: `${offset + width + 1}%` }}>
                {formatDuration(span.durationMs)}
              </span>
            </span>
          </button>
        )
      })}
    </div>
  )
}
