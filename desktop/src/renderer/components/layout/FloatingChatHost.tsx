import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from 'react'
import {
  ChevronDown,
  MessageSquare,
  Minus
} from 'lucide-react'
import { useOptionalT } from '../../contexts/LocaleContext'
import { FloatingChatContext, type FloatingChatContextValue } from '../../contexts/FloatingChatContext'
import { ConversationTargetWidthContext } from '../../contexts/ConversationLayoutContext'
import { selectLatestCreatePlanTurnId, useConversationStore } from '../../stores/conversationStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import {
  useFloatingChatStore,
  type FloatingChatPresentation,
  type FloatingDockPosition
} from '../../stores/floatingChatStore'
import { useThreadStore } from '../../stores/threadStore'
import { useUIStore } from '../../stores/uiStore'
import {
  clampFloatingSize,
  coerceMinimizedCorner,
  extractLatestAssistantPreview,
  FLOATING_BUBBLE_SIZE,
  FLOATING_DEFAULT_COMPACT_WIDTH,
  FLOATING_DEFAULT_EXPANDED_SIZE,
  FLOATING_DETAIL_HEADER_SAFE_TOP,
  FLOATING_EDGE_INSET,
  isLeftDock,
  isTopDock,
  resolveFloatingDropTarget,
  type FloatingDropTarget,
  type FloatingPoint
} from './floatingChatGeometry'
import { Spinner } from '../ui/Spinner'
import { FloatingChatDropLayer, FloatingChatToast } from './FloatingChatOverlays'

export const BROWSER_GUEST_POINTER_DOWN_EVENT = 'dotcraft:browser-guest-pointer-down'

type ResizeEdge = 'left' | 'right' | 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

interface FloatingChatHostProps {
  active: boolean
  fullView: boolean
  viewportWidth: number
  viewportHeight: number
  normalTargetWidth: number
  conversationMinWidth: number
  onExitFullView: () => void
  children: ReactNode
}

const NORMAL_INNER_STYLE: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden'
}

const HEADER_HEIGHT = 40
const INLINE_COMPOSER_HEIGHT = 52
const HOVER_REVEAL_DELAY_MS = 360
const HOVER_HIDE_DELAY_MS = 260
const EMPTY_TURNS: readonly import('../../types/conversation').ConversationTurn[] = []

function isIgnoredOutsideTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest(
    '[role="menu"], [role="listbox"], [role="dialog"], [data-floating-chat-ignore-outside]'
  ) != null
}

function dockAnchorStyle(dock: FloatingDockPosition): CSSProperties {
  const topEdge = `${FLOATING_DETAIL_HEADER_SAFE_TOP + FLOATING_EDGE_INSET}px`
  const inset = `${FLOATING_EDGE_INSET}px`
  switch (dock) {
    case 'bottom-left':
      return { left: inset, bottom: inset, right: 'auto', top: 'auto' }
    case 'bottom-center':
      return { left: '50%', bottom: inset, right: 'auto', top: 'auto' }
    case 'top-left':
      return { left: inset, top: topEdge, right: 'auto', bottom: 'auto' }
    case 'top-right':
      return { right: inset, top: topEdge, left: 'auto', bottom: 'auto' }
    case 'bottom-right':
    default:
      return { right: inset, bottom: inset, left: 'auto', top: 'auto' }
  }
}

function dockCornerOrigin(dock: FloatingDockPosition): string {
  if (dock === 'bottom-center') return '50% 100%'
  const horizontal = isLeftDock(dock) ? '0%' : '100%'
  const vertical = isTopDock(dock) ? '0%' : '100%'
  return `${horizontal} ${vertical}`
}

function minimizedBubbleAnchor(dock: FloatingDockPosition): CSSProperties {
  const corner = coerceMinimizedCorner(dock)
  return {
    ...(isLeftDock(corner) ? { left: 0 } : { right: 0 }),
    ...(isTopDock(corner) ? { top: 0 } : { bottom: 0 }),
    width: `${FLOATING_BUBBLE_SIZE}px`,
    height: `${FLOATING_BUBBLE_SIZE}px`
  }
}

