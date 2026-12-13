import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { LayerBoundary } from '../../contexts/LayerContext'
import { useDismissOnViewportChange } from './anchoredPopup'
import { ChevronDownIcon } from './AppIcons'
import { ActionTooltip } from './ActionTooltip'
import { Button, type ButtonVariant } from './Button'

export interface SplitButtonItem {
  key: string
  label: string
  description?: string
  icon?: ReactNode
  disabled?: boolean
  /** Marks the current choice when the menu picks a default rather than running a command. */
  selected?: boolean
  onClick: () => void
}

interface SplitButtonProps {
  /** Label of the principal segment, which runs the default action directly. Omit for icon-only. */
  label?: string
  /** Accessible name for the principal segment; required when there is no visible label. */
  ariaLabel?: string
  icon?: ReactNode
  onClick: () => void
  items: SplitButtonItem[]
  /** Accessible name for the menu segment. */
  menuLabel: string
  /** Hover hint for the principal segment; the menu segment falls back to `menuLabel`. */
  tooltip?: string
  /** Shown in place of the tooltip while the control is unavailable. */
  disabledReason?: string
  tooltipPlacement?: 'top' | 'bottom' | 'left' | 'right'
  /** Intent shared by both segments. `primary` is the neutral inversion. */
  variant?: ButtonVariant
  disabled?: boolean
  onMenuOpen?: () => void
}

/**
 * Both segments carry the same fill and sit flush, with no divider painted: the seam
 * appears only because hover lightens one segment.
 */
export function SplitButton({
  label,
  ariaLabel,
  icon,
  onClick,
  items,
  menuLabel,
  tooltip,
  disabledReason,
  tooltipPlacement = 'bottom',
  variant = 'primary',
  disabled = false,
  onMenuOpen
}: SplitButtonProps): JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const [position, setPosition] = useState<CSSProperties | null>(null)

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null)
      return
    }
    const anchor = wrapRef.current?.getBoundingClientRect()
    const menu = menuRef.current
    if (!anchor || !menu) return
    const height = menu.offsetHeight
    const opensUp = anchor.bottom + MENU_GAP + height > window.innerHeight - VIEWPORT_INSET
      && anchor.top - MENU_GAP - height >= VIEWPORT_INSET
    setPosition({
      top: opensUp ? anchor.top - MENU_GAP - height : anchor.bottom + MENU_GAP,
      right: Math.max(VIEWPORT_INSET, window.innerWidth - anchor.right)
    })
  }, [items.length, open])

  const close = useCallback(() => setOpen(false), [])
  useDismissOnViewportChange(menuRef, open ? close : null)

  // A menu that marks a current choice opens on it rather than at the top.
  useEffect(() => {
    if (!open) return
    const selected = items.findIndex((item) => item.selected)
    setHighlight(selected >= 0 ? selected : 0)
  }, [items, open])

  function runItem(item: SplitButtonItem): void {
    if (item.disabled) return
    setOpen(false)
    item.onClick()
    window.setTimeout(() => menuButtonRef.current?.focus(), 0)
  }

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: MouseEvent): void => {
      if (event.button !== 0) return
      const target = event.target as Node
      if (!wrapRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        window.setTimeout(() => menuButtonRef.current?.focus(), 0)
        return
      }
      if (items.length === 0) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setHighlight((current) => Math.min(items.length - 1, current + 1))
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setHighlight((current) => Math.max(0, current - 1))
        return
      }
      if (event.key === 'Enter') {
        const item = items[highlight]
        if (!item || item.disabled) return
        event.preventDefault()
        runItem(item)
      }
    }

    window.addEventListener('mousedown', handlePointerDown, true)
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [highlight, items, open])

  // A non-left press must neither steal focus nor open a native menu on either segment.
  const guardPress = (event: { button: number; preventDefault: () => void }): void => {
    if (event.button !== 0) event.preventDefault()
  }

  const primary = (
    <Button
      variant={variant}
      size="toolbar"
      iconLeft={label != null ? icon : undefined}
      aria-label={ariaLabel}
      disabled={disabled}
      onMouseDown={guardPress}
      onContextMenu={(event) => event.preventDefault()}
      onClick={onClick}
      style={label != null ? primarySegmentStyle : iconPrimarySegmentStyle}
    >
      {label ?? icon}
    </Button>
  )

  const menu = (
    <Button
      ref={menuButtonRef}
      variant={variant}
      size="toolbar"
      aria-label={menuLabel}
      aria-haspopup="menu"
      aria-expanded={open}
      disabled={disabled || items.length === 0}
      onMouseDown={guardPress}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => {
        if (!open) onMenuOpen?.()
        setOpen(!open)
      }}
      style={menuSegmentStyle}
    >
      <span style={chevronStyle}>
        <ChevronDownIcon size={12} />
      </span>
    </Button>
  )

  return (
    <div ref={wrapRef} style={wrapStyle}>
      <div style={groupStyle}>
        {tooltip != null
          ? (
            <ActionTooltip label={tooltip} disabledReason={disabledReason} placement={tooltipPlacement}>
              {primary}
            </ActionTooltip>
          )
          : primary}
        {tooltip != null
          ? (
            <ActionTooltip label={menuLabel} disabledReason={disabledReason} placement={tooltipPlacement}>
              {menu}
            </ActionTooltip>
          )
          : menu}
      </div>

      {open && items.length > 0 && createPortal(
        <LayerBoundary>
          <div ref={menuRef} role="menu" aria-label={menuLabel} style={{ ...menuStyle, ...(position ?? { visibility: 'hidden' }) }}>
            {items.map((item, index) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                aria-label={item.label}
                aria-description={item.description}
                disabled={item.disabled}
                onMouseEnter={() => setHighlight(index)}
                onContextMenu={(event) => event.preventDefault()}
                onClick={() => runItem(item)}
                style={menuItemStyle(highlight === index, item.disabled === true)}
              >
                <span style={menuItemBodyStyle}>
                  {item.icon != null && <span style={menuIconStyle}>{item.icon}</span>}
                  {item.description
                    ? (
                      <span style={menuTextStyle}>
                        <span style={menuLabelStyle}>{item.label}</span>
                        <span style={menuDescriptionStyle}>{item.description}</span>
                      </span>
                    )
                    : <span style={menuLabelStyle}>{item.label}</span>}
                </span>
                {item.selected === true && <span aria-hidden style={selectedDotStyle} />}
              </button>
            ))}
          </div>
        </LayerBoundary>,
        document.body
      )}
    </div>
  )
}

