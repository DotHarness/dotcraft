import { useEffect, useMemo, useState } from 'react'
import { MessageSquare, X } from 'lucide-react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { Button } from '@renderer/components/ui/Button'
import { getChannelVisualMeta } from '@renderer/components/ui/channelMeta'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Skeleton } from '@renderer/components/ui/Skeleton'
import { StatusIndicator } from '@renderer/components/ui/StatusIndicator'
import { formatCompactCount } from '@renderer/utils/formatCompactCount'
import { formatUsd } from '@renderer/utils/formatUsd'
import { BackToTurns, Hint, LoadError, Member, Message, promptText } from '../components/parts'
import { SpanInspector } from '../components/SpanInspector'
import { orderSpans, Timeline } from '../components/Timeline'
import { hasFailed, RequestError, type TurnDetail } from '../lib/api'
import { useObservatory } from '../lib/context'
import { useHref } from '../lib/filters'
import { formatDateTime, formatDuration } from '../lib/format'
import { useLoad } from '../lib/useLoad'

export function TurnDetailPage() {
  const { traceId = '' } = useParams()
  const [params] = useSearchParams()
  const turnId = params.get('turn')
  return <TurnDetail key={`${traceId}/${turnId}`} traceId={traceId} turnId={turnId} />
}

function TurnDetail({ traceId, turnId }: { traceId: string; turnId: string | null }) {
  const { copy, request } = useObservatory()
  const { data, error, retry } = useLoad(traceId, (signal) => request<TurnDetail>(`/api/turns/${encodeURIComponent(traceId)}`, signal))
  if (data) return <TurnContent detail={data} turnId={turnId} />
  return (
    <>
      <header className="obs-header" data-detail="">
        <BackToTurns />
        {error ? null : <Skeleton width={320} height={16} />}
      </header>
      <div className="obs-body">
        {!error
          ? Array.from({ length: 9 }, (_, index) => <Skeleton key={index} width={`${40 + (index % 5) * 11}%`} height={14} />)
          : error instanceof RequestError && error.status === 404 ? <Message>{copy.turnMissing}</Message> : <LoadError retry={retry} />}
      </div>
    </>
  )
}

function TurnContent({ detail, turnId }: { detail: TurnDetail; turnId: string | null }) {
  const { copy, locale } = useObservatory()
  const href = useHref()
  const navigate = useNavigate()
  const ordered = useMemo(() => orderSpans(detail.spans), [detail])
  const root = ordered[0].span
  const turn = root.attributes
  const status = turn['dotcraft.turn.status']
  // A subagent's turn shares its parent's trace, so opening it lands on its own part.
  const nested = turnId && turnId !== turn['dotcraft.turn.id']
    ? detail.spans.find((span) => span.attributes['dotcraft.turn.id'] === turnId && span.attributes['gen_ai.operation.name'] === 'invoke_agent')
    : undefined
  // The last failed step is the one that ended the turn.
  const failure = status === 'failed' ? ordered.findLast(({ span, depth }) => depth > 0 && hasFailed(span)) : undefined
  const [selectedId, setSelectedId] = useState<string | null>(nested?.spanId ?? failure?.span.spanId ?? root.spanId)
  // Where the inspector replaces the timeline, only a step the reader chose may cover it.
  const [chosen, setChosen] = useState(false)
  const select = (id: string) => {
    setSelectedId(id)
    setChosen(true)
  }
  const selected = detail.spans.find((span) => span.spanId === selectedId)
  const prompt = promptText(
    detail.events.find((event) => event.name === 'dotcraft.user_prompt' && event.spanId === root.spanId)?.attributes.prompt,
    copy,
  )

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedId(null)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [])

  const figures: Array<[string, string]> = [
    [copy.duration, formatDuration(root.durationMs)],
    [copy.input, formatCompactCount(Number(turn['gen_ai.usage.input_tokens'] ?? 0))],
    [copy.output, formatCompactCount(Number(turn['gen_ai.usage.output_tokens'] ?? 0))],
    [copy.cost, turn['dotcraft.cost_usd'] ? formatUsd(Number(turn['dotcraft.cost_usd']), locale) : '—'],
    [copy.model, turn['gen_ai.request.model'] ?? '—'],
    [copy.entry, turn['dotcraft.channel'] ? getChannelVisualMeta(turn['dotcraft.channel']).label : '—'],
    [copy.started, formatDateTime(root.startedAt, locale)],
  ]

  return (
    <>
      <header className="obs-header" data-detail="">
        <BackToTurns />
        <h1 className="obs-title obs-truncate" data-placeholder={prompt.placeholder || undefined} title={prompt.text}>{prompt.text}</h1>
        {status === 'failed' || status === 'cancelled' ? (
          <Hint label={copy.statuses[status]}>
            <span className="obs-mark"><StatusIndicator tone={status === 'failed' ? 'error' : 'neutral'} label={copy.statuses[status]} /></span>
          </Hint>
        ) : null}
        <span className="obs-header__spacer" />
        <Button
          variant="secondary"
          iconLeft={<MessageSquare size={14} aria-hidden="true" />}
          onClick={() => void navigate(href(`/conversations/${encodeURIComponent(turn['gen_ai.conversation.id'])}`))}
        >
          {copy.openChat}
        </Button>
      </header>
      <dl className="obs-facts">
        <div><dd><Member name={root.user} size={16} /></dd><dt>{copy.member}</dt></div>
        {figures.map(([label, value]) => <div key={label}><dd>{value}</dd><dt>{label}</dt></div>)}
      </dl>
      <div className="obs-trace" data-inspecting={selected ? (chosen ? 'chosen' : 'initial') : undefined}>
        <Timeline ordered={ordered} events={detail.events} selectedId={selectedId} onSelect={select} />
        {selected ? (
          <SpanInspector
            key={selected.spanId}
            span={selected}
            events={detail.events.filter((event) => event.spanId === selected.spanId)}
            close={<IconButton icon={<X size={16} aria-hidden="true" />} label={copy.close} onClick={() => setSelectedId(null)} />}
          />
        ) : null}
      </div>
    </>
  )
}
