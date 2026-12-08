import { Bot, User, Wrench } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { StateMessage } from '../components/common'
import { ContentBlock } from '../components/EventCard'
import type { ContentEntry } from '../lib/api'
import { formatDuration, formatTime } from '../lib/format'
import { useApi } from '../lib/useApi'
export function ConversationPage() {
  const { id = '' } = useParams()
  const state = useApi<ContentEntry[]>(`/api/conversations/${encodeURIComponent(id)}/content`)

  return (
    <>
      <div className="breadcrumb">
        <Link to="/turns">Turns</Link>
        <span>/</span>
        <span>对话</span>
        <span className="mono dimmed">{id}</span>
      </div>
      <StateMessage
        state={state}
        isEmpty={(entries) => entries.length === 0}
        empty="这个对话没有内容记录：可能超出了内容保留期，或发送方没有开启内容采集。"
      >
        {(entries) => <Timeline entries={entries} />}
      </StateMessage>
    </>
  )
}

function Timeline({ entries }: { entries: ContentEntry[] }) {
  const turns: { turnId: string; traceId: string; items: ContentEntry[] }[] = []
  for (const entry of entries) {
    const last = turns.at(-1)
    if (last && last.turnId === entry.turnId) last.items.push(entry)
    else turns.push({ turnId: entry.turnId, traceId: entry.traceId, items: [entry] })
  }

  return (
    <div className="conversation">
      {turns.map((turn) => (
        <section key={turn.turnId} className="conversation-turn">
          <div className="conversation-turn-head">
            <span className="dimmed">{formatTime(turn.items[0].at)}</span>
            <Link to={`/turns/${turn.traceId}`} className="dimmed">
              查看 trace
            </Link>
          </div>
          {turn.items.map((item, i) => (
            <Entry key={`${item.at}-${i}`} entry={item} />
          ))}
        </section>
      ))}
    </div>
  )
}

function Entry({ entry }: { entry: ContentEntry }) {
  const a = entry.attributes
  switch (entry.name) {
    case 'dotcraft.user_prompt':
      return (
        <div className="message user">
          <div className="message-head">
            <User size={14} aria-hidden /> {entry.user}
          </div>
          <ContentBlock label="" value={a.prompt ?? ''} />
        </div>
      )
    case 'dotcraft.tool_result':
      return (
        <details className={`tool-call${a.success === 'false' ? ' failed' : ''}`}>
          <summary>
            <Wrench size={14} aria-hidden />
            <span className="mono">{a.tool_name}</span>
            <span className="dimmed">{a.tool_source}</span>
            <span className="dimmed">{formatDuration(Number(a.duration_ms ?? 0))}</span>
            {a.success === 'false' && <span className="badge badge-error">失败</span>}
          </summary>
          {a.tool_arguments !== undefined && <ContentBlock label="参数" value={a.tool_arguments} />}
          {a.tool_output !== undefined && <ContentBlock label="输出" value={a.tool_output} />}
        </details>
      )
    case 'dotcraft.agent_response':
      return (
        <div className="message agent">
          <div className="message-head">
            <Bot size={14} aria-hidden /> DotCraft
          </div>
          <ContentBlock label="" value={a.response ?? ''} />
        </div>
      )
    default:
      return null
  }
}
