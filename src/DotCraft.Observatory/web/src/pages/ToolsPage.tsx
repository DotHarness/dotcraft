import { useMemo } from 'react'
import { InlineBar, Section, StateMessage } from '../components/common'
import { filterQuery, type SkillStatsRow, type ToolStatsRow } from '../lib/api'
import { useFilters } from '../lib/filters'
import { formatCount, formatDuration, formatPercent } from '../lib/format'
import { useApi } from '../lib/useApi'
const ATTENTION_RATE = 0.1

export function ToolsPage() {
  const [filters] = useFilters()
  const query = useMemo(() => filterQuery(filters), [filters])
  const tools = useApi<ToolStatsRow[]>(`/api/tools?${query}`)
  const skills = useApi<SkillStatsRow[]>(`/api/skills?${query}`)

  return (
    <>
      <h1 className="page-title">工具与技能</h1>
      <Section title="工具" aside={<span className="dimmed">按调用次数排序；失败率超过 {formatPercent(ATTENTION_RATE)} 时标红</span>}>
        <StateMessage state={tools} isEmpty={(rows) => rows.length === 0} empty="这段时间内没有工具调用。">
          {(rows) => <ToolTable rows={rows} />}
        </StateMessage>
      </Section>
      <Section title="技能">
        <StateMessage state={skills} isEmpty={(rows) => rows.length === 0} empty="这段时间内没有加载过技能。">
          {(rows) => <SkillTable rows={rows} />}
        </StateMessage>
      </Section>
    </>
  )
}

function ToolTable({ rows }: { rows: ToolStatsRow[] }) {
  const maxCalls = Math.max(...rows.map((r) => r.calls))
  return (
    <table className="table">
      <thead>
        <tr>
          <th>工具</th>
          <th>来源</th>
          <th className="num">调用</th>
          <th className="num">失败率</th>
          <th className="num">p50</th>
          <th className="num">p95</th>
          <th className="num">使用人数</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const rate = row.calls > 0 ? row.failures / row.calls : 0
          return (
            <tr key={`${row.source}/${row.tool}`}>
              <td className="mono">{row.tool}</td>
              <td className="dimmed">{row.source}</td>
              <td className="num bar-cell">
                <InlineBar value={row.calls} max={maxCalls} />
                <span>{formatCount(row.calls)}</span>
              </td>
              <td className={`num${rate >= ATTENTION_RATE ? ' error-text' : ''}`}>
                {formatPercent(rate)} <span className="dimmed">({formatCount(row.failures)})</span>
              </td>
              <td className="num">{formatDuration(row.p50Ms)}</td>
              <td className="num">{formatDuration(row.p95Ms)}</td>
              <td className="num">{row.users}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function SkillTable({ rows }: { rows: SkillStatsRow[] }) {
  const max = Math.max(...rows.map((r) => r.invocations))
  return (
    <table className="table">
      <thead>
        <tr>
          <th>技能</th>
          <th>来源</th>
          <th className="num">加载次数</th>
          <th className="num">显式引用</th>
          <th className="num">使用人数</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.source}/${row.skill}`}>
            <td className="mono">{row.skill}</td>
            <td className="dimmed">{row.source}</td>
            <td className="num bar-cell">
              <InlineBar value={row.invocations} max={max} />
              <span>{formatCount(row.invocations)}</span>
            </td>
            <td className="num">{formatPercent(row.invocations > 0 ? row.explicitInvocations / row.invocations : 0)}</td>
            <td className="num">{row.users}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
