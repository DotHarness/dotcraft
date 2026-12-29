import { useState, type ReactNode } from 'react'
import { DisclosureButton } from '@renderer/components/ui/DisclosureButton'
import { formatCompactCount } from '@renderer/utils/formatCompactCount'
import { formatUsd } from '@renderer/utils/formatUsd'
import { REDACTED, type EventRow, type SpanRow } from '../lib/api'
import { useObservatory } from '../lib/context'
import { formatClock, formatDuration, prettyJson } from '../lib/format'
import { Markdown } from './Markdown'
import { failureLabel } from './parts'
import { SpanIcon } from './Timeline'

const CONTENT_FIELDS = new Set(['prompt', 'response', 'tool_arguments', 'tool_output'])

export function ContentText({ value, tone }: { value: string | undefined; tone?: 'error' }) {
  const { copy } = useObservatory()
  if (value === undefined) return <span className="obs-quiet">{copy.promptMissing}</span>
  if (value === REDACTED) return <span className="obs-quiet">{copy.redacted}</span>
  return <pre className="obs-code" data-tone={tone}>{prettyJson(value)}</pre>
}

function ProseText({ value, markdown }: { value: string; markdown?: boolean }) {
  const { copy } = useObservatory()
  if (value === REDACTED) return <span className="obs-quiet">{copy.redacted}</span>
  return <div className="obs-prose">{markdown ? <Markdown content={value} /> : value}</div>
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="obs-inspector__section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

export function SpanInspector({ span, events, close }: { span: SpanRow; events: EventRow[]; close: ReactNode }) {
  const { copy, locale } = useObservatory()
  const [expanded, setExpanded] = useState(false)
  const a = span.attributes
  const isModelCall = a['gen_ai.operation.name'] === 'chat'
  const isSubagent = a['dotcraft.agent.type'] === 'subagent'
  const event = (name: string) => events.find((entry) => entry.name === `dotcraft.${name}`)?.attributes
  const tool = event('tool_result')
  const decision = event('tool_decision')
  const skill = event('skill_invocation')
  const prompt = event('user_prompt')?.prompt
  const response = event('agent_response')?.response
  const request = event('api_request')
  const error = tool?.error ?? (request?.success === 'false' ? failureLabel(request.status_code, request.error, copy) + (request.status_code ? ` (${request.status_code})` : '') : undefined)
  const title = a['gen_ai.tool.name'] ?? (isModelCall ? a['gen_ai.request.model'] : isSubagent ? copy.subagent : 'DotCraft')

  const details: Array<[string, string | undefined]> = [
    [copy.source, tool?.tool_source],
    [copy.approval, decision && `${copy.approvals[decision.decision]} ${copy.approvedBy[decision.source]}`],
    [copy.skillLoaded, skill?.['skill.name']],
    [copy.input, isModelCall && a['gen_ai.usage.input_tokens'] ? formatCompactCount(Number(a['gen_ai.usage.input_tokens'])) : undefined],
    [copy.cacheHit, isModelCall && a['gen_ai.usage.cache_read.input_tokens'] ? formatCompactCount(Number(a['gen_ai.usage.cache_read.input_tokens'])) : undefined],
    [copy.output, isModelCall && a['gen_ai.usage.output_tokens'] ? formatCompactCount(Number(a['gen_ai.usage.output_tokens'])) : undefined],
    [copy.cost, request?.cost_usd ? formatUsd(Number(request.cost_usd), locale) : undefined],
    [copy.model, isSubagent ? a['gen_ai.request.model'] : undefined],
  ]
  const shown = details.filter((entry): entry is [string, string] => Boolean(entry[1]))
  const raw = [{ name: span.name, at: span.startedAt, attributes: a }, ...events]

  return (
    <aside className="obs-inspector" aria-label={title}>
      <header>
        <span className="obs-timeline__icon"><SpanIcon span={span} /></span>
        <h2 className="obs-truncate">{title}</h2>
        <span className="obs-quiet">{formatDuration(span.durationMs)}</span>
        {close}
      </header>
      <div className="obs-inspector__body">
        {error ? <Block title={copy.error}><ContentText value={error} tone="error" /></Block> : null}
        {prompt !== undefined ? <Block title={copy.prompt}>{prompt.trim() ? <ProseText value={prompt} /> : <span className="obs-quiet">{copy.promptBlank}</span>}</Block> : null}
        {response !== undefined ? <Block title={copy.response}><ProseText value={response} markdown /></Block> : null}
        {tool ? (
          <>
            <Block title={copy.arguments}><ContentText value={tool.tool_arguments} /></Block>
            <Block title={copy.result}><ContentText value={tool.tool_output} /></Block>
          </>
        ) : null}
        {shown.length > 0 ? (
          <Block title={copy.details}>
            <dl className="obs-details">
              {shown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          </Block>
        ) : null}
        <section className="obs-inspector__section">
          <DisclosureButton expanded={expanded} onClick={() => setExpanded((value) => !value)}>{copy.allAttributes}</DisclosureButton>
          {expanded ? (
            raw.map((entry) => (
              <div key={`${entry.name}-${entry.at}`} className="obs-raw">
                <h3>{entry.name}<span>{formatClock(entry.at, locale, true)}</span></h3>
                <dl className="obs-details">
                  {Object.entries(entry.attributes)
                    .filter(([key]) => !CONTENT_FIELDS.has(key))
                    .sort(([x], [y]) => x.localeCompare(y))
                    .map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
                </dl>
              </div>
            ))
          ) : null}
        </section>
      </div>
    </aside>
  )
}
