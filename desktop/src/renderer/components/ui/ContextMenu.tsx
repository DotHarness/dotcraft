import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight } from 'lucide-react'
import { useMenuAim } from '../../hooks/useMenuAim'
import { ActionTooltip } from './ActionTooltip'
import { ShortcutBadge } from './ShortcutBadge'
import type { ShortcutSpec } from './shortcutKeys'
import { LayerBoundary, LayerContext } from '../../contexts/LayerContext'

export interface ContextMenuItem {
  type?: 'item'
  label: string
  onClick: () => void
  icon?: ReactNode
  /** Content aligned to the trailing edge, such as a selected-state check. */
  trailing?: ReactNode
  /** Keyboard shortcut shown at the trailing edge (chip for ShortcutSpec, dimmed text for string). */
  shortcut?: string | ShortcutSpec
  detail?: ReactNode
  selection?: 'radio' | 'checkbox'
  checked?: boolean
  leadingCheck?: boolean
  /** Tooltip describing what the item does (shown on hover). */
  title?: string
  danger?: boolean
  disabled?: boolean
  submenu?: ContextMenuEntry[]
}

export interface ContextMenuSeparator {
  type: 'separator'
}

export interface ContextMenuLabel {
  type: 'label'
  label: string
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator | ContextMenuLabel

const MENU_ITEM_HEIGHT = 30
const MENU_PADDING = 8
const MENU_SEPARATOR_HEIGHT = 9
const MENU_LABEL_HEIGHT = 26
// Submenus meet the parent edge-to-edge (~1px seam) with a hairline on the meeting edge only.
const SUBMENU_OVERLAP = 1
const MENU_FOCUS_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End'])

function menuItemRole(item: ContextMenuItem): 'menuitem' | 'menuitemradio' | 'menuitemcheckbox' {
  if (item.selection === 'radio') return 'menuitemradio'
  if (item.selection === 'checkbox') return 'menuitemcheckbox'
  return 'menuitem'
}

function menuItemTrailing(item: ContextMenuItem): ReactNode {
  if (item.trailing) return item.trailing
  return item.selection && item.checked && !item.leadingCheck ? <Check size={14} aria-hidden /> : null
}

function menuItemIcon(item: ContextMenuItem): ReactNode {
  if (!item.leadingCheck) return item.icon
  return item.checked ? <Check size={14} aria-hidden /> : <span />
}

function MenuLabel({ label }: { label: string }): JSX.Element {
  return (
    <div
      role="presentation"
      title={label}
      style={{
        padding: '6px 14px 4px',
        fontSize: 'var(--type-secondary-size)',
        lineHeight: 'var(--type-secondary-line-height)',
        color: 'var(--text-dimmed)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        userSelect: 'none'
      }}
    >
      {label}
    </div>
  )
}

export interface ContextMenuPosition {
  x: number
  y: number
}

interface ContextMenuProps {
  items: ContextMenuEntry[]
  position: ContextMenuPosition
  onClose: () => void
  zIndex?: number
  width?: number
  autoFocus?: boolean
  /** Presses this accepts leave the menu open, such as on the trigger that toggles it. */
  ignoreOutsidePress?: (event: MouseEvent) => boolean
}

interface SubmenuAnchor {
  top: number
}

interface ContextMenuPanelProps {
  items: ContextMenuEntry[]
  left: number
  top: number
  menuWidth: number
  zIndex: number
  depth: number
  opensLeft?: boolean
  panelRef?: RefObject<HTMLDivElement | null>
  autoFocusFirst?: boolean
  onAutoFocused?: () => void
  onPointerEnterPanel?: () => void
  onCloseSelf?: () => void
  onCloseAll: () => void
}

function ContextMenuPanel({
  items,
  left,
  top,
  menuWidth,
  zIndex,
  depth,
  opensLeft = false,
  panelRef: externalPanelRef,
  autoFocusFirst = false,
  onAutoFocused,
  onPointerEnterPanel,
  onCloseSelf,
  onCloseAll
}: ContextMenuPanelProps): JSX.Element {
  const internalPanelRef = useRef<HTMLDivElement>(null)
  const panelRef = externalPanelRef ?? internalPanelRef
  const childSubmenuRef = useRef<HTMLDivElement>(null)
  const [openSubmenuIndex, setOpenSubmenuIndex] = useState<number | null>(null)
  const [submenuAnchor, setSubmenuAnchor] = useState<SubmenuAnchor | null>(null)
  const [hoveredItemIndex, setHoveredItemIndex] = useState<number | null>(null)
  const [focusSubmenuOnOpen, setFocusSubmenuOnOpen] = useState(false)

  const openSubmenuItem = openSubmenuIndex == null ? null : items[openSubmenuIndex]
  const submenuItems =
    openSubmenuItem && isMenuItem(openSubmenuItem)
      ? openSubmenuItem.submenu ?? null
      : null
  const submenuEstimatedHeight = estimateMenuHeight(submenuItems ?? [], MENU_ITEM_HEIGHT, MENU_PADDING)
  const submenuPreferredLeft = left + menuWidth - SUBMENU_OVERLAP
  const submenuFlippedLeft = left - menuWidth + SUBMENU_OVERLAP
  const submenuOpensLeft = submenuPreferredLeft + menuWidth + 8 > window.innerWidth
  const submenuLeft = clampMenuLeft(submenuOpensLeft ? submenuFlippedLeft : submenuPreferredLeft, menuWidth)
  const submenuTop = clampMenuTop(submenuAnchor?.top ?? top, submenuEstimatedHeight)

  const {
    track: trackMenuAim,
    guard: guardMenuAim,
    cancel: cancelMenuAim
  } = useMenuAim({
    submenuRef: childSubmenuRef,
    side: submenuOpensLeft ? 'left' : 'right'
  })

  useEffect(() => {
    if (!autoFocusFirst) return
    moveMenuFocus(panelRef.current, 'Home')
    onAutoFocused?.()
  }, [autoFocusFirst, onAutoFocused, panelRef])

  useEffect(() => {
    return () => cancelMenuAim()
  }, [cancelMenuAim])

  function openSubmenu(index: number, element: HTMLElement): void {
    setOpenSubmenuIndex(index)
    setSubmenuAnchor(getSubmenuAnchor(element, index, top, items, MENU_PADDING, MENU_ITEM_HEIGHT))
  }

  const closeSubmenu = useCallback((): void => {
    setOpenSubmenuIndex(null)
    setSubmenuAnchor(null)
    setFocusSubmenuOnOpen(false)
  }, [])

  const handleCloseChildSubmenu = useCallback((): void => {
    const parentItem = panelRef.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')
    closeSubmenu()
    parentItem?.focus()
  }, [closeSubmenu, panelRef])

  function handleItemKeyDown(item: ContextMenuItem, index: number, event: ReactKeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'ArrowRight' && !item.disabled && item.submenu) {
      event.preventDefault()
      event.stopPropagation()
      cancelMenuAim()
      if (openSubmenuIndex === index) {
        moveMenuFocus(childSubmenuRef.current, 'Home')
        return
      }
      setFocusSubmenuOnOpen(true)
      openSubmenu(index, event.currentTarget)
    }
  }

