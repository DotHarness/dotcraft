import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type JSX, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useDismissOnViewportChange, type PopupAnchor } from '../ui/anchoredPopup'
import { ActionTooltip } from '../ui/ActionTooltip'
import { Input } from '../ui/Input'
import {
  DEFAULT_PROJECT_APPEARANCE,
  PROJECT_COLORS,
  PROJECT_ICONS,
  type ProjectAppearance,
  type ProjectIcon
} from '../../../shared/projectAppearance'
import { ProjectEmojiGrid } from './ProjectEmojiGrid'
import { rememberRecentProjectEmoji } from './projectEmojiData'
import {
  PROJECT_ICON_GLYPHS,
  PROJECT_ICON_KEYWORDS,
  projectColorLabelKey,
  projectColorValue,
  projectIconLabelKey
} from './ProjectMarker'
import styles from './ProjectAppearancePicker.module.css'

const VIEWPORT_INSET = 8
const PICKER_GAP = 6
const GRID_COLUMNS = 8

type PickerKind = 'emoji' | 'icon'
const PICKER_KINDS: readonly PickerKind[] = ['emoji', 'icon']

export interface ProjectAppearancePickerProps {
  anchor: PopupAnchor
  appearance: ProjectAppearance | null
  onChange(appearance: ProjectAppearance | null): void
  onClose(): void
  triggerRef?: RefObject<HTMLElement | null>
  container?: HTMLElement | null
}

function searchable(value: string, locale: string): string {
  return value.trim().toLocaleLowerCase(locale).replace(/[\s_-]+/g, ' ')
}