export function FloatingChatHost({
  active,
  fullView,
  viewportWidth,
  viewportHeight,
  normalTargetWidth,
  conversationMinWidth,
  onExitFullView,
  children
}: FloatingChatHostProps): JSX.Element {
  const t = useOptionalT()
  const activeThreadId = useThreadStore((s) => s.activeThreadId)
  const activeThread = useThreadStore((s) => (s.activeThread?.id === s.activeThreadId ? s.activeThread : null))
  const conversationReady = useConversationStore.useThreadId() === activeThreadId
  const turns = useConversationStore((s) => (conversationReady ? s.turns : EMPTY_TURNS))
  const turnStatus = useConversationStore((s) => (conversationReady ? s.turnStatus : 'idle'))
  const threadMode = useConversationStore((s) => (conversationReady ? s.threadMode : 'agent'))
  const pendingApproval = useConversationStore((s) => (conversationReady ? s.pendingApproval : null))
  const genericApproval = useConversationStore((s) => (conversationReady ? s.genericApproval : null))
  const pendingUserInput = useConversationStore((s) => (conversationReady ? s.pendingUserInput : null))
  const latestCreatePlanTurnId = useConversationStore(selectLatestCreatePlanTurnId)
  const plan = useConversationStore((s) => s.plan)
  const planApprovalDismissed = useUIStore((s) => s.planApprovalDismissed)

  const presentation = useFloatingChatStore((s) => s.presentation)
  const minimized = useFloatingChatStore((s) => s.minimized)
  const dockPosition = useFloatingChatStore((s) => s.dockPosition)
  const storedExpandedSize = useFloatingChatStore((s) => s.expandedSize)
  const storedCompactWidth = useFloatingChatStore((s) => s.compactWidth)
  const unread = useFloatingChatStore((s) => (activeThreadId ? s.unreadByThread[activeThreadId] === true : false))
  const dismissedPreviewKey = useFloatingChatStore((s) => s.dismissedPreviewKey)

  const setPresentation = useFloatingChatStore((s) => s.setPresentation)
  const setMinimized = useFloatingChatStore((s) => s.setMinimized)
  const setDockPosition = useFloatingChatStore((s) => s.setDockPosition)
  const setExpandedSize = useFloatingChatStore((s) => s.setExpandedSize)
  const setCompactWidth = useFloatingChatStore((s) => s.setCompactWidth)
  const resetLayout = useFloatingChatStore((s) => s.resetLayout)
  const markUnread = useFloatingChatStore((s) => s.markUnread)
  const markRead = useFloatingChatStore((s) => s.markRead)
  const dismissPreview = useFloatingChatStore((s) => s.dismissPreview)

  const showPlanApproval =
    pendingUserInput == null
    && threadMode === 'plan'
    && turnStatus === 'idle'
    && pendingApproval == null
    && genericApproval == null
    && latestCreatePlanTurnId != null
    && plan != null
    && planApprovalDismissed[latestCreatePlanTurnId] !== true

  const forceExpanded = pendingApproval != null || genericApproval != null || pendingUserInput != null || showPlanApproval
  const working = turnStatus === 'running'
  const effectiveMinimized = minimized && !forceExpanded
  const effectivePresentation: FloatingChatPresentation = forceExpanded ? 'expanded' : presentation
  const isCompact = active && effectivePresentation === 'compact' && !effectiveMinimized

  const [hovered, setHovered] = useState(false)
  const [focusedWithin, setFocusedWithin] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [isResizing, setIsResizing] = useState(false)
  const [dragOffset, setDragOffset] = useState<FloatingPoint>({ x: 0, y: 0 })
  const [activeDropTarget, setActiveDropTarget] = useState<FloatingDropTarget | null>(null)
  const [approachingMinimize, setApproachingMinimize] = useState(false)

  const frameRef = useRef<HTMLDivElement>(null)
  const hoverTimerRef = useRef<number | null>(null)
  const dragMovedRef = useRef(false)
  const prevTurnStatusRef = useRef(turnStatus)

  const latestAssistant = useMemo(() => extractLatestAssistantPreview(turns), [turns])
  const threadTitle = activeThread?.displayName?.trim() || t('floatingChat.defaultTitle')
  const headerRevealed = !isCompact || hovered || focusedWithin || working || unread || isDragging
  const hasCompactPreview = isCompact && !working && unread && latestAssistant != null
  const hasContentAboveComposer = headerRevealed || hasCompactPreview || !isCompact

  useEffect(() => {
    const prev = prevTurnStatusRef.current
    prevTurnStatusRef.current = turnStatus
    if (!active || !activeThreadId) return
    if (prev === 'running' && turnStatus !== 'running' && (effectiveMinimized || isCompact)) {
      markUnread(activeThreadId)
    }
  }, [active, activeThreadId, turnStatus, effectiveMinimized, isCompact, markUnread])

  useEffect(() => {
    if (active && activeThreadId && !effectiveMinimized && !isCompact && unread) {
      markRead(activeThreadId)
    }
  }, [active, activeThreadId, effectiveMinimized, isCompact, unread, markRead])

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current != null) window.clearTimeout(hoverTimerRef.current)
    }
  }, [])

  const previewKey = working
    ? `working:${activeThreadId ?? ''}`
    : latestAssistant
      ? `reply:${activeThreadId ?? ''}:${latestAssistant.turnId}`
      : null

  const showFloatingToast =
    active
    && effectiveMinimized
    && previewKey != null
    && dismissedPreviewKey !== previewKey
    && (working || unread)

  useEffect(() => {
    if (!showFloatingToast || working || !previewKey) return
    const timer = window.setTimeout(() => {
      dismissPreview(previewKey)
    }, 10_000)
    return () => window.clearTimeout(timer)
  }, [showFloatingToast, working, previewKey, dismissPreview])

  const openExpanded = useCallback(() => {
    setMinimized(false)
    setPresentation('expanded')
    if (activeThreadId) markRead(activeThreadId)
    if (previewKey) dismissPreview(previewKey)
  }, [setMinimized, setPresentation, activeThreadId, markRead, previewKey, dismissPreview])

  const collapseToCompact = useCallback(() => {
    if (forceExpanded) return
    setMinimized(false)
    setPresentation('compact')
  }, [forceExpanded, setMinimized, setPresentation])

  const handleMinimize = useCallback(() => {
    if (forceExpanded) return
    setHovered(false)
    setFocusedWithin(false)
    setMinimized(true)
  }, [forceExpanded, setMinimized])

  useEffect(() => {
    if (!active) return

    const collapseIfExpanded = (): void => {
      if (!effectiveMinimized && !isCompact && !forceExpanded) {
        setPresentation('compact')
      }
    }

    const onPointerDown = (event: PointerEvent): void => {
      if (effectiveMinimized || isCompact || forceExpanded) return
      const frame = frameRef.current
      if (!frame) return
      if (event.target instanceof Node && frame.contains(event.target)) return
      if (isIgnoredOutsideTarget(event.target)) return
      setPresentation('compact')
    }

    const onWindowBlur = (): void => {
      window.queueMicrotask(() => {
        if (document.activeElement?.matches('iframe, webview')) {
          collapseIfExpanded()
        }
      })
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (effectiveMinimized && showFloatingToast && previewKey) {
        event.preventDefault()
        dismissPreview(previewKey)
        return
      }
      if (!effectiveMinimized && !isCompact && !forceExpanded) {
        event.preventDefault()
        setPresentation('compact')
      }
    }

    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener(BROWSER_GUEST_POINTER_DOWN_EVENT, collapseIfExpanded)
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener(BROWSER_GUEST_POINTER_DOWN_EVENT, collapseIfExpanded)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [
    active,
    effectiveMinimized,
    isCompact,
    forceExpanded,
    showFloatingToast,
    previewKey,
    setPresentation,
    dismissPreview
  ])

  const viewport = useMemo(
    () => ({ width: Math.max(400, viewportWidth), height: Math.max(360, viewportHeight) }),
    [viewportWidth, viewportHeight]
  )

  const usableHeight = Math.max(240, viewport.height - FLOATING_DETAIL_HEADER_SAFE_TOP - FLOATING_EDGE_INSET * 2)
  const activeDock: FloatingDockPosition = effectiveMinimized ? coerceMinimizedCorner(dockPosition) : dockPosition

  const requestedSize = isCompact
    ? { width: storedCompactWidth ?? FLOATING_DEFAULT_COMPACT_WIDTH, height: INLINE_COMPOSER_HEIGHT + HEADER_HEIGHT }
    : (storedExpandedSize ?? FLOATING_DEFAULT_EXPANDED_SIZE)

  const clampedSize = useMemo(
    () => clampFloatingSize(requestedSize, viewport, activeDock, isCompact, INLINE_COMPOSER_HEIGHT + HEADER_HEIGHT),
    [requestedSize, viewport, activeDock, isCompact]
  )

  const expandedStreamHeight = Math.max(180, clampedSize.height - HEADER_HEIGHT - INLINE_COMPOSER_HEIGHT)

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!active || event.button !== 0) return
      const target = event.target as HTMLElement
      if (target.closest('button, textarea, input, [contenteditable="true"], [data-no-drag]')) return

      const hostRect = frameRef.current?.parentElement?.getBoundingClientRect()
      if (!hostRect) return

      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      const startX = event.clientX
      const startY = event.clientY
      dragMovedRef.current = false
      setIsDragging(true)
      setDragOffset({ x: 0, y: 0 })

      const onMove = (moveEvent: PointerEvent): void => {
        const dx = moveEvent.clientX - startX
        const dy = moveEvent.clientY - startY
        if (Math.hypot(dx, dy) > 4) dragMovedRef.current = true
        setDragOffset({ x: dx, y: dy })

        const localPoint: FloatingPoint = {
          x: moveEvent.clientX - hostRect.left,
          y: moveEvent.clientY - hostRect.top
        }
        const resolved = resolveFloatingDropTarget(localPoint, viewport, effectiveMinimized)
        setActiveDropTarget(resolved.target)
        setApproachingMinimize(resolved.shouldMinimize && !forceExpanded)
      }

      const finish = (endEvent: PointerEvent): void => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)

        const didMove = dragMovedRef.current
        const localPoint: FloatingPoint = {
          x: endEvent.clientX - hostRect.left,
          y: endEvent.clientY - hostRect.top
        }

        setIsDragging(false)
        setDragOffset({ x: 0, y: 0 })
        setActiveDropTarget(null)
        setApproachingMinimize(false)

        if (!didMove) return
        const resolved = resolveFloatingDropTarget(localPoint, viewport, effectiveMinimized)
        if (resolved.isRightPane) {
          onExitFullView()
          return
        }
        if (resolved.shouldMinimize && !forceExpanded) {
          setDockPosition(resolved.dock)
          setMinimized(true)
          return
        }
        setDockPosition(resolved.dock)
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', finish)
    },
    [active, viewport, effectiveMinimized, forceExpanded, onExitFullView, setDockPosition, setMinimized]
  )

  const startResize = useCallback(
    (edge: ResizeEdge, event: ReactPointerEvent<HTMLDivElement>) => {
      if (!active || event.button !== 0 || effectiveMinimized) return
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.setPointerCapture?.(event.pointerId)

      const startX = event.clientX
      const startY = event.clientY
      const initialWidth = clampedSize.width
      const initialHeight = clampedSize.height
      const fromCenter = activeDock === 'bottom-center'
      setIsResizing(true)

      const onMove = (moveEvent: PointerEvent): void => {
        const dx = moveEvent.clientX - startX
        const dy = moveEvent.clientY - startY
        let nextWidth = initialWidth
        let nextHeight = initialHeight

        if (edge.includes('left')) nextWidth = initialWidth - dx * (fromCenter ? 2 : 1)
        else if (edge.includes('right')) nextWidth = initialWidth + dx * (fromCenter ? 2 : 1)

        if (edge.includes('top')) nextHeight = initialHeight - dy
        else if (edge.includes('bottom')) nextHeight = initialHeight + dy

        const next = clampFloatingSize(
          { width: nextWidth, height: nextHeight },
          viewport,
          activeDock,
          isCompact,
          INLINE_COMPOSER_HEIGHT + HEADER_HEIGHT
        )
        if (isCompact) setCompactWidth(next.width)
        else setExpandedSize(next)
      }

      const finish = (): void => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)
        setIsResizing(false)
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', finish)
    },
    [active, effectiveMinimized, clampedSize, activeDock, viewport, isCompact, setCompactWidth, setExpandedSize]
  )

  const handlePointerEnter = (): void => {
    if (!active) return
    if (hoverTimerRef.current != null) window.clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = window.setTimeout(() => setHovered(true), HOVER_REVEAL_DELAY_MS)
  }

  const handlePointerLeave = (): void => {
    if (!active) return
    if (hoverTimerRef.current != null) window.clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = window.setTimeout(() => setHovered(false), HOVER_HIDE_DELAY_MS)
  }

  const contextValue = useMemo<FloatingChatContextValue>(() => ({
    active,
    isCompact,
    isMinimized: effectiveMinimized,
    forceExpanded,
    working,
    unread,
    latestPreview: latestAssistant?.text ?? null,
    expand: openExpanded
  }), [active, isCompact, effectiveMinimized, forceExpanded, working, unread, latestAssistant?.text, openExpanded])

  const topDocked = isTopDock(activeDock)
  const leftDocked = isLeftDock(activeDock)
  const verticalResizeEdge: 'top' | 'bottom' = topDocked ? 'bottom' : 'top'
  const canResizeLeft = activeDock !== 'bottom-left' && activeDock !== 'top-left'
  const canResizeRight = activeDock !== 'bottom-right' && activeDock !== 'top-right'

  const normalColumnStyle: CSSProperties = {
    flex: 1,
    minWidth: fullView ? '0px' : `${conversationMinWidth}px`,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    background: 'transparent'
  }

  const frameTransform = activeDock === 'bottom-center'
    ? `translate3d(calc(-50% + ${dragOffset.x}px), ${dragOffset.y}px, 0) scale(${approachingMinimize ? 0.94 : 1})`
    : (dragOffset.x !== 0 || dragOffset.y !== 0 || approachingMinimize)
      ? `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(${approachingMinimize ? 0.94 : 1})`
      : 'none'

  const floatingFrameStyle: CSSProperties = {
    ...dockAnchorStyle(activeDock),
    width: `${clampedSize.width}px`,
    maxHeight: `${usableHeight}px`,
    transform: frameTransform,
    ['--dc-fc-stream-height' as string]: `${expandedStreamHeight}px`,
    ['--dc-fc-usable-height' as string]: `${usableHeight}px`
  }

  const surfaceStyle: CSSProperties = active
    ? {
        transformOrigin: dockCornerOrigin(activeDock),
        transform: effectiveMinimized ? 'scale(0.24)' : 'scale(1)',
        opacity: effectiveMinimized ? 0 : 1,
        pointerEvents: effectiveMinimized ? 'none' : 'auto'
      }
    : NORMAL_INNER_STYLE

  const toastStyle: CSSProperties = {
    width: 'min(320px, calc(100% - 32px))',
    ...(leftDocked
      ? { left: `${FLOATING_EDGE_INSET}px` }
      : { right: `${FLOATING_EDGE_INSET}px` }),
    ...(topDocked
      ? { top: `${FLOATING_DETAIL_HEADER_SAFE_TOP + FLOATING_EDGE_INSET + FLOATING_BUBBLE_SIZE + 10}px` }
      : { bottom: `${FLOATING_EDGE_INSET + FLOATING_BUBBLE_SIZE + 10}px` })
  }

  return (
    <FloatingChatContext.Provider value={contextValue}>
      {active && isDragging && (
        <FloatingChatDropLayer activeDropTarget={activeDropTarget} minimized={effectiveMinimized} />
      )}

      {active && (
        <FloatingChatToast
          open={showFloatingToast}
          topDocked={topDocked}
          style={toastStyle}
          working={working}
          threadTitle={threadTitle}
          previewText={latestAssistant?.text}
          onOpen={openExpanded}
          onDismiss={() => {
            if (previewKey) dismissPreview(previewKey)
          }}
        />
      )}

      <div
        ref={frameRef}
        data-testid="conversation-column"
        data-floating-chat={active ? 'true' : undefined}
        data-mode={active ? (effectiveMinimized ? 'minimized' : effectivePresentation) : undefined}
        data-header-revealed={active ? (headerRevealed ? 'true' : 'false') : undefined}
        data-has-above={active ? (hasContentAboveComposer ? 'true' : 'false') : undefined}
        data-dock={active ? activeDock : undefined}
        data-dragging={active && isDragging ? 'true' : undefined}
        data-resizing={active && isResizing ? 'true' : undefined}
        data-approval-locked={active && forceExpanded ? 'true' : undefined}
        className={active ? 'dc-floating-chat-frame' : undefined}
        style={active ? floatingFrameStyle : normalColumnStyle}
        inert={!active && fullView ? true : undefined}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onFocusCapture={(event) => {
          if (!active) return
          setFocusedWithin(true)
          if (
            isCompact
            && event.target instanceof Element
            && event.target.closest('textarea, [contenteditable="true"], [data-composer-input]')
          ) {
            openExpanded()
          }
        }}
        onBlurCapture={(event) => {
          if (!active) return
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setFocusedWithin(false)
          }
        }}
      >
        <div
          className={active ? 'dc-floating-chat-surface' : undefined}
          style={surfaceStyle}
          aria-hidden={active && effectiveMinimized ? true : undefined}
          inert={active && effectiveMinimized ? true : undefined}
        >
          {active && !effectiveMinimized && (
            <>
              {canResizeLeft && (
                <div
                  className="dc-floating-chat-resize dc-floating-chat-resize--left"
                  onPointerDown={(e) => startResize('left', e)}
                  aria-hidden="true"
                />
              )}
              {canResizeRight && (
                <div
                  className="dc-floating-chat-resize dc-floating-chat-resize--right"
                  onPointerDown={(e) => startResize('right', e)}
                  aria-hidden="true"
                />
              )}
              {!isCompact && (
                <>
                  <div
                    className={`dc-floating-chat-resize dc-floating-chat-resize--${verticalResizeEdge}`}
                    onPointerDown={(e) => startResize(verticalResizeEdge, e)}
                    aria-hidden="true"
                  />
                  {canResizeLeft && (
                    <div
                      className={`dc-floating-chat-resize dc-floating-chat-resize--${verticalResizeEdge}-left`}
                      onPointerDown={(e) => startResize(`${verticalResizeEdge}-left` as ResizeEdge, e)}
                      aria-hidden="true"
                    />
                  )}
                  {canResizeRight && (
                    <div
                      className={`dc-floating-chat-resize dc-floating-chat-resize--${verticalResizeEdge}-right`}
                      onPointerDown={(e) => startResize(`${verticalResizeEdge}-right` as ResizeEdge, e)}
                      aria-hidden="true"
                    />
                  )}
                </>
              )}
            </>
          )}

          {active && (
            <div
              className="dc-floating-chat-header-slot"
              data-open={headerRevealed ? 'true' : 'false'}
            >
              <div className="dc-floating-chat-header-inner">
                <header
                  className="dc-floating-chat-header"
                  data-testid="floating-chat-header"
                  data-revealed={headerRevealed ? 'true' : 'false'}
                  onPointerDown={startDrag}
                  onDoubleClick={resetLayout}
                  title={t('floatingChat.dragHint')}
                >
                  <div className="dc-floating-chat-header__left">
                    <button
                      type="button"
                      className="dc-floating-chat-header__title"
                      onClick={() => (isCompact ? openExpanded() : collapseToCompact())}
                      aria-label={t(isCompact ? 'floatingChat.expand' : 'floatingChat.compact')}
                    >
                      <span className="dc-floating-chat-truncate">{threadTitle}</span>
                      {!forceExpanded && (
                        <ChevronDown
                          size={14}
                          className="dc-floating-chat-header__chevron"
                          data-expanded={!isCompact ? 'true' : undefined}
                          aria-hidden="true"
                        />
                      )}
                      {forceExpanded && (
                        <span className="dc-floating-chat-header__badge">{t('floatingChat.actionNeeded')}</span>
                      )}
                    </button>
                  </div>

                  <div className="dc-floating-chat-header__actions" data-no-drag>
                    {working ? (
                      <span className="dc-floating-chat-header__status">
                        <span className="dc-status-indicator">
                          <Spinner label={t('threadEntry.turnRunning')} />
                        </span>
                      </span>
                    ) : unread ? (
                      <span className="dc-floating-chat-header__status">
                        <span className="dc-status-indicator" role="img" aria-label={t('threadEntry.unread')}>
                          <span className="dc-status-indicator__dot" data-tone="unread" />
                        </span>
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="dc-floating-chat-icon-btn"
                      onClick={handleMinimize}
                      disabled={forceExpanded}
                      aria-label={t('floatingChat.minimize')}
                      title={t('floatingChat.minimize')}
                    >
                      <Minus size={15} />
                    </button>
                  </div>
                </header>
              </div>
            </div>
          )}

          <div
            className={active ? 'dc-floating-chat-content' : undefined}
            style={active ? undefined : NORMAL_INNER_STYLE}
          >
            <ConversationTargetWidthContext.Provider value={active ? clampedSize.width : normalTargetWidth}>
              {children}
            </ConversationTargetWidthContext.Provider>
          </div>
        </div>

        {active && (
          <div
            className="dc-floating-chat-minimized-wrap"
            style={minimizedBubbleAnchor(activeDock)}
            data-active={effectiveMinimized ? 'true' : 'false'}
            aria-hidden={!effectiveMinimized}
          >
            <button
              type="button"
              className="dc-floating-chat-minimized-btn"
              data-testid="floating-chat-restore-btn"
              tabIndex={effectiveMinimized ? 0 : -1}
              aria-label={t('floatingChat.restore', { title: threadTitle })}
              title={t('floatingChat.restore', { title: threadTitle })}
              onPointerDown={startDrag}
              onClick={() => {
                if (dragMovedRef.current) return
                openExpanded()
              }}
            >
              {working ? (
                <Spinner size={16} />
              ) : (
                <MessageSquare size={16} aria-hidden="true" />
              )}
              {(unread || working) && (
                <span
                  className="dc-floating-chat-minimized-btn__badge"
                  data-working={working ? 'true' : undefined}
                  aria-hidden="true"
                />
              )}
            </button>
          </div>
        )}
      </div>
    </FloatingChatContext.Provider>
  )
}

export function useShouldShowFloatingChat(fullView: boolean, detailPanelCompact: boolean): boolean {
  const activeMainView = useUIStore((s) => s.activeMainView)
  const activeThreadId = useThreadStore((s) => s.activeThreadId)
  const activeTabKind = useDetailPanelStore((s) => {
    const panel = s.getCurrentPanel()
    if (panel.activeDetailTab.kind !== 'viewer') return panel.activeDetailTab.kind
    const activeViewerId = panel.activeDetailTab.id
    const tab = panel.tabs.find((item) => item.id === activeViewerId)
    return tab?.kind ?? 'viewer'
  })

  return (
    fullView
    && !detailPanelCompact
    && activeMainView === 'conversation'
    && activeThreadId != null
    && activeTabKind !== 'sideChat'
  )
}
