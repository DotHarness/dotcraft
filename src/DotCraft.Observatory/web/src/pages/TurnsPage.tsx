import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { StatusBadge, StateMessage } from '../components/common'
import { filterQuery, getJson, type TurnPage, type TurnRow } from '../lib/api'
import { useFilters } from '../lib/filters'
import { formatDuration, formatTime, formatTokens, formatUsd, STATUS_LABELS } from '../lib/format'
import { useApi } from '../lib/useApi'

const STATUSES = ['completed', 'failed', 'cancelled']
const REDACTED = '[REDACTED]'

export function TurnsPage() {
  const [filters] = useFilters()
  const [status, setStatus] = useState<string>()
  const path = useMemo(() => `/api/turns?${filterQuery(filters, { status })}`, [filters, status])
  const first = useApi<TurnPage>(path)
  const [more, setMore] = useState<TurnRow[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)

  useEffect(() => {
    setMore([])
    setNext(first.status === 'ready' ? first.data.nextBefore : null)
  }, [first.status, first.data])

  async function loadMore() {
    if (!next) return
    setLoadingMore(true)
    try {
      const page = await getJson<TurnPage>(`/api/turns?${filterQuery(filters, { status, before: next })}`)
      setMore((rows) => [...rows, ...page.items])
      setNext(page.nextBefore)
    } finally {
      setLoadingMore(false)
    }
  }

  return (
    <>
      <div className="page-heading">
        <h1 className="page-title">Turns</h1>
        <div className="segmented small" role="radiogroup" aria-label="状态">
          {[undefined, ...STATUSES].map((value) => (
            <button
              key={value ?? 'all'}
              type="button"
              role="radio"
              aria-checked={status === value}
              className={status === value ? 'active' : undefined}
              onClick={() => setStatus(value)}
            >
              {value ? STATUS_LABELS[value] : '全部'}
            </button>
          ))}
        </div>
      </div>
      <StateMessage state={first} isEmpty={(page) => page.items.length === 0} empty="这段时间内没有符合条件的 Turn。">
        {(page) => (
          <>
            <table className="table turns-table">
              <thead>
                <tr>
                  <th>结束时间</th>
                  <th>成员</th>
                  <th>请求</th>
                  <th>模型</th>
                  <th>状态</th>
                  <th className="num">耗时</th>
                  <th className="num">工具</th>
                  <th className="num">token（入/出）</th>
                  <th className="num">成本</th>
                </tr>
              </thead>
              <tbody>
                {[...page.items, ...more].map((turn) => (
                  <TurnLine key={turn.traceId + turn.turnId} turn={turn} />
                ))}
              </tbody>
            </table>
            {next && (
              <button type="button" className="button secondary load-more" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? '加载中…' : '加载更早的 Turn'}
              </button>
            )}
          </>
        )}
      </StateMessage>
    </>
  )
}

function TurnLine({ turn }: { turn: TurnRow }) {
  const placeholder =
    turn.prompt === null ? '未记录' : turn.prompt === REDACTED ? '未采集内容' : turn.prompt.trim() ? null : '无文本输入'
  const prompt = placeholder ? <span className="dimmed">{placeholder}</span> : turn.prompt
  return (
    <tr>
      <td className="nowrap">{formatTime(turn.endedAt)}</td>
      <td className="nowrap">{turn.user}</td>
      <td className="prompt-cell">
        <Link to={`/turns/${turn.traceId}`} className="row-link">
          {prompt}
        </Link>
        {turn.agentType === 'subagent' && <span className="tag">Subagent</span>}
      </td>
      <td className="nowrap dimmed">{turn.model}</td>
      <td>
        <StatusBadge status={turn.status} />
      </td>
      <td className="num">{formatDuration(turn.durationMs)}</td>
      <td className="num">{turn.toolCallCount}</td>
      <td className="num nowrap">
        {formatTokens(turn.inputTokens)} / {formatTokens(turn.outputTokens)}
      </td>
      <td className="num">{formatUsd(turn.costUsd)}</td>
    </tr>
  )
}
