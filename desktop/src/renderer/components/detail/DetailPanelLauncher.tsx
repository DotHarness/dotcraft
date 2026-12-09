import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useNewTabShortcutsStore } from '../../stores/newTabShortcutsStore'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import type { AddTabMenuAction } from '../../../shared/addTabMenu'
import { AddTabIcon, arrangeShortcuts, rearrangeShortcuts, type AddTabItem, type ShortcutArrangement } from './addTabItems'
import { NewTabCustomizeGrid } from './NewTabCustomizeGrid'
import { NewTabSearch } from './NewTabSearch'
import { NewTabShortcutMenu } from './NewTabShortcutMenu'
import styles from './DetailPanelLauncher.module.css'

interface DetailPanelLauncherProps {
  tabId?: string
  draft?: string
  onDraftChange?: (value: string) => void
  focusNonce?: number
  items: AddTabItem[]
  hasChangedFiles: boolean
  visible: boolean
  onAction: (action: AddTabMenuAction) => void
}

export function DetailPanelLauncher({ tabId, draft, onDraftChange, focusNonce, items, hasChangedFiles, visible, onAction }: DetailPanelLauncherProps): JSX.Element {
  const t = useT()
  const shortcuts = useNewTabShortcutsStore((s) => s.shortcuts)
  const recordUse = useNewTabShortcutsStore((s) => s.recordUse)
  const [now] = useState(Date.now)
  const arrangement = arrangeShortcuts(items, shortcuts, { hasChangedFiles, now })
  const enabled = (action: AddTabMenuAction): boolean => items.some((item) => item.action === action && item.enabled)
  const open = (action: AddTabMenuAction): void => {
    recordUse(action)
    onAction(action)
  }

  return (
    <div className={styles.scroll}>
      <div className={styles.column}>
        {!items.some((item) => item.enabled) ? <p className={styles.empty}>{t('detailPanel.newTabEmpty')}</p> : (
          <>
            <NewTabSearch
              tabId={tabId}
              draft={draft}
              onDraftChange={onDraftChange}
              focusNonce={focusNonce}
              filesEnabled={enabled('openFile')}
              browserEnabled={enabled('newBrowser')}
              autoFocus={visible}
            />
            <OpenSection
              arrangement={arrangement}
              canReset={shortcuts.pins != null || shortcuts.uses.length > 0}
              onOpen={open}
            />
          </>
        )}
      </div>
    </div>
  )
}

function OpenSection({ arrangement, canReset, onOpen }: {
  arrangement: ShortcutArrangement
  canReset: boolean
  onOpen: (action: AddTabMenuAction) => void
}): JSX.Element {
  const t = useT()
  const headingId = useId()
  const moreRef = useRef<HTMLButtonElement>(null)
  const doneRef = useRef<HTMLButtonElement>(null)
  const arrange = useNewTabShortcutsStore((s) => s.arrange)
  const reset = useNewTabShortcutsStore((s) => s.reset)
  const [mode, setMode] = useState<'tiles' | 'menu' | 'customize'>('tiles')
  const customizing = mode === 'customize'

  useEffect(() => {
    if (customizing) doneRef.current?.focus()
  }, [customizing])

  const rearrange = (change: Parameters<typeof rearrangeShortcuts>[1]): void => {
    const next = rearrangeShortcuts(arrangement, change)
    arrange(next.pins, next.order)
  }
  const finishCustomizing = (): void => {
    setMode('tiles')
    requestAnimationFrame(() => moreRef.current?.focus())
  }
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (!customizing || event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    finishCustomizing()
  }

  return (
    <section
      className={styles.section}
      aria-labelledby={headingId}
      role={customizing ? 'dialog' : undefined}
      onKeyDown={handleKeyDown}
    >
      <div className={styles.sectionHeader}>
        <h3 id={headingId} className={styles.heading}>
          {t(customizing ? 'detailPanel.newTabCustomize' : 'detailPanel.newTabOpenHeading')}
        </h3>
        {customizing ? (
          <Button ref={doneRef} variant="ghost" size="sm" onClick={finishCustomizing}>{t('detailPanel.newTabDone')}</Button>
        ) : (
          <IconButton
            ref={moreRef}
            icon={<MoreHorizontal size={16} aria-hidden />}
            label={t('detailPanel.newTabMore')}
            aria-haspopup="menu"
            aria-expanded={mode === 'menu'}
            onClick={() => setMode(mode === 'menu' ? 'tiles' : 'menu')}
          />
        )}
      </div>
      {customizing ? (
        <NewTabCustomizeGrid
          items={arrangement.ordered}
          pinned={arrangement.pinned}
          onToggle={(action) => rearrange({ toggle: action })}
          onReorder={(order) => rearrange({ order })}
        />
      ) : (
        <ul className={styles.tiles}>
          {arrangement.tiles.map((item) => (
            <li key={item.action} className={styles.tileItem}>
              <button type="button" className={styles.tile} title={item.label} onClick={() => onOpen(item.action)}>
                <span className={styles.tileIcon}><AddTabIcon action={item.action} size={16} /></span>
                <span className={styles.tileLabel}>{item.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {mode === 'menu' && (
        <NewTabShortcutMenu
          anchorRef={moreRef}
          arrangement={arrangement}
          canReset={canReset}
          onOpen={onOpen}
          onTogglePin={(action) => rearrange({ toggle: action })}
          onCustomize={() => setMode('customize')}
          onReset={reset}
          onClose={() => setMode('tiles')}
        />
      )}
    </section>
  )
}
