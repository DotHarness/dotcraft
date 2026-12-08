import { useMemo } from 'react'
import { useMatch } from 'react-router'
import { RANGES, filterQuery, type Facets } from '../lib/api'
import { useFilters } from '../lib/filters'
import { useApi } from '../lib/useApi'
export function FilterBar() {
  const [filters, setFilters] = useFilters()
  const turnMatch = useMatch('/turns/:traceId')
  const conversationMatch = useMatch('/conversations/:id')
  const onDetail = turnMatch !== null || conversationMatch !== null
  const facetsPath = useMemo(() => `/api/facets?${filterQuery({ range: '90d' })}`, [])
  const facets = useApi<Facets>(facetsPath).data

  if (onDetail) return <div className="filter-bar" />

  return (
    <div className="filter-bar">
      <div className="segmented" role="radiogroup" aria-label="时间范围">
        {RANGES.map((range) => (
          <button
            key={range.key}
            type="button"
            role="radio"
            aria-checked={filters.range === range.key}
            className={filters.range === range.key ? 'active' : undefined}
            onClick={() => setFilters({ range: range.key })}
          >
            {range.label}
          </button>
        ))}
      </div>
      <Select
        label="成员"
        value={filters.user}
        options={facets?.users ?? []}
        allLabel="全部成员"
        onChange={(user) => setFilters({ user })}
      />
      <Select
        label="模型"
        value={filters.model}
        options={facets?.models ?? []}
        allLabel="全部模型"
        onChange={(model) => setFilters({ model })}
      />
    </div>
  )
}

function Select(props: { label: string; value?: string; options: string[]; allLabel: string; onChange: (value?: string) => void }) {
  const { label, value, options, allLabel, onChange } = props
  return (
    <label className="select">
      <span className="visually-hidden">{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">{allLabel}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  )
}
