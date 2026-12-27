import { MainMenuRow, OptionRow, ellipsisStyle, submenuStyle, submenuWidth, type SecondaryMenu } from './ModelPickerMenu'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type MouseEvent as ReactMouseEvent
} from 'react'
import { createPortal } from 'react-dom'
import { Bot, ChevronDown, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useMenuAim } from '../../hooks/useMenuAim'
import type { InferenceSpeedWire, ModelCatalogItem, ReasoningEffortWire } from '../../stores/modelCatalogStore'
import { useComposerPreferencesStore } from '../../stores/composerPreferencesStore'
import { isReasoningEffortVisible } from '../../../shared/reasoningVisibility'
import { ActionTooltip } from '../ui/ActionTooltip'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { ProviderName } from '../ui/ProviderName'
import type { ShortcutSpec } from '../ui/shortcutKeys'
import {
  composerFooterControlBoxStyle,
} from './ComposerShell'
import { AnimatedEffortLabel } from './AnimatedEffortLabel'
import { EffortSlider } from './EffortSlider'
import { ComposerOverlapBand, useComposerOverlapBandHeight } from './useComposerOverlapBand'
import css from './ModelPicker.module.css'
import { ModelCatalogNotice } from './ModelCatalogNotice'
import { ConductorModelFeatureGuide } from '../featureGuides/ConductorModelFeatureGuide'
import { SubagentModelsFeatureGuide } from '../featureGuides/guides'
import { acceleratedSpeeds, effectiveSpeed } from './modelSpeed'
import { SpeedControl, SpeedFlyout, SpeedIcon, speedFlyoutStyle, useSpeedFlyoutController } from './ModelPickerSpeed'

const SUBAGENT_MODELS_GUIDE_STYLE: CSSProperties = { right: 'calc(100% + 12px)', bottom: 0 }

export type ReasoningQuickValue = 'default' | 'off' | ReasoningEffortWire

export interface ModelPickerProps {
  conductor?: boolean
  providerId?: string
  providerOptions?: Array<{ id: string; displayName: string; serviceName?: string }>
  modelName: string
  modelOptions: string[]
  modelCatalog?: ModelCatalogItem[]
  reasoningValue?: ReasoningQuickValue
  speedValue?: InferenceSpeedWire
  disabled?: boolean
  loading?: boolean
  unsupported?: boolean
  errorMessage?: string | null
  modelListReady?: boolean
  onChange?: (model: string) => void
  onProviderChange?: (providerId: string) => void
  onReasoningChange?: (value: ReasoningQuickValue) => void
  onSpeedChange?: (value: InferenceSpeedWire) => void
  onRetry?: () => void
  shortcut?: ShortcutSpec
  triggerStyle: CSSProperties
  allowDefaultModel?: boolean
  triggerVariant?: 'composer' | 'field'
  triggerId?: string
  triggerAriaLabel?: string
}

type EffectiveReasoningValue = Exclude<ReasoningQuickValue, 'default'>
type View = 'panel' | 'menu'

const MAIN_MENU_WIDTH = 282
const MAX_SUBMENU_HEIGHT = 320
const VIEWPORT_PADDING = 8
const MODEL_ROW = 1
const PROVIDER_ROW = 2

