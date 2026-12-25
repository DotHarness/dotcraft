import { createContext, useState, type JSX, type ReactNode, type Ref } from 'react'
import { ActionTooltip } from '../../ui/ActionTooltip'
import { DisclosureChevron } from '../../ui/DisclosureChevron'
import { setSectionExpanded, useSummaryView } from './view'

export const GLYPH = { size: 16, strokeWidth: 1.75 } as const

/** Renders contributed Summary rows as full entries, as the Sources detail tab does, instead of compact rows. */
export type SummaryRowEntryRenderer = (row: {
  leading: ReactNode
  label: string
  meta?: ReactNode
  detail?: string
  title?: string
  onClick?: () => void
}) => JSX.Element

export const SummaryRowEntryContext = createContext<SummaryRowEntryRenderer | null>(null)

export function Row({
  leading,
  label,
  inline,
  meta,
  title,
  tooltip,
  ariaExpanded,
  muted,
  interaction = 'background',
  trailing,
  onClick
}: {
  leading: ReactNode
  label: string
  inline?: string
  meta?: ReactNode
  title?: string
  tooltip?: string
  ariaExpanded?: boolean
  muted?: boolean
  interaction?: 'background' | 'foreground'
  trailing?: ReactNode
  onClick?: () => void
}): JSX.Element {
  const content = (
    <>
      <span className="conversation-summary-row__leading" aria-hidden="true">{leading}</span>
      <span className="conversation-summary-row__label" title={trailing ? title : undefined}>{label}</span>
      {inline ? <span className="conversation-summary-row__inline">{inline}</span> : null}
      {meta ? <span className="conversation-summary-row__meta">{meta}</span> : null}
    </>
  )
  const annotate = (row: JSX.Element): JSX.Element => tooltip ? (
    <ActionTooltip
      label={label}
      detail={tooltip === label ? undefined : tooltip}
      wrapperClassName="conversation-summary-row__tooltip-anchor"
    >
      {row}
    </ActionTooltip>
  ) : row
  const trailingSlot = trailing ? <span className="conversation-summary-row__trailing">{trailing}</span> : null
  if (!onClick) {
    return trailing || tooltip ? (
      <li className={trailing ? 'conversation-summary-row-item' : undefined}>
        {annotate(<div className="conversation-summary-row">{content}</div>)}
        {trailingSlot}
      </li>
    ) : (
      <li className="conversation-summary-row" title={title}>{content}</li>
    )
  }
  return (
    <li className={trailing ? 'conversation-summary-row-item' : undefined}>
      {annotate(
        <button
          type="button"
          className="conversation-summary-row conversation-summary-row--action"
          title={title}
          aria-expanded={ariaExpanded}
          data-muted={muted || undefined}
          data-interaction={interaction === 'foreground' ? 'foreground' : undefined}
          onClick={onClick}
        >
          {content}
        </button>
      )}
      {trailingSlot}
    </li>
  )
}

export function Section({
  sectionKey,
  sectionRef,
  title,
  count,
  collapsedSummary,
  actions,
  footer,
  defaultExpanded = true,
  hideWhenEmpty,
  listRef,
  children
}: {
  sectionKey?: string
  sectionRef?: Ref<HTMLElement>
  title?: string
  count?: number
  collapsedSummary?: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  defaultExpanded?: boolean
  /** Hides the section while its rows render nothing, for rows contributed by plugins. */
  hideWhenEmpty?: boolean
  listRef?: Ref<HTMLUListElement>
  children?: ReactNode
}): JSX.Element {
  const { sectionExpanded } = useSummaryView()
  const [localExpanded, setLocalExpanded] = useState(defaultExpanded)
  const persisted = sectionKey ? sectionExpanded[sectionKey] : undefined
  const expanded = !title ? true : persisted ?? localExpanded
  const toggle = (): void => {
    const next = !expanded
    if (sectionKey) setSectionExpanded(sectionKey, next)
    else setLocalExpanded(next)
  }

  const list = <ul ref={listRef} className="conversation-summary-rows">{children}</ul>

  if (!title) {
    return (
      <section ref={sectionRef} className="conversation-summary-section" data-hide-empty={hideWhenEmpty || undefined}>
        {list}
      </section>
    )
  }

  const actionsSlot = actions ? <div className="conversation-summary-section__actions">{actions}</div> : null

  if (children == null) {
    return (
      <section ref={sectionRef} className="conversation-summary-section" aria-label={title}>
        <div className="conversation-summary-section__header">
          <h3 className="conversation-summary-section__title">{title}</h3>
          {actionsSlot}
        </div>
      </section>
    )
  }

  return (
    <section
      ref={sectionRef}
      className="conversation-summary-section"
      aria-label={title}
      data-hide-empty={hideWhenEmpty || undefined}
      data-collapsed={!expanded || undefined}
    >
      <div className="conversation-summary-section__header">
        <button
          type="button"
          className="conversation-summary-section__toggle"
          aria-expanded={expanded}
          onClick={toggle}
        >
          <h3 className="conversation-summary-section__title">{title}</h3>
          {!expanded && count !== undefined && count > 0 ? (
            <span className="conversation-summary-section__count" aria-hidden="true">
              <span>·</span>
              <span>{count}</span>
            </span>
          ) : null}
          <DisclosureChevron expanded={expanded} />
          {!expanded && collapsedSummary ? (
            <span className="conversation-summary-section__collapsed-summary">{collapsedSummary}</span>
          ) : null}
        </button>
        {actionsSlot}
      </div>
      <div
        className="conversation-summary-section__body"
        data-expanded={expanded || undefined}
        aria-hidden={!expanded || undefined}
        inert={!expanded ? true : undefined}
      >
        <div className="conversation-summary-section__body-inner">
          {list}
          {footer}
        </div>
      </div>
    </section>
  )
}