const wrapStyle: CSSProperties = { display: 'inline-flex', flexShrink: 0 }

// `overflow: hidden` is what rounds the group: each segment keeps square inner corners
// and the wrapper clips the outer ones, so the two fills meet without a seam.
const groupStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'stretch',
  overflow: 'hidden',
  borderRadius: 'var(--toolbar-control-radius)'
}

const primarySegmentStyle: CSSProperties = {
  borderTopRightRadius: 0,
  borderBottomRightRadius: 0,
  borderRightWidth: 0,
  paddingRight: '4px'
}

// An icon-only segment tightens the leading edge so the glyph is not left adrift.
const iconPrimarySegmentStyle: CSSProperties = {
  ...primarySegmentStyle,
  paddingLeft: '8px'
}

const menuSegmentStyle: CSSProperties = {
  gap: 0,
  borderTopLeftRadius: 0,
  borderBottomLeftRadius: 0,
  borderLeftWidth: 0,
  padding: '0 6px 0 2px'
}

// The chevron reads as a secondary affordance next to the label, not a second action.
const chevronStyle: CSSProperties = { display: 'inline-flex', opacity: 0.5 }

const MENU_GAP = 6
const VIEWPORT_INSET = 8

const menuStyle: CSSProperties = {
  position: 'fixed',
  minWidth: '200px',
  maxWidth: '280px',
  border: 'none',
  borderRadius: '10px',
  background: 'var(--glass-surface-strong)',
  boxShadow: 'var(--glass-shadow-soft)',
  backdropFilter: 'var(--glass-blur)',
  WebkitBackdropFilter: 'var(--glass-blur)',
  padding: '6px',
  zIndex: 10001
}

function menuItemStyle(highlighted: boolean, disabled: boolean): CSSProperties {
  return {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    border: 'none',
    borderRadius: '8px',
    padding: '8px 10px',
    background: highlighted && !disabled ? 'var(--bg-hover)' : 'transparent',
    color: disabled ? 'var(--text-tertiary)' : 'var(--text-primary)',
    cursor: disabled ? 'default' : 'var(--cursor-interaction)',
    textAlign: 'left',
    fontSize: '12.5px'
  }
}

const menuItemBodyStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  minWidth: 0
}

const menuIconStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '16px',
  height: '16px',
  flexShrink: 0,
  color: 'currentColor',
  opacity: 0.75
}

const menuLabelStyle: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap'
}

const menuTextStyle: CSSProperties = {
  display: 'grid',
  gap: '2px',
  minWidth: 0
}

const menuDescriptionStyle: CSSProperties = {
  color: 'var(--text-dimmed)',
  fontSize: '11.5px',
  lineHeight: 1.4,
  whiteSpace: 'normal',
  overflowWrap: 'anywhere'
}

const selectedDotStyle: CSSProperties = {
  width: '7px',
  height: '7px',
  borderRadius: '999px',
  background: 'var(--accent)',
  flexShrink: 0
}