  function handlePanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'ArrowLeft' || !onCloseSelf) return
    event.preventDefault()
    event.stopPropagation()
    onCloseSelf()
  }

  function handleItemPointer(
    item: ContextMenuItem,
    index: number,
    event: ReactMouseEvent<HTMLButtonElement>
  ): void {
    if (item.disabled) {
      setHoveredItemIndex(index)
      return
    }

    if (item.submenu) {
      if (openSubmenuIndex === index) {
        setHoveredItemIndex(index)
        trackMenuAim(event)
        return
      }

      const row = event.currentTarget
      if (openSubmenuIndex !== null) {
        guardMenuAim(event, () => {
          setHoveredItemIndex(index)
          openSubmenu(index, row)
        })
        return
      }

      cancelMenuAim()
      setHoveredItemIndex(index)
      openSubmenu(index, row)
      trackMenuAim(event)
      return
    }

    if (openSubmenuIndex !== null) {
      guardMenuAim(event, () => {
        setHoveredItemIndex(index)
        closeSubmenu()
      })
      return
    }

    cancelMenuAim()
    setHoveredItemIndex(index)
    closeSubmenu()
  }

  const isSubmenu = depth > 0

  return (
    <>
      <div
        ref={panelRef}
        role="menu"
        onMouseEnter={onPointerEnterPanel}
        onMouseMove={onPointerEnterPanel}
        onKeyDown={handlePanelKeyDown}
        style={{
          position: 'fixed',
          top,
          left,
          width: menuWidth,
          background: 'var(--menu-surface)',
          borderTop: 'none',
          borderBottom: 'none',
          borderLeft: isSubmenu && !opensLeft ? '1px solid var(--glass-border)' : 'none',
          borderRight: isSubmenu && opensLeft ? '1px solid var(--glass-border)' : 'none',
          borderRadius: '10px',
          boxShadow: 'var(--menu-shadow)',
          zIndex,
          padding: `${MENU_PADDING}px 0`,
          maxHeight: 'calc(100vh - 16px)',
          overflowX: 'hidden',
          overflowY: 'auto'
        }}
      >
        {items.map((item, i) => {
          if (item.type === 'separator') {
            return (
              <div
                key={i}
                role="separator"
                style={{
                  height: 0,
                  margin: '4px 0',
                  borderTop: '1px solid var(--glass-border)'
                }}
              />
            )
          }
          if (item.type === 'label') return <MenuLabel key={i} label={item.label} />

          const itemActive = !item.disabled && (hoveredItemIndex === i || openSubmenuIndex === i)
          const trailing = menuItemTrailing(item)
          const button = (
            <button
              type="button"
              role={menuItemRole(item)}
              aria-checked={item.selection ? item.checked === true : undefined}
              aria-haspopup={item.submenu ? 'menu' : undefined}
              aria-expanded={item.submenu ? openSubmenuIndex === i : undefined}
              disabled={item.disabled}
              onClick={(event) => {
                cancelMenuAim()
                if (!item.disabled) {
                if (item.submenu) {
                  if (openSubmenuIndex !== i) {
                    openSubmenu(i, event.currentTarget)
                  }
                  return
                }
                  item.onClick()
                  onCloseAll()
                }
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                width: 'calc(100% - 12px)',
                margin: '0 6px',
                padding: '6px 8px',
                borderRadius: '6px',
                textAlign: 'left',
                background: itemActive ? 'var(--bg-hover)' : 'transparent',
                border: 'none',
                fontSize: '13px',
                color: item.danger
                  ? 'var(--error)'
                  : item.disabled
                    ? 'var(--text-dimmed)'
                    : 'var(--text-primary)',
                cursor: item.disabled ? 'default' : 'var(--cursor-interaction)',
                transition: 'background-color 80ms ease'
              }}
              onFocus={() => setHoveredItemIndex(i)}
              onKeyDown={(event) => handleItemKeyDown(item, i, event)}
              onMouseEnter={(event) => handleItemPointer(item, i, event)}
              onMouseMove={(event) => handleItemPointer(item, i, event)}
              onMouseLeave={() => {
                setHoveredItemIndex((current) => current === i ? null : current)
              }}
            >
              {menuItemIcon(item) && (
                <span
                  aria-hidden="true"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 16,
                    height: 16,
                    flexShrink: 0
                  }}
                >
                  {menuItemIcon(item)}
                </span>
              )}
              <span style={MENU_ITEM_LABEL_STYLE}>{item.label}</span>
              {item.detail ? <MenuItemDetail>{item.detail}</MenuItemDetail> : null}
              {item.shortcut ? <MenuItemShortcut shortcut={item.shortcut} /> : null}
              {trailing ? <MenuItemTrailing>{trailing}</MenuItemTrailing> : null}
              {item.submenu && (
                <ChevronRight
                  size={14}
                  aria-hidden="true"
                  style={{ marginLeft: 'auto', flexShrink: 0, color: 'var(--text-dimmed)' }}
                />
              )}
            </button>
          )

          return item.title ? (
            <ActionTooltip key={i} label={item.title} placement="right" multiline wrapperStyle={{ display: 'flex', width: '100%' }}>
              {button}
            </ActionTooltip>
          ) : (
            <div key={i}>{button}</div>
          )
        })}
      </div>
      {submenuItems && submenuItems.length > 0 && (
        <ContextMenuPanel
          key={openSubmenuIndex}
          items={submenuItems}
          left={submenuLeft}
          top={submenuTop}
          menuWidth={menuWidth}
          zIndex={zIndex + 1}
          depth={depth + 1}
          opensLeft={submenuOpensLeft}
          panelRef={childSubmenuRef}
          autoFocusFirst={focusSubmenuOnOpen}
          onAutoFocused={() => setFocusSubmenuOnOpen(false)}
          onPointerEnterPanel={cancelMenuAim}
          onCloseSelf={handleCloseChildSubmenu}
          onCloseAll={onCloseAll}
        />
      )}
    </>
  )
}