export function ModelPicker({
  conductor = false,
  providerId,
  providerOptions = [],
  modelName,
  modelOptions,
  modelCatalog = [],
  reasoningValue = 'off',
  speedValue = 'standard',
  disabled = false,
  loading = false,
  unsupported = false,
  errorMessage = null,
  modelListReady = false,
  onChange,
  onProviderChange,
  onReasoningChange,
  onSpeedChange,
  onRetry,
  shortcut,
  triggerStyle,
  allowDefaultModel = true,
  triggerVariant = 'composer',
  triggerId,
  triggerAriaLabel
}: ModelPickerProps): JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>('panel')
  const [secondary, setSecondary] = useState<SecondaryMenu | null>(null)
  const [secondaryTop, setSecondaryTop] = useState(6)
  const [secondaryOpensLeft, setSecondaryOpensLeft] = useState(false)
  const [speedFlyoutLeft, setSpeedFlyoutLeft] = useState(0)
  const [popupShiftX, setPopupShiftX] = useState(0)
  const [submenuShiftY, setSubmenuShiftY] = useState(0)
  const [submenuMaxHeight, setSubmenuMaxHeight] = useState(MAX_SUBMENU_HEIGHT)
  const [mainHighlight, setMainHighlight] = useState(0)
  const [submenuHighlight, setSubmenuHighlight] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const submenuRef = useRef<HTMLDivElement>(null)
  const {
    track: trackMenuAim,
    guard: guardMenuAim,
    cancel: cancelMenuAim
  } = useMenuAim({
    submenuRef,
    side: secondaryOpensLeft ? 'left' : 'right'
  })
  const menuId = useId()
  // The popup is portaled to document.body so the conversation column's
  // `overflow: hidden` cannot clip it; fixed offsets anchor it to the trigger.
  const [anchor, setAnchor] = useState<{ right: number; bottom: number } | null>(null)
  const overlapBandHeight = useComposerOverlapBandHeight(popupRef, open, wrapRef)

  const activeModel = modelCatalog.find((model) => model.id === modelName)
  const capability = activeModel?.reasoning ?? null
  const speedCapability = activeModel?.speed ?? null
  const advertisedSpeeds = acceleratedSpeeds(speedCapability)
  const speedVisible = advertisedSpeeds.length > 0
  const activeSpeed = effectiveSpeed(speedCapability, speedValue)
  const speedChoices: InferenceSpeedWire[] = ['standard', ...advertisedSpeeds]
  const providerVisible = Boolean(providerId && providerOptions.length > 0 && onProviderChange)
  const selectedProvider = providerOptions.find((provider) => provider.id === providerId)
  const effectiveReasoning: EffectiveReasoningValue = reasoningValue === 'default'
    ? capability?.defaultEffort ?? 'medium'
    : reasoningValue

  const modelChoices = useMemo(() => {
    const withDefault = allowDefaultModel
      ? ['Default', ...modelOptions.filter((option) => option !== 'Default')]
      : modelOptions.filter((option) => option !== 'Default')
    if (!modelName || modelName === 'Default' || withDefault.includes(modelName)) return withDefault
    if (modelListReady && modelOptions.length > 0) return withDefault
    return [modelName, ...withDefault]
  }, [allowDefaultModel, modelListReady, modelName, modelOptions])

  const visibleEfforts = useComposerPreferencesStore((state) => state.visibleReasoningEfforts)
  const { scaleStops, orbitStop } = useMemo(() => {
    const next: EffectiveReasoningValue[] = []
    if (capability?.supportsDisable) next.push('off')
    let persistentStop: { value: EffectiveReasoningValue; label: string } | null = null
    for (const option of capability?.supportedEfforts ?? []) {
      if (!isReasoningEffortVisible(option.effort, visibleEfforts, effectiveReasoning)) continue
      if (option.effort === 'persistent') {
        persistentStop = { value: 'persistent', label: reasoningValueLabel(t, 'persistent') }
      } else {
        next.push(option.effort)
      }
    }
    if (effectiveReasoning === 'persistent' && !persistentStop) {
      persistentStop = { value: 'persistent', label: reasoningValueLabel(t, 'persistent') }
    } else if (effectiveReasoning !== 'persistent' && !next.includes(effectiveReasoning)) {
      next.unshift(effectiveReasoning)
    }
    return {
      scaleStops: Array.from(new Set(next)).map((value) => ({ value, label: reasoningValueLabel(t, value) })),
      orbitStop: persistentStop
    }
  }, [capability, effectiveReasoning, t, visibleEfforts])
  const triggerEffortOptions = useMemo(
    () => (orbitStop ? [...scaleStops, orbitStop] : scaleStops),
    [orbitStop, scaleStops]
  )
  const isPersistentReasoning = capability !== null && effectiveReasoning === 'persistent'
  const isUltraReasoning = capability !== null && effectiveReasoning === 'ultra'

  const hasError = Boolean(errorMessage)
  const interactive = !disabled && !loading && (!unsupported || hasError)
  const tooltipLabel = t('composer.selectModelTitle')
  const disabledReason = loading
    ? t('composer.modelListLoading')
    : unsupported && !hasError
      ? t('composer.modelListUnsupportedTitle')
      : undefined

  const defaultSpeed = speedCapability?.defaultMode ?? 'standard'
  const effortDiffers = capability !== null && effectiveReasoning !== capability.defaultEffort
  const speedDiffers = speedVisible && speedValue !== defaultSpeed
  const differsFromDefaults = effortDiffers || speedDiffers

  useLayoutEffect(() => {
    if (!open) {
      setAnchor(null)
      return
    }
    const compute = (): void => {
      const rect = wrapRef.current?.getBoundingClientRect()
      if (!rect) return
      // Right-align the popup to the trigger and open upward (8px gap), anchored
      // from the viewport edges so `position: fixed` places it correctly.
      setAnchor({
        right: Math.max(VIEWPORT_PADDING, window.innerWidth - rect.right),
        bottom: Math.max(VIEWPORT_PADDING, window.innerHeight - rect.top + 8)
      })
    }
    compute()
    window.addEventListener('resize', compute)
    window.addEventListener('scroll', compute, true)
    return () => {
      window.removeEventListener('resize', compute)
      window.removeEventListener('scroll', compute, true)
    }
  }, [open])

  const showPanel = (): void => {
    cancelMenuAim()
    setSecondary(null)
    setPopupShiftX(0)
    setView('panel')
    requestAnimationFrame(() => popupRef.current?.querySelector<HTMLElement>('[data-panel-model]')?.focus())
  }

  const showMenu = (): void => {
    setMainHighlight(MODEL_ROW)
    setView('menu')
    requestAnimationFrame(() => {
      const rows = popupRef.current?.querySelectorAll<HTMLButtonElement>('[data-main-action]')
      rows?.[MODEL_ROW]?.focus()
    })
  }

  useEffect(() => {
    if (open) return
    setSecondary(null)
    setView('panel')
    setPopupShiftX(0)
    setSubmenuShiftY(0)
    setSubmenuMaxHeight(MAX_SUBMENU_HEIGHT)
    cancelMenuAim()
  }, [open, cancelMenuAim])

  useEffect(() => {
    if (!open) return

    const mainButtons = (): HTMLButtonElement[] =>
      Array.from(popupRef.current?.querySelectorAll<HTMLButtonElement>('[data-main-action]') ?? [])
        .filter((button) => !button.disabled)

    const submenuButtons = (): HTMLButtonElement[] =>
      Array.from(submenuRef.current?.querySelectorAll<HTMLButtonElement>('[data-submenu-option]') ?? [])
        .filter((button) => !button.disabled)

    const focusButton = (buttons: HTMLButtonElement[], index: number): void => {
      if (buttons.length === 0) return
      buttons[Math.max(0, Math.min(buttons.length - 1, index))]?.focus()
    }

    const closeSecondary = (): void => {
      cancelMenuAim()
      setSecondary(null)
      setPopupShiftX(0)
      requestAnimationFrame(() => {
        if (view === 'panel') popupRef.current?.querySelector<HTMLElement>('[data-submenu="speed"]')?.focus()
        else focusButton(mainButtons(), mainHighlight)
      })
    }

    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node
      // The portaled popup is not inside wrapRef, so both refs count as "inside".
      if (wrapRef.current?.contains(target) || popupRef.current?.contains(target)) return
      cancelMenuAim()
      setOpen(false)
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (secondary) {
          closeSecondary()
        } else if (view !== 'panel') {
          showPanel()
        } else {
          cancelMenuAim()
          setOpen(false)
        }
        return
      }

      if (secondary) {
        const buttons = submenuButtons()
        const current = Math.max(0, buttons.indexOf(document.activeElement as HTMLButtonElement))
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          const next = Math.min(buttons.length - 1, current + 1)
          setSubmenuHighlight(next)
          focusButton(buttons, next)
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          const next = Math.max(0, current - 1)
          setSubmenuHighlight(next)
          focusButton(buttons, next)
        } else if (event.key === 'Home') {
          event.preventDefault()
          setSubmenuHighlight(0)
          focusButton(buttons, 0)
        } else if (event.key === 'End') {
          event.preventDefault()
          setSubmenuHighlight(buttons.length - 1)
          focusButton(buttons, buttons.length - 1)
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault()
          closeSecondary()
        }
        return
      }

      if (view === 'panel') {
        // The scale and the panel's buttons answer their own keys; from the trigger an arrow steps in.
        if (!event.key.startsWith('Arrow') || popupRef.current?.contains(document.activeElement)) return
        event.preventDefault()
        const popup = popupRef.current
        ;(popup?.querySelector<HTMLElement>('input[type="range"]') ?? popup?.querySelector<HTMLElement>('[data-panel-model]'))?.focus()
        return
      }

      const buttons = mainButtons()
      const current = Math.max(0, buttons.indexOf(document.activeElement as HTMLButtonElement))
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        const next = Math.min(buttons.length - 1, current + 1)
        setMainHighlight(next)
        focusButton(buttons, next)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        const next = Math.max(0, current - 1)
        setMainHighlight(next)
        focusButton(buttons, next)
      } else if (event.key === 'Home') {
        event.preventDefault()
        setMainHighlight(0)
        focusButton(buttons, 0)
      } else if (event.key === 'End') {
        event.preventDefault()
        setMainHighlight(buttons.length - 1)
        focusButton(buttons, buttons.length - 1)
      } else if (event.key === 'ArrowRight') {
        const active = buttons[current]
        if (active?.dataset.submenu) {
          event.preventDefault()
          active.click()
          requestAnimationFrame(() => focusButton(submenuButtons(), 0))
        }
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        showPanel()
      }
    }

    document.addEventListener('mousedown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  })

  useLayoutEffect(() => {
    const popup = popupRef.current
    const submenu = submenuRef.current
    if (!open || !secondary || !popup || !submenu) {
      setSubmenuShiftY(0)
      setSubmenuMaxHeight(MAX_SUBMENU_HEIGHT)
      return
    }

    const measure = (): void => {
      const popupRect = popup.getBoundingClientRect()
      const submenuRect = submenu.getBoundingClientRect()
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight
      const viewportAvailableHeight = Math.max(1, Math.floor(viewportHeight - VIEWPORT_PADDING * 2))
      const nextMaxHeight = Math.min(MAX_SUBMENU_HEIGHT, viewportAvailableHeight)
      const naturalHeight = Math.max(submenu.scrollHeight, submenu.offsetHeight, submenuRect.height)
      const renderedHeight = Math.min(naturalHeight || nextMaxHeight, nextMaxHeight)
      const desiredViewportTop = popupRect.top + secondaryTop
      // Preserve row alignment when it fits. The composer card is intentionally not
      // a collision boundary; first shift within the viewport, then scroll only when
      // the submenu itself is taller than the available viewport.
      const nextViewportTop = Math.max(
        VIEWPORT_PADDING,
        Math.min(desiredViewportTop, viewportHeight - VIEWPORT_PADDING - renderedHeight)
      )
      const nextShiftY = Math.round(nextViewportTop - desiredViewportTop)

      setSubmenuShiftY((current) => (current === nextShiftY ? current : nextShiftY))
      setSubmenuMaxHeight((current) => (current === nextMaxHeight ? current : nextMaxHeight))
    }

    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(popup)
    observer?.observe(submenu)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [open, secondary, secondaryTop])

  useEffect(() => {
    if (!shortcut) return
    const handleShortcut = (event: KeyboardEvent): void => {
      const mod = event.ctrlKey || event.metaKey
      if (
        !mod ||
        !event.shiftKey ||
        event.altKey ||
        event.isComposing ||
        event.key.toLowerCase() !== 'm' ||
        !interactive
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      cancelMenuAim()
      setMainHighlight(0)
      setSecondary(null)
      setView('panel')
      setOpen(true)
    }

    window.addEventListener('keydown', handleShortcut, true)
    return () => window.removeEventListener('keydown', handleShortcut, true)
  }, [cancelMenuAim, interactive, shortcut])

  const openSecondary = (kind: SecondaryMenu, row: HTMLButtonElement): void => {
    const popupRect = popupRef.current?.getBoundingClientRect()
    if (kind === 'speed' && popupRect) {
      const rowRect = row.getBoundingClientRect()
      setSecondary(kind)
      setSecondaryTop(rowRect.top - popupRect.top - 4)
      setSpeedFlyoutLeft(rowRect.right - popupRect.left + 4)
      setSecondaryOpensLeft(false)
      setSubmenuHighlight(0)
      return
    }
    const secondaryWidth = submenuWidth(kind)
    let shouldOpenLeft = false
    let nextShiftX = 0
    if (popupRect) {
      const baseLeft = popupRect.left - popupShiftX
      const baseRight = popupRect.right - popupShiftX
      const leftSpace = baseLeft - 12
      const rightSpace = window.innerWidth - 12 - baseRight
      if (rightSpace >= secondaryWidth - 1) {
        shouldOpenLeft = false
      } else if (leftSpace >= secondaryWidth - 1) {
        shouldOpenLeft = true
      } else if (leftSpace >= rightSpace) {
        shouldOpenLeft = true
        nextShiftX = 12 - (baseLeft - secondaryWidth + 1)
      } else {
        shouldOpenLeft = false
        nextShiftX = window.innerWidth - 12 - (baseRight + secondaryWidth - 1)
      }
    }
    setSecondary(kind)
    setSecondaryTop(Math.max(6, row.offsetTop - 6))
    setSecondaryOpensLeft(shouldOpenLeft)
    setPopupShiftX(nextShiftX)
    setSubmenuHighlight(0)
  }

  const handleSecondaryPointer = (
    kind: SecondaryMenu,
    index: number,
    event: ReactMouseEvent<HTMLButtonElement>
  ): void => {
    if (secondary === kind) {
      trackMenuAim(event)
      setMainHighlight(index)
      return
    }

    const row = event.currentTarget
    if (secondary) {
      guardMenuAim(event, () => {
        setMainHighlight(index)
        openSecondary(kind, row)
      })
      return
    }

    cancelMenuAim()
    setMainHighlight(index)
    openSecondary(kind, row)
    trackMenuAim(event)
  }

  const handlePlainRowPointer = (index: number, event: ReactMouseEvent<HTMLElement>): void => {
    if (secondary) {
      guardMenuAim(event, () => {
        setMainHighlight(index)
        setSecondary(null)
        setPopupShiftX(0)
      })
      return
    }

    cancelMenuAim()
    setMainHighlight(index)
    setSecondary(null)
    setPopupShiftX(0)
  }

  const closeSpeedFlyout = useCallback((): void => {
    setSecondary(null)
    setPopupShiftX(0)
  }, [])

  const openSpeedFlyoutFromHover = (button: HTMLButtonElement, point: { clientX: number; clientY: number }): void => {
    openSecondary('speed', button)
    setSubmenuHighlight(Math.max(0, speedChoices.indexOf(activeSpeed)))
    trackMenuAim(point)
  }

  const openSpeedFlyoutImmediate = (button: HTMLButtonElement): void => {
    openSecondary('speed', button)
    const selected = Math.max(0, speedChoices.indexOf(activeSpeed))
    setSubmenuHighlight(selected)
    requestAnimationFrame(() => {
      submenuRef.current?.querySelectorAll<HTMLButtonElement>('[data-submenu-option]')[selected]?.focus()
    })
  }

  const speedFlyout = useSpeedFlyoutController({
    active: open && view === 'panel' && advertisedSpeeds.includes('ultrafast'),
    flyoutOpen: secondary === 'speed',
    popupRef,
    submenuRef,
    trackMenuAim,
    guardMenuAim,
    cancelMenuAim,
    onOpenFromHover: openSpeedFlyoutFromHover,
    onOpenImmediate: openSpeedFlyoutImmediate,
    onClose: closeSpeedFlyout
  })

  const closePicker = (): void => {
    cancelMenuAim()
    setSecondary(null)
    setPopupShiftX(0)
    setOpen(false)
  }

  const selectModel = (nextModel: string): void => {
    onChange?.(nextModel)
    closePicker()
  }

  const resetDefaults = (): void => {
    if (effortDiffers && capability) onReasoningChange?.(capability.defaultEffort)
    if (speedDiffers) onSpeedChange?.(defaultSpeed)
  }

  const labelFor = (model: string): string => model === 'Default'
    ? t('composer.defaultModel')
    : modelCatalog.find((item) => item.id === model)?.displayName ?? model
  const modelLabel = labelFor(modelName)
  const reasoningDisplayLabel = reasoningValueLabel(t, effectiveReasoning)

  return (
    <div
      ref={wrapRef}
      data-composer-overlay-open={open ? 'true' : 'false'}
      style={{
        ...composerFooterControlBoxStyle,
        position: 'relative',
        minWidth: 0,
        width: triggerVariant === 'field' ? '100%' : undefined,
        height: triggerVariant === 'field' ? 'calc(var(--button-height) - 2px)' : undefined,
        display: triggerVariant === 'field' ? 'flex' : undefined
      }}
    >
      <ActionTooltip
        label={tooltipLabel}
        shortcut={shortcut}
        disabledReason={disabledReason}
        placement="top"
        wrapperStyle={{
          minWidth: 0,
          width: triggerVariant === 'field' ? '100%' : undefined,
          display: triggerVariant === 'field' ? 'flex' : undefined,
          flex: triggerVariant === 'field' ? '1 1 auto' : undefined
        }}
      >
        <button
          id={triggerId}
          type="button"
          value={modelName}
          aria-label={triggerAriaLabel ?? tooltipLabel}
          aria-haspopup={interactive ? 'dialog' : undefined}
          aria-expanded={interactive ? open : undefined}
          aria-controls={interactive && open ? menuId : undefined}
          disabled={!interactive}
          className="dc-composer-pill"
          onClick={() => {
            if (!interactive) return
            if (open) closePicker()
            else {
              setMainHighlight(0)
              setSecondary(null)
              setView('panel')
              setOpen(true)
            }
          }}
          style={{
            ...triggerStyle,
            cursor: interactive ? 'var(--cursor-interaction)' : 'default'
          }}
        >
          <Bot className={css.compactIcon} size={14} aria-hidden />
          {loading ? (
            <span className={css.loadingLabel} style={ellipsisStyle}>{t('composer.modelListLoading')}</span>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minWidth: 0, whiteSpace: 'nowrap' }}>
              {activeSpeed !== 'standard' && (
                <SpeedIcon
                  speed={activeSpeed}
                  active
                  className={css.speedIcon}
                  size={12}
                  strokeWidth={2.4}
                  style={{
                    flexShrink: 0,
                    color: disabled && triggerVariant === 'composer' ? 'var(--composer-footer-muted)' : 'var(--composer-footer-highlight)'
                  }}
                />
              )}
              <span
                className={css.modelLabel}
                style={{
                  ...ellipsisStyle,
                  color: disabled && triggerVariant === 'composer' ? 'var(--composer-footer-muted)' : 'var(--composer-footer-highlight)'
                }}
              >
                {modelLabel}
              </span>
              <AnimatedEffortLabel
                effortKey={effectiveReasoning}
                label={reasoningDisplayLabel}
                options={triggerEffortOptions}
                className={css.reasoningLabel}
                muted={disabled && triggerVariant === 'composer'}
                style={{
                  fontWeight: 'var(--type-ui-weight)'
                }}
              />
            </span>
          )}
          {triggerVariant === 'field' && (
            <ChevronDown
              aria-hidden
              size={13}
              strokeWidth={1.8}
              style={{
                flexShrink: 0,
                color: 'var(--composer-footer-muted)'
              }}
            />
          )}
        </button>
      </ActionTooltip>

      {open && createPortal(
        <div
          ref={popupRef}
          id={menuId}
          role="dialog"
          aria-label={tooltipLabel}
          style={{
            position: 'fixed',
            right: `${anchor?.right ?? 0}px`,
            bottom: `${anchor?.bottom ?? 0}px`,
            // Hidden until the trigger is measured to avoid a first-frame flash
            // at the wrong position.
            visibility: anchor ? 'visible' : 'hidden',
            zIndex: 1100,
            width: `${MAIN_MENU_WIDTH}px`,
            padding: '6px',
            border: 'none',
            borderRadius: '12px',
            overflow: 'visible',
            background: 'var(--menu-surface)',
            boxShadow: 'var(--menu-shadow)',
            transform: popupShiftX === 0 ? undefined : `translateX(${popupShiftX}px)`
          }}
        >
          <ComposerOverlapBand height={overlapBandHeight} />
          {conductor ? (
            anchor && !secondary && (
              <ConductorModelFeatureGuide
                right={anchor.right}
                menuWidth={MAIN_MENU_WIDTH}
                onOpenSettings={() => setOpen(false)}
              />
            )
          ) : <SubagentModelsFeatureGuide style={SUBAGENT_MODELS_GUIDE_STYLE} />}
          <ModelCatalogNotice providerId={providerId} />
          {errorMessage && (
            <div
              role="status"
              aria-live="polite"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '3px',
                marginBottom: '5px',
                padding: '8px 9px',
                borderRadius: '8px',
                background: 'color-mix(in srgb, var(--error) 8%, transparent)',
                color: 'var(--error)',
                fontSize: '11px',
                lineHeight: 1.35
              }}
            >
              <strong>{t('composer.modelListError')}</strong>
              <span style={{ color: 'var(--text-secondary)' }}>{errorMessage}</span>
              {onRetry && (
                <Button
                  size="sm"
                  style={{ alignSelf: 'flex-start', marginTop: '4px' }}
                  onClick={(event) => {
                    event.stopPropagation()
                    onRetry()
                  }}
                >
                  {t('composer.modelListRetry')}
                </Button>
              )}
            </div>
          )}

          <div hidden={view !== 'panel'} inert={view !== 'panel'}>
            <div
              className="model-picker-panel"
              onMouseMove={speedFlyout.onPanelMouseMove}
              onMouseLeave={speedFlyout.onPanelMouseLeave}
            >
              <div
                className="model-picker-head"
                data-persistent={isPersistentReasoning || undefined}
                data-highlighted={isUltraReasoning || undefined}
              >
                {speedVisible ? (
                  <SpeedControl
                    advertised={advertisedSpeeds}
                    active={activeSpeed}
                    flyoutOpen={secondary === 'speed'}
                    onChange={(speed) => onSpeedChange?.(speed)}
                    controller={speedFlyout}
                  />
                ) : (
                  <span className="model-picker-slot" />
                )}
                <button
                  type="button"
                  className={`model-picker-title${capability ? '' : ' model-picker-title--model'}`}
                  data-panel-model
                  aria-haspopup="menu"
                  onClick={showMenu}
                >
                  {capability && (
                    <span
                      className="model-picker-effort"
                      data-persistent={isPersistentReasoning || undefined}
                      data-highlighted={isUltraReasoning || undefined}
                    >
                      {reasoningDisplayLabel}
                    </span>
                  )}
                  <span className="model-picker-model">
                    <span>{modelLabel}</span>
                    <ChevronRight aria-hidden size={14} strokeWidth={1.8} />
                  </span>
                </button>
                {differsFromDefaults ? (
                  <IconButton
                    size={32}
                    label={t('composer.reasoning.resetToDefault')}
                    tooltipLabel={t('composer.reasoning.resetToDefault')}
                    tooltipPlacement="top"
                    onClick={resetDefaults}
                    icon={<RotateCcw aria-hidden size={16} />}
                  />
                ) : (
                  <span className="model-picker-slot" />
                )}
              </div>
              {capability && (
                <EffortSlider
                  active={view === 'panel'}
                  stops={scaleStops}
                  orbitStop={orbitStop}
                  value={effectiveReasoning}
                  ariaLabel={t('composer.reasoning.heading')}
                  fast={activeSpeed !== 'standard'}
                  highlighted={isUltraReasoning}
                  onChange={(value) => onReasoningChange?.(value)}
                />
              )}
            </div>
          </div>
          {view === 'panel' && secondary === 'speed' && (
            <SpeedFlyout
              ref={submenuRef}
              style={speedFlyoutStyle(secondaryTop + submenuShiftY, speedFlyoutLeft, submenuMaxHeight)}
              choices={speedChoices}
              active={activeSpeed}
              highlight={submenuHighlight}
              onPointer={cancelMenuAim}
              onMouseLeave={speedFlyout.onFlyoutMouseLeave}
              onHighlight={setSubmenuHighlight}
              onSelect={(speed) => {
                onSpeedChange?.(speed)
                closeSpeedFlyout()
                requestAnimationFrame(() => popupRef.current?.querySelector<HTMLElement>('[data-submenu="speed"]')?.focus())
              }}
            />
          )}
          {view === 'menu' && (
            <div role="menu" aria-label={t('composer.modelHeading')}>
              <button
                type="button"
                role="menuitem"
                data-main-action
                className="model-picker-back"
                data-highlighted={mainHighlight === 0 ? 'true' : undefined}
                onMouseEnter={(event) => handlePlainRowPointer(0, event)}
                onMouseMove={(event) => handlePlainRowPointer(0, event)}
                onClick={showPanel}
              >
                <ChevronLeft aria-hidden size={15} strokeWidth={1.7} />
                {t('composer.modelMenu.back')}
              </button>

              <MainMenuRow
                label={t('composer.modelHeading')}
                value={modelLabel}
                highlighted={mainHighlight === MODEL_ROW || secondary === 'model'}
                submenu="model"
                onHover={(event) => handleSecondaryPointer('model', MODEL_ROW, event)}
                onClick={(event) => {
                  cancelMenuAim()
                  setMainHighlight(MODEL_ROW)
                  openSecondary('model', event.currentTarget)
                }}
              />

              {providerVisible && (
                <MainMenuRow
                  label={t('composer.providerHeading')}
                  value={selectedProvider
                    ? <ProviderName name={selectedProvider.displayName} serviceName={selectedProvider.serviceName} dimmed />
                    : providerId ?? ''}
                  highlighted={mainHighlight === PROVIDER_ROW || secondary === 'provider'}
                  submenu="provider"
                  onHover={(event) => handleSecondaryPointer('provider', PROVIDER_ROW, event)}
                  onClick={(event) => {
                    cancelMenuAim()
                    setMainHighlight(PROVIDER_ROW)
                    openSecondary('provider', event.currentTarget)
                  }}
                />
              )}
              {secondary && (
                <div
                  ref={submenuRef}
                  role="listbox"
                  aria-label={secondary === 'provider' ? t('composer.providerHeading') : t('composer.modelHeading')}
                  style={submenuStyle(secondary, secondaryTop + submenuShiftY, secondaryOpensLeft, submenuMaxHeight)}
                  onMouseEnter={cancelMenuAim}
                  onMouseMove={cancelMenuAim}
                >
                  {secondary === 'provider'
                    ? providerOptions.map((provider, index) => (
                        <OptionRow
                          key={provider.id}
                          selected={provider.id === providerId}
                          highlighted={submenuHighlight === index}
                          label={<ProviderName name={provider.displayName} serviceName={provider.serviceName} dimmed />}
                          description={provider.serviceName || provider.id === provider.displayName ? undefined : provider.id}
                          onHover={() => setSubmenuHighlight(index)}
                          onSelect={() => {
                            onProviderChange?.(provider.id)
                            closePicker()
                          }}
                        />
                      ))
                    : modelChoices.map((model, index) => (
                        <OptionRow
                          key={model}
                          selected={model === modelName || (model === 'Default' && modelName === 'Default')}
                          highlighted={submenuHighlight === index}
                          label={labelFor(model)}
                          onHover={() => setSubmenuHighlight(index)}
                          onSelect={() => selectModel(model)}
                        />
                      ))}
                </div>
              )}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  )
}

function reasoningValueLabel(t: ReturnType<typeof useT>, value: EffectiveReasoningValue): string {
  switch (value) {
    case 'off': return t('composer.reasoning.off')
    case 'low': return t('composer.reasoning.low')
    case 'medium': return t('composer.reasoning.medium')
    case 'high': return t('composer.reasoning.high')
    case 'extraHigh': return t('composer.reasoning.extraHigh')
    case 'max': return t('composer.reasoning.max')
    case 'ultra': return t('composer.reasoning.ultra')
    case 'persistent': return t('composer.reasoning.persistent')
  }
}
