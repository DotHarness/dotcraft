import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import {
  useUIStore,
  SIDEBAR_MIN_WIDTH,
  DETAIL_MIN_WIDTH,
  DETAIL_DEFAULT_WIDTH_RATIO,
  type UIState
} from '../../stores/uiStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { isDetailPanelVisible, useDetailPanelPresentation } from '../../stores/detailPanelPresentation'
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout'
import { FloatingChatHost, useShouldShowFloatingChat } from './FloatingChatHost'
import { prefersReducedMotion } from '../../utils/appearance'
import { DetailPanelHeaderControls } from './DetailPanelHeaderControls'
import { DragHandle } from './DragHandle'
import { ResizeEdgeGlow } from './ResizeEdgeGlow'
import {
  cancelSidebarPeekOpen,
  closeSidebarPeek,
  openSidebarPeekSoon,
  useSidebarPeekDismiss,
  useSidebarPeekStore
} from './sidebarPeek'

interface ThreePanelProps {
  sidebar: ReactNode
  conversation: ReactNode
  detail: ReactNode
}

const CONVERSATION_MIN_WIDTH = 400
const RESIZE_HANDLE_HIT_WIDTH = 8
const DETAIL_PANEL_TRANSITION_MS = 200
const MAC_SIDEBAR_TRAFFIC_LIGHT_SAFE_AREA_PX = 24
const DRAG_REGION: CSSProperties = { WebkitAppRegion: 'drag' }
const SIDEBAR_SHELL_TRANSITION = 'width 200ms ease-out, min-width 200ms ease-out'
type ResizeEdge = 'sidebar' | 'detail' | null

function isDetailPanelEffectivelyVisible(
  activeMainView: UIState['activeMainView'],
  detailPanelVisible: boolean
): boolean {
  return activeMainView === 'conversation' && detailPanelVisible
}

function resolveMaxDetailPanelWidth(mainSurfaceWidth: number): number {
  return Math.max(DETAIL_MIN_WIDTH, mainSurfaceWidth - CONVERSATION_MIN_WIDTH)
}

export function resolveDetailPanelWidth(
  fallbackWidth: number,
  widthRatio: number,
  mainSurfaceWidth: number | null,
  detailPanelVisible: boolean
): number {
  if (!detailPanelVisible) return 0

  const safeFallbackWidth = Math.max(DETAIL_MIN_WIDTH, fallbackWidth)
  if (mainSurfaceWidth == null || mainSurfaceWidth <= 0) return safeFallbackWidth

  const safeRatio = Number.isFinite(widthRatio) && widthRatio > 0
    ? widthRatio
    : DETAIL_DEFAULT_WIDTH_RATIO
  const proportionalWidth = Math.max(DETAIL_MIN_WIDTH, Math.round(mainSurfaceWidth * safeRatio))
  const maxDetailWidth = resolveMaxDetailPanelWidth(mainSurfaceWidth)

  return Math.min(proportionalWidth, maxDetailWidth)
}

