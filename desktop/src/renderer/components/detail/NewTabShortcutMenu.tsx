import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Pin, SlidersHorizontal } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { ShortcutBadge } from '../ui/ShortcutBadge'
import type { AddTabMenuAction } from '../../../shared/addTabMenu'
import { AddTabIcon, type ShortcutArrangement } from './addTabItems'
import styles from './NewTabShortcutMenu.module.css'

const MENU_WIDTH = 248
const VIEWPORT_MARGIN = 8

interface NewTabShortcutMenuProps {
  anchorRef: RefObject<HTMLElement | null>
  arrangement: ShortcutArrangement
  canReset: boolean
  onOpen: (action: AddTabMenuAction) => void
  onTogglePin: (action: AddTabMenuAction) => void
  onCustomize: () => void
  onReset: () => void
  onClose: () => void
}

export function NewTabShortcutMenu({
  anchorRef, arrangement, canReset, onOpen, onTogglePin, onCustomize, onReset, onClose
}: NewTabShortcutMenuProps): JSX.Element {
  const t = useT()
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const anchor = anchorRef.current?.getBoundingClientRect()
    const height = menuRef.current?.offsetHeight ?? 0
    if (!anchor) return
    const left = Math.min(Math.max(anchor.right - MENU_WIDTH, VIEWPORT_MARGIN), window.innerWidth - MENU_WIDTH - VIEWPORT_MARGIN)
    const below = anchor.bottom + 4
    const top = below + height > window.innerHeight - VIEWPORT_MARGIN ? Math.max(anchor.top - height - 4, VIEWPORT_MARGIN) : below
    setPosition({ left, top })
  }, [anchorRef])

  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node
      if (!menuRef.current?.contains(target) && !anchorRef.current?.contains(target)) onClose()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
      anchorRef.current?.focus()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [anchorRef, onClose])

  const run = (action: () => void): void => {
    onClose()
    action()
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={t('detailPanel.newTabShortcuts')}
      className={styles.menu}
      style={{ width: MENU_WIDTH, left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? 'visible' : 'hidden' }}
    >
      {arrangement.ordered.map((item) => {
        const pinned = arrangement.pinned.has(item.action)
        const pinLabel = t(pinned ? 'detailPanel.newTabUnpin' : 'detailPanel.newTabPin', { tab: item.label })
        return (
          <div key={item.action} className={styles.row} data-pinned={pinned || undefined}>
            <button
              type="button"
              role="menuitem"
              className={styles.item}
              disabled={!item.enabled}
              onClick={() => run(() => onOpen(item.action))}
            >
              <span className={styles.icon}><AddTabIcon action={item.action} size={14} /></span>
              <span className={styles.label}>{item.label}</span>
              {item.shortcut && <ShortcutBadge shortcut={item.shortcut} />}
            </button>
            <button
              type="button"
              className={styles.pin}
              aria-label={pinLabel}
              aria-pressed={pinned}
              title={pinLabel}
              onClick={() => onTogglePin(item.action)}
            >
              <Pin size={14} aria-hidden fill={pinned ? 'currentColor' : 'none'} />
            </button>
          </div>
        )
      })}
      <div role="separator" className={styles.separator} />
      <button type="button" role="menuitem" className={styles.item} onClick={() => run(onCustomize)}>
        <span className={styles.icon}><SlidersHorizontal size={14} aria-hidden /></span>
        <span className={styles.label}>{t('detailPanel.newTabCustomize')}</span>
      </button>
      {canReset && (
        <button type="button" role="menuitem" className={styles.item} onClick={() => run(onReset)}>
          <span className={styles.icon} />
          <span className={styles.label}>{t('detailPanel.newTabReset')}</span>
        </button>
      )}
    </div>,
    document.body
  )
}
