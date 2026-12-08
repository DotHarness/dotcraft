import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { StatusBadge, StateMessage } from '../components/common'
import { EventCard } from '../components/EventCard'
import { Waterfall, orderSpans } from '../components/Waterfall'
import type { SpanRow, TurnDetail } from '../lib/api'
import { formatDuration, formatTime, formatTokens, formatUsd } from '../lib/format'
import { useApi } from '../lib/useApi'

export function TurnDetailPage() {
  const { traceId = '' } = useParams()
  const state = useApi<TurnDetail>(`/api/turns/${encodeURIComponent(traceId)}`)
  return (
    <StateMessage state={state} empty="">
      {(detail) => <TurnView detail={detail} />}
    </StateMessage>
  )
}

function TurnView({ detail }: { detail: TurnDetail }) {
  const ordered = useMemo(() => orderSpans(detail.spans), [detail.spans])
  const root = ordered[0]?.span
  const [selectedId, setSelectedId] = useState(root?.spanId)
  const selected = detail.spans.find((s) => s.spanId === selectedId) ?? root
  if (!root || !selected) return <div className="state-message">这个 trace 没有 span。</div>

  const a = root.attributes
  const conversationId = a['gen_ai.conversation.id']
  const cost = a['dotcraft.cost_usd'] !== undefined ? Number(a['dotcraft.cost_usd']) : null
  const status = a['dotcraft.turn.status'] ?? root.status

  return (
    <>
      <div className="breadcrumb">
        <Link to="/turns">Turns</Link>
        <span>/</span>
        <span className="mono">{a['dotcraft.turn.id'] ?? detail.traceId}</span>
      </div>
      <div className="page-heading">
        <h1 className="page-title">{root.name}</h1>
        <StatusBadge status={status} />
      </div>
      <dl className="facts">
        <Fact label="成员" value={root.user} />
        <Fact label="开始" value={formatTime(root.startedAt)} />
        <Fact label="耗时" value={formatDuration(root.durationMs)} />
        <Fact label="模型" value={a['gen_ai.request.model']} />
        <Fact label="入口" value={a['dotcraft.channel']} />
        <Fact
          label="token（入/出）"
          value={`${formatTokens(Number(a['gen_ai.usage.input_tokens'] ?? 0))} / ${formatTokens(Number(a['gen_ai.usage.output_tokens'] ?? 0))}`}
        />
        <Fact label="成本" value={formatUsd(cost)} />
        {conversationId && (
          <div className="fact">
            <dt>对话</dt>
            <dd>
              <Link to={`/conversations/${encodeURIComponent(conversationId)}`}>查看完整对话</Link>
            </dd>
          </div>
        )}
      </dl>

      <div className="detail-grid">
        <Waterfall ordered={ordered} root={root} selectedId={selected.spanId} onSelect={setSelectedId} />
        <SpanPanel span={selected} events={detail.events.filter((e) => e.spanId === selected.spanId)} />
      </div>
    </>
  )
}

function Fact({ label, value }: { label: string; value?: string }) {
  if (!value) return null
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

const HIDDEN_SPAN_ATTRIBUTES = new Set(['gen_ai.conversation.id', 'dotcraft.turn.id'])

function SpanPanel({ span, events }: { span: SpanRow; events: TurnDetail['events'] }) {
  const attributes = Object.entries(span.attributes)
    .filter(([key]) => !HIDDEN_SPAN_ATTRIBUTES.has(key))
    .sort(([x], [y]) => x.localeCompare(y))
  return (
    <aside className="span-panel">
      <header>
        <h2>{span.name}</h2>
        <span className="dimmed">
          {formatDuration(span.durationMs)} · {formatTime(span.startedAt)}
        </span>
      </header>
      {events.length > 0 && (
        <div className="panel-block">
          <h3>事件</h3>
          {events.map((event, i) => (
            <EventCard key={`${event.at}-${i}`} event={event} />
          ))}
        </div>
      )}
      <div className="panel-block">
        <h3>属性</h3>
        <dl className="attributes">
          {attributes.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </aside>
  )
}
