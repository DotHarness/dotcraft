import { ChevronDown } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type JSX,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { ActionTooltip } from './ActionTooltip'
import { firstEnabledIndex, lastEnabledIndex, nextEnabledIndex, SelectMenuOption } from './SelectMenu'

export interface SelectOption<T extends string = string> {
  value: T
  label: ReactNode
  description?: ReactNode
  icon?: ReactNode
  tooltip?: string
  disabled?: boolean
  group?: string
}

export type SelectAppearance = 'field' | 'frameless'

type DataAttributeProps = {
  [key: `data-${string}`]: string | number | boolean | undefined
}

export interface SelectProps<T extends string = string> {
  id?: string
  value: T
  options: ReadonlyArray<SelectOption<T>>
  onValueChange: (value: T) => void | boolean | Promise<void | boolean>
  onBeforeOpen?: () => void | boolean | Promise<void | boolean>
  ariaLabel?: string
  disabled?: boolean
  style?: CSSProperties
  valueProps?: HTMLAttributes<HTMLSpanElement> & DataAttributeProps
  menuMaxHeight?: number
  menuMinWidth?: number
  appearance?: SelectAppearance
  menuAlign?: 'start' | 'end'
  triggerIcon?: ReactNode
  /** Shown when no option matches the value. */
  placeholder?: ReactNode
}

interface MenuPosition {
  top: number
  left?: number
  right?: number
  width?: number
  minWidth?: number
  maxWidth: number
  maxHeight: number
}

const VIEWPORT_INSET = 8
const MENU_GAP = 6
const FRAMELESS_MENU_MIN_WIDTH = 160
const STANDARD_MENU_MIN_WIDTH = 220
const RICH_MENU_MIN_WIDTH = 300
const SINGLE_LINE_MENU_MAX_WIDTH = 320