export function ThreePanel({ sidebar, conversation, detail }: ThreePanelProps): JSX.Element {
  useResponsiveLayout()
  const isMac = (window as Window & { api?: { platform?: string } }).api?.platform === 'darwin'

  const {
    sidebarCollapsed,
    sidebarWidth,
    activeMainView,
    responsiveLayout
  } = useUIStore()
  const { detailPanelVisible, detailPanelWidth, detailPanelWidthRatio, detailPanelFullView, detailPanelCompact } = useDetailPanelPresentation()
  const toggleDetailPanel = useDetailPanelStore((s) => s.toggleDetailPanel)
  const toggleDetailPanelFullView = useDetailPanelStore((s) => s.toggleDetailPanelFullView)
  const mainSurfaceRef = useRef<HTMLDivElement>(null)
  const mainSurfaceWidthRef = useRef<number | null>(null)
  const [observedMainSurfaceWidth, setObservedMainSurfaceWidth] = useState<number | null>(null)
  const [observedMainSurfaceHeight, setObservedMainSurfaceHeight] = useState<number | null>(null)
  const [sidebarDividerActive, setSidebarDividerActive] = useState(false)
  const [detailDividerActive, setDetailDividerActive] = useState(false)
  const [resizingEdge, setResizingEdge] = useState<ResizeEdge>(null)
  const sidebarDividerHighlighted = sidebarDividerActive || resizingEdge === 'sidebar'
  const detailDividerHighlighted = detailDividerActive || resizingEdge === 'detail'

  const effectiveDetailPanelVisible = isDetailPanelEffectivelyVisible(activeMainView, detailPanelVisible)
  const showDetailPanelControls = detail != null && activeMainView === 'conversation' && (responsiveLayout === 'full' || detailPanelCompact)

  const sidebarPanelRef = useRef<HTMLDivElement>(null)
  const peekOpen = useSidebarPeekStore((s) => s.open)
  const peeking = sidebarCollapsed && peekOpen
  const dockingFromPeek = !sidebarCollapsed && peekOpen
  useSidebarPeekDismiss(peeking, sidebarPanelRef)
  useEffect(() => {
    if (dockingFromPeek) closeSidebarPeek()
  }, [dockingFromPeek])
  const [peekedWhileCollapsed, setPeekedWhileCollapsed] = useState(false)
  useEffect(() => {
    if (peeking) setPeekedWhileCollapsed(true)
    else if (!sidebarCollapsed) setPeekedWhileCollapsed(false)
  }, [peeking, sidebarCollapsed])
  const floating = sidebarCollapsed && (peeking || peekedWhileCollapsed)
  const sidebarTransition = resizingEdge === 'sidebar' || dockingFromPeek ? 'none' : SIDEBAR_SHELL_TRANSITION

  const effectiveSidebarWidth = sidebarCollapsed ? 0 : sidebarWidth

  const fallbackMainSurfaceWidth = window.innerWidth - effectiveSidebarWidth
  const mainSurfaceWidth = observedMainSurfaceWidth ?? fallbackMainSurfaceWidth
  const mainSurfaceHeight = observedMainSurfaceHeight ?? window.innerHeight
  mainSurfaceWidthRef.current = mainSurfaceWidth
  const effectiveDetailPanelWidth = resolveDetailPanelWidth(
    detailPanelWidth,
    detailPanelWidthRatio,
    mainSurfaceWidth,
    effectiveDetailPanelVisible
  )
  const fullView = effectiveDetailPanelVisible && (detailPanelFullView || detailPanelCompact)
  const floatingChatActive = useShouldShowFloatingChat(fullView, detailPanelCompact)
  const detailDividerVisible = effectiveDetailPanelVisible && !fullView
  const detailShellWidth = fullView
    ? Math.max(effectiveDetailPanelWidth, mainSurfaceWidth)
    : effectiveDetailPanelWidth
  const [closingDetailWidth, setClosingDetailWidth] = useState<number | null>(null)
  const openDetailWidthRef = useRef(detailShellWidth)
  if (effectiveDetailPanelVisible) openDetailWidthRef.current = detailShellWidth
  const shellTransition = resizingEdge === 'detail' || prefersReducedMotion()
    ? 'none'
    : `width ${DETAIL_PANEL_TRANSITION_MS}ms ease-out, min-width ${DETAIL_PANEL_TRANSITION_MS}ms ease-out`

  useEffect(() => {
    if (effectiveDetailPanelVisible || shellTransition === 'none') {
      setClosingDetailWidth(null)
      return
    }
    setClosingDetailWidth(openDetailWidthRef.current)
    const timer = window.setTimeout(() => setClosingDetailWidth(null), DETAIL_PANEL_TRANSITION_MS)
    return () => window.clearTimeout(timer)
  }, [effectiveDetailPanelVisible])
  const detailFrameWidth = effectiveDetailPanelVisible ? detailShellWidth : closingDetailWidth
  const detailContentInset = !fullView && (effectiveDetailPanelVisible || closingDetailWidth != null) ? 1 : 0

  useEffect(() => {
    const element = mainSurfaceRef.current
    if (!element) return

    const updateBounds = (width: number, height: number): void => {
      setObservedMainSurfaceWidth(width > 0 ? Math.round(width) : null)
      setObservedMainSurfaceHeight(height > 0 ? Math.round(height) : null)
    }

    const initialRect = element.getBoundingClientRect()
    updateBounds(initialRect.width, initialRect.height)

    if (typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      updateBounds(entry.contentRect.width, entry.contentRect.height)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const handleSidebarDrag = useCallback((delta: number) => {
    const state = useUIStore.getState()
    if (state.sidebarCollapsed) return

    const currentMainSurfaceWidth = window.innerWidth - state.sidebarWidth
    const detailVisible = isDetailPanelEffectivelyVisible(state.activeMainView, isDetailPanelVisible())
    const detailWidth = detailVisible
      ? resolveDetailPanelWidth(
        useDetailPanelStore.getState().getCurrentPanel().detailPanelWidth,
        useDetailPanelStore.getState().getCurrentPanel().detailPanelWidthRatio,
        currentMainSurfaceWidth,
        true
      )
      : 0
    const maxSidebarWidth = Math.max(
      SIDEBAR_MIN_WIDTH,
      window.innerWidth - CONVERSATION_MIN_WIDTH - detailWidth
    )
    const nextWidth = Math.min(maxSidebarWidth, state.sidebarWidth + delta)
    state.setSidebarWidth(nextWidth)
  }, [])

  const handleSidebarDragStateChange = useCallback((dragging: boolean) => {
    setResizingEdge((current) => (dragging ? 'sidebar' : current === 'sidebar' ? null : current))
  }, [])

  const handleDetailDrag = useCallback((delta: number) => {
    const state = useUIStore.getState()
    const sidebar = state.sidebarCollapsed ? 0 : state.sidebarWidth
    const currentMainSurfaceWidth = mainSurfaceWidthRef.current ?? window.innerWidth - sidebar
    const maxDetailWidth = resolveMaxDetailPanelWidth(currentMainSurfaceWidth)
    const currentDetailWidth = resolveDetailPanelWidth(
      useDetailPanelStore.getState().getCurrentPanel().detailPanelWidth,
      useDetailPanelStore.getState().getCurrentPanel().detailPanelWidthRatio,
      currentMainSurfaceWidth,
      true
    )
    const nextWidth = Math.min(maxDetailWidth, Math.max(DETAIL_MIN_WIDTH, currentDetailWidth - delta))
    useDetailPanelStore.getState().setDetailPanelWidth(nextWidth, currentMainSurfaceWidth)
  }, [])

  const handleDetailDragStateChange = useCallback((dragging: boolean) => {
    setResizingEdge((current) => (dragging ? 'detail' : current === 'detail' ? null : current))
  }, [])

  return (
    <div
      className="dotcraft-shell-panels"
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'row',
        height: '100%',
        width: '100%',
        overflow: 'hidden'
      }}
    >
      <div
        className="dotcraft-shell-sidebar"
        style={{
          width: `${effectiveSidebarWidth}px`,
          minWidth: `${effectiveSidebarWidth}px`,
          transition: sidebarTransition
        }}
      >
        <div
          ref={sidebarPanelRef}
          className="dotcraft-shell-sidebar-panel"
          data-collapsed={sidebarCollapsed || undefined}
          data-floating={floating || undefined}
          data-peek={peeking || undefined}
          inert={sidebarCollapsed && !peeking}
          style={{ width: `${sidebarWidth}px` }}
        >
          {isMac && !sidebarCollapsed && (
            <div
              data-testid="mac-sidebar-safe-area"
              onDoubleClick={() => {
                void window.api.window.toggleMaximize()
              }}
              style={{
                ...DRAG_REGION,
                height: `${MAC_SIDEBAR_TRAFFIC_LIGHT_SAFE_AREA_PX}px`,
                flexShrink: 0,
                userSelect: 'none'
              }}
            />
          )}
          {sidebar}
        </div>
      </div>
      {sidebarCollapsed && (
        <div
          className="dotcraft-shell-sidebar-peek-edge"
          aria-hidden="true"
          onPointerEnter={openSidebarPeekSoon}
          onPointerLeave={cancelSidebarPeekOpen}
        />
      )}

      {!sidebarCollapsed && (
        <DragHandle
          className="drag-handle--sidebar"
          onDrag={handleSidebarDrag}
          onActiveChange={setSidebarDividerActive}
          onDragStateChange={handleSidebarDragStateChange}
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `${effectiveSidebarWidth - RESIZE_HANDLE_HIT_WIDTH / 2}px`
          }}
        />
      )}

      <div
        ref={mainSurfaceRef}
        className="dotcraft-shell-main"
        style={{
          flex: 1,
          minWidth: 0,
          position: 'relative',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'row',
          borderRadius: sidebarCollapsed ? 0 : '14px 0 0 14px',
          transition: sidebarTransition === 'none' ? 'none' : 'border-radius 200ms ease-out',
          boxShadow: 'var(--main-surface-frame-shadow)'
        }}
      >
        {/* The rest-state left edge stays the plain --main-surface-left-border
            hairline drawn by the frame shadow. */}
        <ResizeEdgeGlow active={sidebarDividerHighlighted} testId="sidebar-divider-glow" />

        <FloatingChatHost
          active={floatingChatActive}
          fullView={fullView}
          viewportWidth={mainSurfaceWidth}
          viewportHeight={mainSurfaceHeight}
          normalTargetWidth={Math.max(CONVERSATION_MIN_WIDTH, mainSurfaceWidth - effectiveDetailPanelWidth)}
          conversationMinWidth={CONVERSATION_MIN_WIDTH}
          onExitFullView={() => useDetailPanelStore.getState().setDetailPanelFullView(false)}
        >
          {conversation}
        </FloatingChatHost>

        {/* The outer shell owns the width animation. Divider, glow, and drag handle
            anchor to its left edge so they follow the interpolated width instead of
            jumping to effectiveDetailPanelWidth before the drawer arrives. */}
        <div
          data-testid="detail-panel-shell"
          style={{
            width: `${detailShellWidth}px`,
            minWidth: effectiveDetailPanelVisible ? `${DETAIL_MIN_WIDTH}px` : '0px',
            flexShrink: 0,
            position: 'relative',
            overflow: 'visible',
            transition: shellTransition,
            background: 'transparent',
            display: 'flex',
            flexDirection: 'column'
          }}
        >
          <div
            data-testid="detail-panel-content-clip"
            data-detail-panel-viewport
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: `${detailContentInset}px`,
              overflow: 'hidden'
            }}
          >
            {detailFrameWidth != null && (
              <div
                inert={!effectiveDetailPanelVisible}
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: 0,
                  width: `${Math.max(0, detailFrameWidth - detailContentInset)}px`,
                  display: 'flex',
                  flexDirection: 'column'
                }}
              >
                {detail}
              </div>
            )}
          </div>

          {detailDividerVisible && (
            <DragHandle
              onDrag={handleDetailDrag}
              onActiveChange={setDetailDividerActive}
              onDragStateChange={handleDetailDragStateChange}
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: `${-RESIZE_HANDLE_HIT_WIDTH / 2}px`
              }}
            />
          )}

          {/* Keep the divider mounted through close so it rides the collapsing shell
              to the right edge. Inset by the card frame's own 1px hairlines so it butts
              against them instead of overpainting the top and bottom edges. */}
          <div
            aria-hidden
            data-testid="detail-divider-line"
            style={{
              position: 'absolute',
              top: '1px',
              bottom: '1px',
              left: 0,
              width: 0,
              borderLeft: '1px solid var(--glass-border)',
              opacity: detailDividerVisible ? 1 : 0,
              transition: detailDividerVisible
                ? 'opacity 0ms linear'
                : `opacity 0ms linear ${DETAIL_PANEL_TRANSITION_MS}ms`,
              pointerEvents: 'none',
              zIndex: 3
            }}
          />

          {/* The resize highlight shares the exact moving edge. Hover/drag
              opacity remains independent from the panel transition. */}
          <ResizeEdgeGlow
            active={detailDividerVisible && detailDividerHighlighted}
            testId="detail-divider-glow"
          />
        </div>

        {showDetailPanelControls && (
          <DetailPanelHeaderControls
            panelVisible={effectiveDetailPanelVisible}
            detailPanelFullView={detailPanelFullView}
            detailPanelCompact={detailPanelCompact}
            onToggleDetailPanel={toggleDetailPanel}
            onToggleDetailPanelFullView={toggleDetailPanelFullView}
          />
        )}
      </div>
    </div>
  )
}