export function ContextMenu({
  items,
  position,
  onClose,
  zIndex,
  width = 200,
  autoFocus = false,
  ignoreOutsidePress
}: ContextMenuProps): JSX.Element {
  const rootContainerRef = useRef<HTMLDivElement>(null)
  const rootMenuRef = useRef<HTMLDivElement>(null)
  const layerDepth = useContext(LayerContext)
  const menuZIndex = zIndex ?? (layerDepth > 0 ? 10100 : 9999)

  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null)
  const menuHeight = measuredHeight ?? estimateMenuHeight(items, MENU_ITEM_HEIGHT, MENU_PADDING)
  const left = clampMenuLeft(position.x, width)
  const top = placeMenuTop(position.y, menuHeight)

  useLayoutEffect(() => {
    setMeasuredHeight(rootMenuRef.current?.offsetHeight ?? null)
  }, [items])

  useEffect(() => {
    function handleMouseDown(e: MouseEvent): void {
      if (rootContainerRef.current && !rootContainerRef.current.contains(e.target as Node) && !ignoreOutsidePress?.(e)) {
        onClose()
      }
    }
    function handleKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      } else {
        const activeMenu = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[role="menu"]')
        const targetMenu = activeMenu && rootContainerRef.current?.contains(activeMenu)
          ? activeMenu
          : rootMenuRef.current
        if (moveMenuFocus(targetMenu, e.key)) {
          e.preventDefault()
        }
      }
    }
    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [ignoreOutsidePress, onClose])

  const menu = (
    <div ref={rootContainerRef} style={{ display: 'contents' }}>
      <ContextMenuPanel
        items={items}
        left={left}
        top={top}
        menuWidth={width}
        zIndex={menuZIndex}
        depth={0}
        panelRef={rootMenuRef}
        autoFocusFirst={autoFocus}
        onCloseAll={onClose}
      />
    </div>
  )

  return createPortal(<LayerBoundary>{menu}</LayerBoundary>, document.body) as JSX.Element
}

