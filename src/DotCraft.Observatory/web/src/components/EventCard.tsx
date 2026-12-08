import type { EventRow } from '../lib/api'
import { formatTime } from '../lib/format'
const COMMON = new Set([
  'event.name',
  'gen_ai.conversation.id',
  'dotcraft.turn.id',
  'dotcraft.agent.type',
  'dotcraft.parent_thread.id',
  'dotcraft.channel',
  'gen_ai.provider.name',
  'gen_ai.request.model',
  'dotcraft.reasoning.effort',
])
const CONTENT_FIELDS: Record<string, string> = {
  prompt: '提示词',
  tool_arguments: '参数',
  tool_output: '输出',
  response: '回复',
}

const EVENT_LABELS: Record<string, string> = {
  'dotcraft.user_prompt': '用户输入',
  'dotcraft.system_prompt': '系统提示词',
  'dotcraft.api_request': '模型调用',
  'dotcraft.tool_decision': '审批',
  'dotcraft.tool_result': '工具结果',
  'dotcraft.skill_invocation': '加载技能',
  'dotcraft.hook_execution': 'Hook',
  'dotcraft.agent_response': '最终回复',
  'dotcraft.turn_completed': 'Turn 结束',
}

export function EventCard({ event }: { event: Pick<EventRow, 'at' | 'name' | 'attributes'> }) {
  const entries = Object.entries(event.attributes).filter(([key]) => !COMMON.has(key))
  const content = entries.filter(([key]) => key in CONTENT_FIELDS)
  const fields = entries.filter(([key]) => !(key in CONTENT_FIELDS)).sort(([x], [y]) => x.localeCompare(y))

  return (
    <div className="event-card">
      <div className="event-head">
        <span className="event-name">{EVENT_LABELS[event.name] ?? event.name}</span>
        <span className="dimmed mono">{event.name}</span>
        <span className="dimmed event-time">{formatTime(event.at)}</span>
      </div>
      {content.map(([key, value]) => (
        <ContentBlock key={key} label={CONTENT_FIELDS[key]} value={value} />
      ))}
      {fields.length > 0 && (
        <dl className="attributes compact">
          {fields.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

export function ContentBlock({ label, value }: { label: string; value: string }) {
  if (value === '[REDACTED]')
    return (
      <div className="content-block redacted">
        <span className="content-label">{label}</span>
        <span className="dimmed">发送方未开启内容采集</span>
      </div>
    )
  return (
    <div className="content-block">
      <span className="content-label">{label}</span>
      <pre>{prettyJson(value)}</pre>
    </div>
  )
}

function prettyJson(value: string): string {
  const trimmed = value.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return value
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2)
  } catch {
    return value
  }
}
