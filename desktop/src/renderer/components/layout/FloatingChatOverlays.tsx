import type { CSSProperties, JSX } from 'react'
import { CheckCircle2, X } from 'lucide-react'
import { useOptionalT } from '../../contexts/LocaleContext'
import { Spinner } from '../ui/Spinner'
import type { FloatingDropTarget } from './floatingChatGeometry'

interface FloatingChatDropLayerProps {
  activeDropTarget: FloatingDropTarget | null
  minimized: boolean
}

export function FloatingChatDropLayer({
  activeDropTarget,
  minimized
}: FloatingChatDropLayerProps): JSX.Element {
  const t = useOptionalT()
  return (
    <div className="dc-floating-chat-drop-layer" aria-hidden="true">
      <div
        className="dc-floating-chat-right-pane-preview"
        data-active={activeDropTarget === 'right-pane' ? 'true' : undefined}
      >
        <span>{t('floatingChat.openInSplitView')}</span>
      </div>

      <svg
        className="dc-floating-chat-drop-indicator dc-floating-chat-drop-indicator--right-pane"
        data-active={activeDropTarget === 'right-pane' ? 'true' : undefined}
        viewBox="0 0 32 184"
        strokeLinecap="round"
      >
        <path d="M 16 20 v 144" />
      </svg>

      <svg
        className="dc-floating-chat-drop-indicator dc-floating-chat-drop-indicator--bottom-left"
        data-active={
          activeDropTarget === 'bottom-left' || activeDropTarget === 'bubble-bottom-left'
            ? 'true'
            : undefined
        }
        viewBox="0 0 40 40"
        strokeLinecap="round"
      >
        <path d="M 5 7 V 26 Q 5 35 14 35 H 33" />
      </svg>

      {!minimized && (
        <svg
          className="dc-floating-chat-drop-indicator dc-floating-chat-drop-indicator--bottom-center"
          data-active={activeDropTarget === 'bottom-center' ? 'true' : undefined}
          viewBox="0 0 40 40"
          strokeLinecap="round"
        >
          <path d="M 8 35 H 32" />
        </svg>
      )}

      <svg
        className="dc-floating-chat-drop-indicator dc-floating-chat-drop-indicator--bottom-right"
        data-active={
          activeDropTarget === 'bottom-right' || activeDropTarget === 'bubble-bottom-right'
            ? 'true'
            : undefined
        }
        viewBox="0 0 40 40"
        strokeLinecap="round"
      >
        <path d="M 7 35 H 26 Q 35 35 35 26 V 7" />
      </svg>
    </div>
  )
}

interface FloatingChatToastProps {
  open: boolean
  topDocked: boolean
  style: CSSProperties
  working: boolean
  threadTitle: string
  previewText: string | undefined
  onOpen: () => void
  onDismiss: () => void
}

export function FloatingChatToast({
  open,
  topDocked,
  style,
  working,
  threadTitle,
  previewText,
  onOpen,
  onDismiss
}: FloatingChatToastProps): JSX.Element {
  const t = useOptionalT()
  return (
    <div
      className="dc-floating-chat-toast-wrap"
      style={style}
      data-open={open ? 'true' : 'false'}
      data-top-dock={topDocked ? 'true' : undefined}
      aria-hidden={!open}
    >
      {open && (
        <div className="dc-floating-chat-toast" role="status" aria-live="polite">
          <button
            type="button"
            className="dc-floating-chat-toast__body"
            onClick={onOpen}
          >
            <div className="dc-floating-chat-toast__title">
              {working ? (
                <span className="dc-status-indicator">
                  <Spinner />
                </span>
              ) : (
                <CheckCircle2 size={14} className="dc-floating-chat-toast__check" aria-hidden="true" />
              )}
              <span className="dc-floating-chat-truncate">{threadTitle}</span>
            </div>
            <div className="dc-floating-chat-toast__snippet">
              {working ? (
                <span className="dc-floating-chat-shimmer">{t('floatingChat.working')}</span>
              ) : (
                previewText
              )}
            </div>
          </button>
          <button
            type="button"
            className="dc-floating-chat-toast__dismiss"
            aria-label={t('floatingChat.dismissPreview')}
            onClick={onDismiss}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}