export function ProjectAppearancePicker({ anchor, appearance, onChange, onClose, triggerRef, container }: ProjectAppearancePickerProps): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const pickerRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const firstEmojiRef = useRef<string | null>(null)
  const [query, setQuery] = useState('')
  const [position, setPosition] = useState<CSSProperties | null>(null)
  const current = appearance ?? DEFAULT_PROJECT_APPEARANCE
  const [kind, setKind] = useState<PickerKind>(current.marker.kind)

  const icons = useMemo((): ProjectIcon[] => {
    const terms = searchable(query, locale).split(' ').filter(Boolean)
    if (terms.length === 0) return [...PROJECT_ICONS]
    return PROJECT_ICONS.filter((icon) => {
      const haystack = [searchable(t(projectIconLabelKey(icon)), locale), searchable(icon, locale), ...PROJECT_ICON_KEYWORDS[icon]]
      return terms.every((term) => haystack.some((entry) => entry.includes(term)))
    })
  }, [locale, query, t])

  useLayoutEffect(() => {
    const picker = pickerRef.current
    if (!picker) return
    const width = picker.offsetWidth
    const height = picker.offsetHeight
    const below = anchor.y + anchor.height + PICKER_GAP
    const opensUp = below + height > window.innerHeight - VIEWPORT_INSET && anchor.y - PICKER_GAP - height >= VIEWPORT_INSET
    setPosition({
      top: opensUp ? anchor.y - PICKER_GAP - height : Math.max(VIEWPORT_INSET, Math.min(below, window.innerHeight - height - VIEWPORT_INSET)),
      left: Math.min(Math.max(VIEWPORT_INSET, anchor.x), Math.max(VIEWPORT_INSET, window.innerWidth - width - VIEWPORT_INSET))
    })
  }, [anchor, kind])

  const positioned = position != null
  useEffect(() => {
    if (positioned) searchRef.current?.focus({ preventScroll: true })
  }, [positioned, kind])

  const close = useCallback((): void => onClose(), [onClose])
  useDismissOnViewportChange(pickerRef, close)
  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node
      if (!pickerRef.current?.contains(target) && !triggerRef?.current?.contains(target)) close()
    }
    document.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('blur', close)
    }
  }, [close, triggerRef])

  const finishRef = useRef<() => void>(() => undefined)
  finishRef.current = () => {
    onClose()
    triggerRef?.current?.focus({ preventScroll: true })
  }

  // Window capture runs before the host overlay's document listener, so Escape closes only the picker.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      finishRef.current()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  function pickIcon(icon: ProjectIcon): void {
    onChange({ color: current.color, marker: { kind: 'icon', icon } })
  }

  function pickEmoji(emoji: string): void {
    rememberRecentProjectEmoji(emoji)
    onChange({ color: current.color, marker: { kind: 'emoji', emoji } })
  }

  function focusGridCell(index: number): void {
    const grid = kind === 'emoji' ? pickerRef.current?.querySelector('[data-emoji-grid]') : gridRef.current
    const cells = grid?.querySelectorAll<HTMLButtonElement>('button')
    if (!cells || cells.length === 0) return
    cells[Math.max(0, Math.min(index, cells.length - 1))].focus()
  }

  function onGridKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const cells = Array.from(gridRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    const index = cells.indexOf(document.activeElement as HTMLButtonElement)
    if (index < 0) return
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: GRID_COLUMNS, ArrowUp: -GRID_COLUMNS }[event.key]
    if (step === undefined) return
    event.preventDefault()
    if (event.key === 'ArrowUp' && index < GRID_COLUMNS) {
      searchRef.current?.focus()
      return
    }
    focusGridCell(index + step)
  }

  const iconColor = projectColorValue(current.color)
  const searchLabel = t(kind === 'emoji' ? 'projectAppearance.searchEmoji' : 'projectAppearance.search')

  return createPortal(
    <div
      ref={pickerRef}
      role="dialog"
      aria-label={t('projectAppearance.pickerLabel')}
      className={styles.picker}
      style={position ?? { visibility: 'hidden', top: anchor.y + anchor.height + PICKER_GAP, left: anchor.x }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <div className={styles.toolbar}>
        <div role="group" aria-label={t('projectAppearance.kinds')} className={styles.tabs}>
          {PICKER_KINDS.map((option) => (
            <button
              key={option}
              type="button"
              className={styles.pill}
              aria-pressed={kind === option}
              onClick={() => {
                setKind(option)
                setQuery('')
              }}
            >
              {t(option === 'emoji' ? 'projectAppearance.tab.emoji' : 'projectAppearance.tab.icons')}
            </button>
          ))}
        </div>
        {appearance && (
          <button
            type="button"
            className={styles.pill}
            onClick={() => {
              onChange(null)
              searchRef.current?.focus({ preventScroll: true })
            }}
          >
            {t('projectAppearance.clear')}
          </button>
        )}
      </div>
      <div
        className={styles.search}
        onMouseDown={(event) => {
          if (event.target !== event.currentTarget) return
          event.preventDefault()
          searchRef.current?.focus()
        }}
      >
        <Input
          bare
          ref={searchRef}
          type="search"
          className={styles.searchInput}
          value={query}
          placeholder={searchLabel}
          aria-label={searchLabel}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              focusGridCell(0)
            } else if (event.key === 'Enter') {
              event.preventDefault()
              if (kind === 'icon' && icons[0]) pickIcon(icons[0])
              if (kind === 'emoji' && firstEmojiRef.current) pickEmoji(firstEmojiRef.current)
            }
          }}
        />
      </div>
      {kind === 'emoji' ? (
        <ProjectEmojiGrid
          query={query}
          selected={current.marker.kind === 'emoji' ? current.marker.emoji : null}
          onPick={pickEmoji}
          firstMatchRef={firstEmojiRef}
          onLeaveTop={() => searchRef.current?.focus()}
        />
      ) : (<>
      {icons.length > 0 ? (
        <div
          ref={gridRef}
          role="group"
          aria-label={t('projectAppearance.icons')}
          className={styles.grid}
          onKeyDown={onGridKeyDown}
        >
          {icons.map((icon) => {
            const Glyph = PROJECT_ICON_GLYPHS[icon]
            const label = t(projectIconLabelKey(icon))
            const selected = current.marker.kind === 'icon' && current.marker.icon === icon
            return (
              <ActionTooltip key={icon} label={label} wrapperClassName={styles.tip}>
                <button
                  type="button"
                  className={styles.cell}
                  aria-label={label}
                  aria-pressed={selected}
                  onClick={() => pickIcon(icon)}
                >
                  <Glyph size={16} strokeWidth={1.8} aria-hidden style={{ color: iconColor }} />
                </button>
              </ActionTooltip>
            )
          })}
        </div>
      ) : (
        <div className={styles.empty}>{t('projectAppearance.noMatches')}</div>
      )}
      <div role="group" aria-label={t('projectAppearance.colors')} className={styles.footer}>
        {PROJECT_COLORS.map((color) => {
          const colorName = t(projectColorLabelKey(color))
          return (
            <ActionTooltip key={color} label={colorName} wrapperClassName={styles.tip}>
              <button
                type="button"
                className={styles.swatch}
                aria-label={t('projectAppearance.useColor', { color: colorName })}
                aria-pressed={current.color === color}
                onClick={() => onChange({ ...current, color })}
              >
                <span
                  aria-hidden
                  className={styles.swatchDot}
                  style={{ background: projectColorValue(color) ?? 'var(--text-primary)' }}
                />
              </button>
            </ActionTooltip>
          )
        })}
      </div>
      </>)}
    </div>,
    container ?? document.body
  )
}