const MENU_ITEM_LABEL_STYLE = { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const

function MenuItemDetail({ children }: { children: ReactNode }): JSX.Element {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', paddingLeft: 12, flexShrink: 0 }}>
      {children}
    </span>
  )
}

function MenuItemShortcut({ shortcut }: { shortcut: string | ShortcutSpec }): JSX.Element {
  if (Array.isArray(shortcut)) {
    return (
      <span
        style={{
          marginLeft: 'auto',
          paddingLeft: 12,
          flexShrink: 0,
          display: 'inline-flex',
          alignItems: 'center'
        }}
      >
        <ShortcutBadge shortcut={shortcut} />
      </span>
    )
  }
  return (
    <span
      aria-hidden="true"
      style={{
        marginLeft: 'auto',
        paddingLeft: 16,
        flexShrink: 0,
        color: 'var(--text-dimmed)',
        fontSize: 'var(--type-secondary-size)',
        whiteSpace: 'nowrap'
      }}
    >
      {shortcut}
    </span>
  )
}

function MenuItemTrailing({ children }: { children: ReactNode }): JSX.Element {
  return (
    <span aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, marginLeft: 'auto', flexShrink: 0 }}>
      {children}
    </span>
  )
}

function getSubmenuAnchor(
  element: HTMLElement,
  index: number,
  menuTop: number,
  items: ContextMenuEntry[],
  menuPadding: number,
  menuItemHeight: number
): SubmenuAnchor {
  const rect = element.getBoundingClientRect()
  if (rect.width > 0 || rect.height > 0 || rect.left !== 0 || rect.top !== 0) {
    return {
      top: rect.top
    }
  }

  const offsetTop = menuPadding + items.slice(0, index).reduce((acc, item) => (
    acc + entryHeight(item, menuItemHeight)
  ), 0)
  return {
    top: menuTop + offsetTop
  }
}

function moveMenuFocus(menu: HTMLElement | null, key: string): boolean {
  if (!menu || !MENU_FOCUS_KEYS.has(key)) return false
  const items = [...menu.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)')]
    .filter((item) => item.closest('[role="menu"]') === menu)
  if (items.length === 0) return false
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  const next = key === 'Home'
    ? 0
    : key === 'End'
      ? items.length - 1
      : key === 'ArrowDown'
        ? (current + 1) % items.length
        : (current <= 0 ? items.length : current) - 1
  items[next].focus()
  return true
}

function isMenuItem(entry: ContextMenuEntry): entry is ContextMenuItem {
  return entry.type !== 'separator' && entry.type !== 'label'
}

function entryHeight(entry: ContextMenuEntry, menuItemHeight: number): number {
  if (entry.type === 'separator') return MENU_SEPARATOR_HEIGHT
  if (entry.type === 'label') return MENU_LABEL_HEIGHT
  return menuItemHeight
}

function estimateMenuHeight(
  items: ContextMenuEntry[],
  menuItemHeight: number,
  menuPadding: number
): number {
  return items.reduce((acc, item) => acc + entryHeight(item, menuItemHeight), 0) + menuPadding * 2
}

function placeMenuTop(top: number, height: number): number {
  if (top + height <= window.innerHeight - 8) return top
  if (top - height >= 8) return top - height
  return clampMenuTop(top, height)
}

function clampMenuTop(top: number, estimatedHeight: number): number {
  return Math.max(8, Math.min(top, window.innerHeight - estimatedHeight - 8))
}

function clampMenuLeft(left: number, menuWidth: number): number {
  return Math.max(8, Math.min(left, window.innerWidth - menuWidth - 8))
}