export function Select<T extends string = string>({
  id,
  value,
  options,
  onValueChange,
  onBeforeOpen,
  ariaLabel,
  disabled = false,
  style,
  valueProps,
  menuMaxHeight = 280,
  menuMinWidth,
  appearance = 'field',
  menuAlign,
  triggerIcon,
  placeholder
}: SelectProps<T>): JSX.Element {
  const reactId = useId()
  const listboxId = `${id ?? reactId}-listbox`
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const openingRef = useRef(false)
  const openRef = useRef(false)
  const dismissedByPointerDownRef = useRef(false)
  const [open, setOpen] = useState(false)
  openRef.current = open
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const selectedIndex = options.findIndex((option) => option.value === value)
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : placeholder === undefined ? options[0] : undefined
  const selectedEnabledIndex = selectedIndex >= 0 && !options[selectedIndex]?.disabled
    ? selectedIndex
    : firstEnabledIndex(options)
  const [activeIndex, setActiveIndex] = useState(selectedEnabledIndex)
  const hasDescriptions = options.some((option) => option.description != null)
  const effectiveMenuMinWidth = menuMinWidth
    ?? (appearance === 'frameless'
      ? FRAMELESS_MENU_MIN_WIDTH
      : hasDescriptions
        ? RICH_MENU_MIN_WIDTH
        : STANDARD_MENU_MIN_WIDTH)

  const activeOptionId = open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined

  const applyValueChange = useCallback((nextValue: string): boolean | Promise<boolean> => {
    const nextOption = options.find((option) => option.value === nextValue)
    if (!nextOption || nextOption.disabled) return false

    try {
      const result = onValueChange(nextOption.value)
      if (result instanceof Promise) {
        return result.then((applied) => applied !== false).catch(() => false)
      }
      return result !== false
    } catch {
      return false
    }
  }, [onValueChange, options])

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const availableBelow = Math.max(120, window.innerHeight - rect.bottom - VIEWPORT_INSET)
    const availableAbove = Math.max(120, rect.top - VIEWPORT_INSET)
    const opensUp = availableBelow < 180 && availableAbove > availableBelow
    const maxHeight = Math.min(menuMaxHeight, opensUp ? availableAbove : availableBelow)
    const menu = menuRef.current
    const measuredHeight = menu
      ? Math.min(
          maxHeight,
          menu.scrollHeight || menu.getBoundingClientRect().height || maxHeight
        )
      : maxHeight
    const top = opensUp
      ? Math.max(VIEWPORT_INSET, rect.top - measuredHeight - MENU_GAP)
      : Math.min(window.innerHeight - VIEWPORT_INSET, rect.bottom + MENU_GAP)

    const viewportWidth = Math.max(FRAMELESS_MENU_MIN_WIDTH, window.innerWidth - VIEWPORT_INSET * 2)
    const minWidth = Math.min(Math.max(rect.width, effectiveMenuMinWidth), viewportWidth)
    const alignEnd = menuAlign === 'end' || (menuAlign === undefined && isTrailingSettingsRow(trigger))
    const canAnchorRight = alignEnd && rect.right - VIEWPORT_INSET >= minWidth

    let left: number | undefined
    let right: number | undefined
    let maxWidth: number

    if (canAnchorRight) {
      right = Math.max(VIEWPORT_INSET, window.innerWidth - rect.right)
      const roomToLeft = Math.max(minWidth, window.innerWidth - right - VIEWPORT_INSET)
      maxWidth = hasDescriptions
        ? minWidth
        : Math.min(Math.max(minWidth, SINGLE_LINE_MENU_MAX_WIDTH), roomToLeft)
    } else {
      left = Math.max(
        VIEWPORT_INSET,
        Math.min(
          alignEnd ? rect.right - minWidth : rect.left,
          window.innerWidth - minWidth - VIEWPORT_INSET
        )
      )
      const roomToRight = Math.max(minWidth, window.innerWidth - left - VIEWPORT_INSET)
      maxWidth = hasDescriptions
        ? minWidth
        : Math.min(Math.max(minWidth, SINGLE_LINE_MENU_MAX_WIDTH), roomToRight)
    }

    const nextPosition: MenuPosition = hasDescriptions
      ? { top, left, right, width: minWidth, maxWidth, maxHeight }
      : { top, left, right, minWidth, maxWidth, maxHeight }

    setPosition((current) => {
      if (
        current &&
        current.top === nextPosition.top &&
        current.left === nextPosition.left &&
        current.right === nextPosition.right &&
        current.width === nextPosition.width &&
        current.minWidth === nextPosition.minWidth &&
        current.maxWidth === nextPosition.maxWidth &&
        current.maxHeight === nextPosition.maxHeight
      ) {
        return current
      }
      return nextPosition
    })
  }, [effectiveMenuMinWidth, hasDescriptions, menuAlign, menuMaxHeight])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
  }, [open, updatePosition])

  useLayoutEffect(() => {
    if (!open || !position) return
    updatePosition()
  }, [open, options, position, updatePosition])

  useLayoutEffect(() => {
    if (!open || !position || activeIndex < 0) return
    const activeOption = document.getElementById(`${listboxId}-option-${activeIndex}`)
    if (typeof activeOption?.scrollIntoView === 'function') {
      activeOption.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex, listboxId, open, position])

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      dismissedByPointerDownRef.current = true
      window.addEventListener(
        'mouseup',
        () => {
          window.setTimeout(() => {
            dismissedByPointerDownRef.current = false
          }, 0)
        },
        { capture: true, once: true }
      )
      setOpen(false)
    }

    const handleWindowKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }

    const handleScroll = (event: Event): void => {
      const target = event.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      setOpen(false)
    }

    const handleResize = (): void => {
      updatePosition()
    }

    document.addEventListener('mousedown', handlePointerDown, true)
    document.addEventListener('keydown', handleWindowKeyDown, true)
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', handleResize)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true)
      document.removeEventListener('keydown', handleWindowKeyDown, true)
      window.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', handleResize)
    }
  }, [open, updatePosition])

  useEffect(() => {
    const handleAssociatedLabelClick = (event: MouseEvent): void => {
      const trigger = triggerRef.current
      const target = event.target
      if (!trigger || !(target instanceof Element) || trigger.contains(target)) return
      const label = target.closest('label')
      if (!label || label.control !== trigger) return
      event.preventDefault()
      const dismissed = dismissedByPointerDownRef.current
      dismissedByPointerDownRef.current = false
      if (!dismissed && !openRef.current && !trigger.disabled) {
        trigger.focus()
      }
    }
    document.addEventListener('click', handleAssociatedLabelClick, true)
    return () => document.removeEventListener('click', handleAssociatedLabelClick, true)
  }, [])

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  useEffect(() => {
    if (!open) {
      setActiveIndex(selectedEnabledIndex)
    }
  }, [open, selectedEnabledIndex])

  useEffect(() => {
    if (!open) return
    if (activeIndex >= 0 && activeIndex < options.length && !options[activeIndex]?.disabled) return
    setActiveIndex(selectedEnabledIndex)
  }, [activeIndex, open, options, selectedEnabledIndex])

  const openMenu = (preferredIndex?: number): void => {
    if (disabled || options.length === 0 || openingRef.current) return
    const reveal = (): void => {
      const nextIndex = preferredIndex ?? selectedEnabledIndex
      setActiveIndex(nextIndex)
      setOpen(true)
    }
    if (!onBeforeOpen) {
      reveal()
      return
    }
    try {
      const result = onBeforeOpen()
      if (result instanceof Promise) {
        openingRef.current = true
        void result
          .then((proceed) => {
            if (proceed !== false) reveal()
          })
          .catch(() => {})
          .finally(() => {
            openingRef.current = false
          })
        return
      }
      if (result !== false) reveal()
    } catch {
      // Ignore opener hook errors so the control does not trap focus.
    }
  }

  const closeMenu = (restoreFocus = true): void => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  const selectOption = (index: number): void => {
    const option = options[index]
    if (disabled || !option || option.disabled) return
    closeMenu()
    void applyValueChange(option.value)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (disabled) return

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        if (!open) {
          openMenu(selectedEnabledIndex)
        } else {
          setActiveIndex((current) => nextEnabledIndex(options, current, 1))
        }
        break
      case 'ArrowUp':
        event.preventDefault()
        if (!open) {
          openMenu(selectedEnabledIndex)
        } else {
          setActiveIndex((current) => nextEnabledIndex(options, current, -1))
        }
        break
      case 'Home':
        if (!open) return
        event.preventDefault()
        setActiveIndex(firstEnabledIndex(options))
        break
      case 'End':
        if (!open) return
        event.preventDefault()
        setActiveIndex(lastEnabledIndex(options))
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        if (!open) {
          openMenu()
        } else {
          selectOption(activeIndex)
        }
        break
      case 'Escape':
        if (!open) return
        event.preventDefault()
        event.stopPropagation()
        closeMenu()
        break
    }
  }

  const menu = useMemo(() => {
    if (!open || !position) return null
    return createPortal(
      <div
        ref={menuRef}
        id={listboxId}
        role="listbox"
        aria-label={ariaLabel}
        className="dc-settings-select-menu"
        style={{
          top: position.top,
          left: position.left,
          right: position.right,
          width: position.width ?? 'max-content',
          minWidth: position.minWidth,
          maxWidth: position.maxWidth,
          maxHeight: position.maxHeight
        }}
      >
        {options.map((option, index) => (
          <div key={option.value} role="presentation">
            {option.group && option.group !== options[index - 1]?.group && (
              <div role="presentation" className="dc-settings-select-group">{option.group}</div>
            )}
            <SelectMenuOption
              id={`${listboxId}-option-${index}`}
              value={option.value}
              option={option}
              selected={option.value === value}
              active={index === activeIndex}
              showTooltip
              onActivate={() => setActiveIndex(index)}
              onSelect={() => selectOption(index)}
            />
          </div>
        ))}
      </div>,
      document.body
    )
  }, [activeIndex, applyValueChange, ariaLabel, listboxId, open, options, position, value])

  const leadingIcon = triggerIcon ?? selectedOption?.icon

  const trigger = (
    <button
      ref={triggerRef}
      id={id}
      type="button"
      role="combobox"
      value={value}
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listboxId : undefined}
      aria-activedescendant={activeOptionId}
      disabled={disabled}
      data-open={open || undefined}
      data-disabled={disabled || undefined}
      data-appearance={appearance}
      data-has-icon={leadingIcon ? 'true' : undefined}
      className="dc-settings-select"
      onClick={() => {
        if (open) {
          closeMenu()
        } else {
          openMenu()
        }
      }}
      onKeyDown={handleKeyDown}
      style={style}
    >
      <span className="dc-settings-select__content">
        {leadingIcon && (
          <span className="dc-settings-select__icon" aria-hidden="true">{leadingIcon}</span>
        )}
        <span
          className={selectedOption || placeholder === undefined ? 'dc-settings-select__value' : 'dc-settings-select__value dc-settings-select__value--placeholder'}
          {...valueProps}
        >
          {selectedOption?.label ?? placeholder ?? value}
        </span>
      </span>
      <ChevronDown
        size={14}
        strokeWidth={1.8}
        className="dc-settings-select__chevron"
        aria-hidden="true"
      />
    </button>
  )

  const renderedTrigger = selectedOption?.tooltip
    ? (
        <ActionTooltip label={selectedOption.tooltip} placement="top" multiline>
          {trigger}
        </ActionTooltip>
      )
    : trigger

  return <>{renderedTrigger}{menu}</>
}

function isTrailingSettingsRow(trigger: HTMLElement): boolean {
  return trigger.closest('.dc-settings-row[data-orientation="inline"]') != null
}
