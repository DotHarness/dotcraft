import { useState, type JSX } from 'react'
import { ChevronDown } from 'lucide-react'
import { ContextMenu, type ContextMenuEntry, type ContextMenuPosition } from './ContextMenu'
import styles from './HeaderPill.module.css'

export function HeaderMenuPill({ label, items, width, children }: {
  label: string
  items: ContextMenuEntry[]
  width?: number
  children: string
}): JSX.Element {
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null)
  return (
    <>
      <button
        type="button"
        className={`${styles.pill} ${styles.menu}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={(event) => {
          const { left, bottom } = event.currentTarget.getBoundingClientRect()
          setMenu((open) => open ? null : { x: left, y: bottom + 6 })
        }}
      >
        <span className={styles.label}>{children}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {menu && <ContextMenu items={items} position={menu} width={width} autoFocus onClose={() => setMenu(null)} />}
    </>
  )
}
