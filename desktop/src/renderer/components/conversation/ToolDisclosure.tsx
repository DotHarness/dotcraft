import { useState, type JSX, type ReactNode } from 'react'
import { DisclosureChevron } from '../ui/DisclosureChevron'
import { ToolRowGlyph, type ToolRowIcon } from './ToolRowGlyph'

interface ToolDisclosureProps {
  expanded: boolean
  onToggle: () => void
  expandable?: boolean
  title: ReactNode
  icon?: ToolRowIcon
  live?: boolean
  iconNode?: ReactNode
  accessory?: ReactNode
  onHoverChange?: (hovered: boolean) => void
  callId?: string
  children?: ReactNode
}

/**
 * The transcript's tool row. Its panel is a `<details>` whose `::details-content`
 * transitions `block-size` between `0` and the `auto` keyword, so nothing measures
 * height and a panel that streams keeps up on its own.
 */
export function ToolDisclosure({
  expanded,
  onToggle,
  expandable = true,
  title,
  icon,
  live,
  iconNode,
  accessory,
  onHoverChange,
  callId,
  children
}: ToolDisclosureProps): JSX.Element {
  // Children mount in the same commit that sets `open`, so the first expansion still
  // transitions while a never-opened panel stays out of the DOM.
  const [opened, setOpened] = useState(expanded)
  if (expanded && !opened) setOpened(true)
  const isOpened = opened || expanded

  const hoverProps = onHoverChange
    ? {
      onMouseEnter: () => onHoverChange(true),
      onMouseLeave: () => onHoverChange(false),
      onFocus: () => onHoverChange(true),
      onBlur: () => onHoverChange(false)
    }
    : {}

  const leadingIcon = iconNode ?? (icon ? <ToolRowGlyph icon={icon} live={live} /> : null)
  const leadingIconSlot = leadingIcon ? <span className="dc-tool-row-icon-slot">{leadingIcon}</span> : null

  if (!expandable) {
    return (
      <div className="dc-tool-row-static" data-testid="tool-row" data-expandable="false" data-call-id={callId} {...hoverProps}>
        <span className="dc-tool-row-title" data-testid="tool-row-title-group">
          {leadingIconSlot}
          <span className="dc-tool-row-text">{title}</span>
          {accessory ? <span className="dc-tool-row-accessory">{accessory}</span> : null}
        </span>
      </div>
    )
  }

  return (
    <details
      className="dc-tool-row"
      open={expanded}
      data-call-id={callId}
    >
      <summary
        data-testid="tool-row"
        data-expandable="true"
        // HTML-AAM maps a details' summary to `button` with an expanded state;
        // stating it keeps that contract explicit for tooling without the mapping.
        role="button"
        aria-expanded={expanded}
        // `open` is React's, so the native toggle is suppressed and the click drives
        // state instead. Enter and Space on a summary dispatch a click.
        onClick={(event) => {
          event.preventDefault()
          onToggle()
        }}
        {...hoverProps}
      >
        <span className="dc-tool-row-title" data-testid="tool-row-title-group">
          {leadingIconSlot}
          <span className="dc-tool-row-text">{title}</span>
          {accessory ? <span className="dc-tool-row-accessory">{accessory}</span> : null}
          <ToolCollapseChevron expanded={expanded} />
        </span>
      </summary>
      <div className="dc-tool-panel">{isOpened ? children : null}</div>
    </details>
  )
}

interface ToolCollapseChevronProps {
  expanded: boolean
  visible?: boolean
}

export function ToolCollapseChevron({
  expanded,
  visible
}: ToolCollapseChevronProps): JSX.Element {
  return (
    <span
      className="dc-tool-chevron"
      data-testid="tool-disclosure-icon"
      data-visible={visible ? 'true' : undefined}
      aria-hidden={visible === false}
    >
      <DisclosureChevron expanded={expanded} />
    </span>
  )
}
