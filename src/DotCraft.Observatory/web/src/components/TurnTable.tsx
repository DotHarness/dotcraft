import { Fragment } from 'react'
import { Bot } from 'lucide-react'
import { Link } from 'react-router'
import { Skeleton } from '@renderer/components/ui/Skeleton'
import { StatusIndicator } from '@renderer/components/ui/StatusIndicator'
import { formatCompactCount } from '@renderer/utils/formatCompactCount'
import { formatUsd } from '@renderer/utils/formatUsd'
import type { TurnRow } from '../lib/api'
import { useObservatory } from '../lib/context'
import { useHref } from '../lib/filters'
import { dayHeading, formatClock, formatDuration } from '../lib/format'
import { Hint, Member, promptText } from './parts'

export function TurnTable({ turns }: { turns?: TurnRow[] }) {
  const { copy, locale } = useObservatory()
  return (
    <div className="obs-turns" role="table" aria-label={copy.nav.turns}>
      <div className="obs-turns__head" role="row">
        <span role="columnheader">{copy.request}</span>
        <span role="columnheader">{copy.member}</span>
        <span role="columnheader" data-column="model">{copy.model}</span>
        <span role="columnheader">{copy.duration}</span>
        <span role="columnheader" data-column="tools">{copy.toolCalls}</span>
        <span role="columnheader" data-column="tokens">{copy.input}</span>
        <span role="columnheader" data-column="tokens">{copy.output}</span>
        <span role="columnheader">{copy.cost}</span>
        <span role="columnheader">{copy.ended}</span>
      </div>
      {!turns
        ? Array.from({ length: 10 }, (_, index) => (
            <div key={index} className="obs-turns__row"><Skeleton width={`${46 + (index % 4) * 12}%`} height={12} /></div>
          ))
        : turns.map((turn, index) => {
            const heading = dayHeading(turn.endedAt, locale, copy)
            const previous = turns[index - 1]
            return (
              <Fragment key={`${turn.traceId}/${turn.turnId}`}>
                {!previous || dayHeading(previous.endedAt, locale, copy) !== heading ? (
                  <div className="obs-turns__day" role="row"><span role="cell">{heading}</span></div>
                ) : null}
                <TurnLine turn={turn} />
              </Fragment>
            )
          })}
    </div>
  )
}

function TurnLine({ turn }: { turn: TurnRow }) {
  const { copy, locale } = useObservatory()
  const href = useHref()
  const prompt = promptText(turn.prompt, copy)
  const trouble = turn.status === 'failed' || turn.status === 'cancelled'
  return (
    <div className="obs-turns__row" role="row" data-interactive="">
      <span role="cell" className="obs-turns__request">
        <Link
          to={href(`/turns/${turn.traceId}`, { turn: turn.turnId })}
          className="obs-row-link obs-truncate"
          data-placeholder={prompt.placeholder || undefined}
        >
          {prompt.text}
        </Link>
        {turn.agentType === 'subagent' ? (
          <Hint label={copy.subagent}><span className="obs-mark" role="img" aria-label={copy.subagent}><Bot size={14} strokeWidth={1.8} aria-hidden="true" /></span></Hint>
        ) : null}
        {trouble ? (
          <Hint label={copy.statuses[turn.status]}>
            <span className="obs-mark"><StatusIndicator tone={turn.status === 'failed' ? 'error' : 'neutral'} label={copy.statuses[turn.status]} /></span>
          </Hint>
        ) : null}
      </span>
      <span role="cell"><Member name={turn.user} /></span>
      <span role="cell" data-column="model" className="obs-truncate">{turn.model}</span>
      <span role="cell">{formatDuration(turn.durationMs)}</span>
      <span role="cell" data-column="tools">{turn.toolCallCount}</span>
      <span role="cell" data-column="tokens">{formatCompactCount(turn.inputTokens)}</span>
      <span role="cell" data-column="tokens">{formatCompactCount(turn.outputTokens)}</span>
      <span role="cell">{turn.costUsd === null ? <Hint label={copy.noPrice}><span className="obs-above-link" tabIndex={0}>—</span></Hint> : formatUsd(turn.costUsd, locale)}</span>
      <span role="cell">{formatClock(turn.endedAt, locale)}</span>
    </div>
  )
}
