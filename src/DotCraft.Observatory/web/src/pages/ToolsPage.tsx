import { useMemo, useState } from 'react'
import usageStyles from '@renderer/components/settings/usage/usage.module.css'
import { Select } from '@renderer/components/ui/Select'
import { Skeleton } from '@renderer/components/ui/Skeleton'
import { CountBar, FailureCell, LatencyCells, Message, RangePage } from '../components/parts'
import { ToolIcon } from '../components/ToolIcon'
import type { ToolStatsRow } from '../lib/api'
import { useObservatory } from '../lib/context'
import { useRangeLoad } from '../lib/useLoad'

type Sort = 'calls' | 'failures' | 'slowest'

const SORTS: Record<Sort, (row: ToolStatsRow) => number> = {
  calls: (row) => row.calls,
  failures: (row) => row.failures / row.calls,
  slowest: (row) => row.p95Ms,
}

export function ToolsPage() {
  const { copy } = useObservatory()
  const [sort, setSort] = useState<Sort>('calls')
  const state = useRangeLoad(async ({ get }) => ({ rows: await get<ToolStatsRow[]>('tools') }))
  return (
    <RangePage
      title={copy.nav.tools}
      state={state}
      toolbar={(
        <div className="obs-toolbar" data-align="end">
          <Select
            appearance="frameless"
            value={sort}
            ariaLabel={copy.sort}
            options={(['calls', 'failures', 'slowest'] as const).map((value) => ({ value, label: copy.sorts[value] }))}
            onValueChange={setSort}
          />
        </div>
      )}
    >
      {(data) => (data?.rows.length === 0 ? <Message>{copy.toolsEmpty}</Message> : <ToolTable rows={data?.rows} sort={sort} />)}
    </RangePage>
  )
}

function ToolTable({ rows, sort }: { rows?: ToolStatsRow[]; sort: Sort }) {
  const { copy, locale } = useObservatory()
  const tools = useMemo(() => [...(rows ?? [])].sort((a, b) => SORTS[sort](b) - SORTS[sort](a)), [rows, sort])
  const maxCalls = Math.max(...tools.map((row) => row.calls))
  const maxMs = Math.max(...tools.map((row) => row.p95Ms))
  return (
    <div className={usageStyles.frame}>
      <div className="obs-table obs-tools" role="table" aria-label={copy.tools}>
        <div className="obs-table__head" role="row">
          <span role="columnheader">{copy.tools}</span>
          <span role="columnheader" data-column="source" data-align="start">{copy.source}</span>
          <span role="columnheader">{copy.calls}</span>
          <span role="columnheader">{copy.failureRate}</span>
          <span role="columnheader" data-column="latency" data-span="3">{copy.typicalToSlow}</span>
          <span role="columnheader">{copy.approvalCount}</span>
          <span role="columnheader">{copy.denied}</span>
          <span role="columnheader">{copy.people}</span>
        </div>
        {!rows
          ? Array.from({ length: 8 }, (_, index) => <div key={index} className="obs-table__row"><Skeleton width={140} height={12} /></div>)
          : tools.map((row) => (
              <div key={`${row.source}/${row.tool}`} className="obs-table__row" role="row">
                <span role="cell" className="obs-tool-name">
                  <ToolIcon tool={row.tool} source={row.source} className="obs-tool-icon" />
                  <span className="obs-truncate">{row.tool}</span>
                </span>
                <span role="cell" data-column="source" data-align="start" className="obs-quiet obs-truncate">{row.source}</span>
                <CountBar value={row.calls} max={maxCalls} />
                <FailureCell failures={row.failures} total={row.calls} />
                <LatencyCells p50Ms={row.p50Ms} p95Ms={row.p95Ms} max={maxMs} />
                <span role="cell" className={row.asked ? undefined : 'obs-quiet'}>{row.asked ? row.asked.toLocaleString(locale) : '—'}</span>
                <span role="cell" className={row.denied ? undefined : 'obs-quiet'}>{row.denied ? row.denied.toLocaleString(locale) : '—'}</span>
                <span role="cell">{row.users}</span>
              </div>
            ))}
      </div>
    </div>
  )
}
