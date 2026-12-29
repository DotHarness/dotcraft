import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { ToolDisclosure } from '@renderer/components/conversation/ToolDisclosure'
import { Skeleton } from '@renderer/components/ui/Skeleton'
import { StatusIndicator } from '@renderer/components/ui/StatusIndicator'
import { Markdown } from '../components/Markdown'
import { BackToTurns, LoadError, Member, Message, promptText } from '../components/parts'
import { ContentText } from '../components/SpanInspector'
import { ToolIcon } from '../components/ToolIcon'
import { REDACTED, type ContentEntry } from '../lib/api'
import { useObservatory } from '../lib/context'
import { useHref } from '../lib/filters'
import { argumentSummary, formatDateTime, formatDuration } from '../lib/format'
import { useLoad } from '../lib/useLoad'

export function ConversationPage() {
  const { id = '' } = useParams()
  return <Conversation key={id} id={id} />
}

function groupByTurn(entries: ContentEntry[]): ContentEntry[][] {
  const turns: ContentEntry[][] = []
  for (const entry of entries) {
    const last = turns.at(-1)
    if (last && last[0].turnId === entry.turnId) last.push(entry)
    else turns.push([entry])
  }
  return turns
}

function Conversation({ id }: { id: string }) {
  const { copy, request } = useObservatory()
  const { data: turns, error, retry } = useLoad(id, async (signal) =>
    groupByTurn(await request<ContentEntry[]>(`/api/conversations/${encodeURIComponent(id)}/content`, signal)))
  return (
    <>
      <header className="obs-header" data-detail="">
        <BackToTurns />
        <h1 className="obs-title">{copy.chat}</h1>
        {turns?.[0] ? <Member name={turns[0][0].user} /> : null}
      </header>
      <div className="obs-body">
        {turns
          ? turns.length === 0
            ? <Message>{copy.conversationEmpty}</Message>
            : <div className="obs-chat">{turns.map((turn, index) => <ChatTurn key={index} entries={turn} />)}</div>
          : error ? <LoadError retry={retry} /> : <Skeleton width="60%" height={14} />}
      </div>
    </>
  )
}

function ChatTurn({ entries }: { entries: ContentEntry[] }) {
  const { copy, locale } = useObservatory()
  const href = useHref()
  return (
    <section className="obs-chat__turn">
      <div className="obs-chat__line">
        <span>{formatDateTime(entries[0].at, locale)}</span>
        <Link to={href(`/turns/${entries[0].traceId}`, { turn: entries[0].turnId })}>{copy.showTurn}</Link>
      </div>
      {entries.map((entry, index) => <ChatEntry key={index} entry={entry} />)}
    </section>
  )
}

function ChatEntry({ entry }: { entry: ContentEntry }) {
  const { copy } = useObservatory()
  const [expanded, setExpanded] = useState(false)
  const a = entry.attributes
  if (entry.name === 'dotcraft.user_prompt') {
    const prompt = promptText(a.prompt, copy)
    return <div className="obs-bubble" data-placeholder={prompt.placeholder || undefined}>{prompt.text}</div>
  }
  if (entry.name === 'dotcraft.agent_response') {
    return a.response === REDACTED ? <p className="obs-quiet">{copy.redacted}</p> : <Markdown content={a.response ?? ''} />
  }
  const summary = argumentSummary(a.tool_arguments)
  return (
    <ToolDisclosure
      expanded={expanded}
      onToggle={() => setExpanded((value) => !value)}
      iconNode={<ToolIcon tool={a.tool_name} source={a.tool_source} className="dc-tool-row-icon" />}
      title={<>{a.tool_name}{summary ? <span className="obs-chat__argument">{summary}</span> : null}</>}
      accessory={a.success === 'false' ? <StatusIndicator tone="error" label={copy.statuses.failed} /> : undefined}
    >
      <div className="obs-chat__panel">
        <h3>{copy.arguments}</h3>
        <ContentText value={a.tool_arguments} />
        <h3>{copy.result}<span>{formatDuration(Number(a.duration_ms))}</span></h3>
        <ContentText value={a.tool_output} tone={a.success === 'false' ? 'error' : undefined} />
      </div>
    </ToolDisclosure>
  )
}
