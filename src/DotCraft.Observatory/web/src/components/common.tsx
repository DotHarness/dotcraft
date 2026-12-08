import type { ReactNode } from 'react'
import { STATUS_LABELS } from '../lib/format'
import type { ApiState } from '../lib/useApi'

export function StatTile(props: { label: string; value: string; note?: string }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">{props.label}</div>
      <div className="stat-value">{props.value}</div>
      {props.note && <div className="stat-note">{props.note}</div>}
    </div>
  )
}

export function Section(props: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <header className="section-header">
        <h2>{props.title}</h2>
        {props.aside}
      </header>
      {props.children}
    </section>
  )
}

export function StatusBadge({ status }: { status: string }) {
  const tone = status === 'completed' || status === 'Ok' || status === 'Unset' ? 'ok' : status === 'cancelled' ? 'muted' : 'error'
  return <span className={`badge badge-${tone}`}>{STATUS_LABELS[status] ?? status}</span>
}
export function StateMessage<T>(props: { state: ApiState<T>; isEmpty?: (data: T) => boolean; empty: string; children: (data: T) => ReactNode }) {
  const { state, isEmpty, empty, children } = props
  if (state.data === undefined) {
    if (state.status === 'error') return <div className="state-message error">加载失败：{state.error.message}</div>
    return <div className="state-message">加载中…</div>
  }
  if (isEmpty?.(state.data)) return <div className="state-message">{empty}</div>
  return (
    <div className={state.status === 'loading' ? 'refreshing' : undefined}>
      {state.status === 'error' && <div className="state-message error">刷新失败：{state.error.message}</div>}
      {children(state.data)}
    </div>
  )
}
export function InlineBar(props: { value: number; max: number; tone?: 'accent' | 'error' }) {
  const width = props.max > 0 ? Math.max(2, (props.value / props.max) * 100) : 0
  return (
    <span className="inline-bar" aria-hidden>
      <span className={`inline-bar-fill ${props.tone ?? 'accent'}`} style={{ width: `${width}%` }} />
    </span>
  )
}
