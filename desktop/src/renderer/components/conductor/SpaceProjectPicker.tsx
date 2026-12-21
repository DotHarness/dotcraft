import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { MessageCircle, Search } from 'lucide-react'
import type { WorkspaceProjectSummary } from '../../../shared/workspaceProjects'
import { LayerBoundary, LayerContext } from '../../contexts/LayerContext'
import { useT } from '../../contexts/LocaleContext'
import { ProjectGlyph } from '../sidebar/ProjectGlyph'
import styles from './SpaceProjectPicker.module.css'

const MENU_WIDTH = 300
const MENU_MAX_HEIGHT = 320
const VIEWPORT_INSET = 8
const TRIGGER_GAP = 6
const SEARCH_THRESHOLD = 5

export interface SpaceProjectOption {
  id: string
  project: WorkspaceProjectSummary
  label: string
  description?: string
  isChat: boolean
}

export function SpaceProjectIcon({
  project,
  isChat,
  cold = false
}: {
  project: WorkspaceProjectSummary
  isChat: boolean
  cold?: boolean
}): JSX.Element {
  return isChat
    ? <MessageCircle size={15} strokeWidth={1.7} aria-hidden />
    : <ProjectGlyph project={project} collapsed={false} cold={cold} />
}

interface MenuPosition {
  top: number
  right: number
  width: number
  maxHeight: number
}

export function SpaceProjectPicker({
  options,
  triggerRef,
  onSelect,
  onClose
}: {
  options: SpaceProjectOption[]
  triggerRef: RefObject<HTMLButtonElement | null>
  onSelect: (option: SpaceProjectOption) => void
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const layerDepth = useContext(LayerContext)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const showSearch = options.length > SEARCH_THRESHOLD

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return options
    return options.filter((option) =>
      option.label.toLowerCase().includes(needle)
      || (option.description?.toLowerCase().includes(needle) ?? false)
    )
  }, [options, query])

  const clampedActive = filtered.length === 0 ? -1 : Math.min(activeIndex, filtered.length - 1)

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const width = Math.min(MENU_WIDTH, window.innerWidth - VIEWPORT_INSET * 2)
    const right = Math.max(VIEWPORT_INSET, Math.min(window.innerWidth - rect.right, window.innerWidth - width - VIEWPORT_INSET))
    const spaceBelow = window.innerHeight - rect.bottom - TRIGGER_GAP - VIEWPORT_INSET
    const spaceAbove = rect.top - TRIGGER_GAP - VIEWPORT_INSET
    const measuredHeight = menuRef.current?.offsetHeight ?? Math.min(MENU_MAX_HEIGHT, options.length * 48 + (showSearch ? 44 : 10))
    const openAbove = spaceBelow < measuredHeight && spaceAbove > spaceBelow
    const maxHeight = Math.max(120, Math.min(MENU_MAX_HEIGHT, openAbove ? spaceAbove : spaceBelow))
    const renderedHeight = Math.min(measuredHeight, maxHeight)
    const top = openAbove
      ? Math.max(VIEWPORT_INSET, rect.top - TRIGGER_GAP - renderedHeight)
      : Math.min(rect.bottom + TRIGGER_GAP, window.innerHeight - VIEWPORT_INSET - renderedHeight)

    setPosition((current) =>
      current && current.top === top && current.right === right && current.width === width && current.maxHeight === maxHeight
        ? current
        : { top, right, width, maxHeight }
    )
  }, [options.length, showSearch, triggerRef])

  useLayoutEffect(() => {
    updatePosition()
  }, [updatePosition, filtered.length])

  useEffect(() => {
    if (showSearch) searchRef.current?.focus()
    else menuRef.current?.focus()
  }, [showSearch])

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      onClose()
    }
    const handleKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
      triggerRef.current?.focus()
    }
    const handleScroll = (event: Event): void => {
      const target = event.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      onClose()
    }
    document.addEventListener('mousedown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', updatePosition)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', updatePosition)
    }
  }, [onClose, triggerRef, updatePosition])

  const handleKeyDown = (event: ReactKeyboardEvent): void => {
    if (filtered.length === 0) return
    const inSearch = event.target === searchRef.current
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (index + 1) % filtered.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => (index <= 0 ? filtered.length - 1 : index - 1))
    } else if (event.key === 'Home' && !inSearch) {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End' && !inSearch) {
      event.preventDefault()
      setActiveIndex(filtered.length - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      onSelect(filtered[clampedActive])
    }
  }

  const zIndex = layerDepth > 0 ? 10100 : 10001

  return createPortal(
    <LayerBoundary>
      <div
        ref={menuRef}
        role="menu"
        tabIndex={-1}
        className={styles.menu}
        onKeyDown={handleKeyDown}
        style={position ? {
          top: position.top,
          right: position.right,
          width: position.width,
          maxHeight: position.maxHeight,
          zIndex
        } : {
          visibility: 'hidden',
          top: 0,
          right: VIEWPORT_INSET,
          width: MENU_WIDTH,
          zIndex
        }}
      >
        {showSearch && (
          <div className={styles.search}>
            <Search size={14} className={styles.searchIcon} aria-hidden />
            <input
              ref={searchRef}
              type="text"
              className={styles.searchInput}
              value={query}
              placeholder={t('workspaceFooter.searchProjects')}
              aria-label={t('workspaceFooter.searchProjects')}
              onChange={(event) => {
                setQuery(event.target.value)
                setActiveIndex(0)
              }}
            />
          </div>
        )}
        <div className={styles.list}>
          {filtered.length === 0 ? (
            <div className={styles.empty}>{t('workspaceFooter.noProjects')}</div>
          ) : filtered.map((option, index) => (
            <button
              key={option.id}
              type="button"
              role="menuitem"
              className={styles.item}
              data-active={index === clampedActive ? 'true' : undefined}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => onSelect(option)}
            >
              <span className={styles.icon} aria-hidden="true">
                <SpaceProjectIcon project={option.project} isChat={option.isChat} />
              </span>
              <span className={styles.copy}>
                <span className={styles.label}>{option.label}</span>
                {option.description && <span className={styles.description}>{option.description}</span>}
              </span>
            </button>
          ))}
        </div>
      </div>
    </LayerBoundary>,
    document.body
  )
}
