import { useMemo, useState, type ReactNode } from 'react'
import { GitBranch, Target } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { addToast } from '../../stores/toastStore'
import { useTypewriterReveal } from '../../hooks/useTypewriterReveal'
import { useResponseSelectionStore } from './responseSelectionStore'
import { AssistantMessageContent } from './AssistantMessageContent'
import { assistantMessageCopyText } from './assistantMessageSegments'
import { ResponseFeedback } from './ResponseFeedback'
import { MessageCopyButton } from './MessageCopyButton'
import { ActionTooltip } from '../ui/ActionTooltip'
import { IconButton } from '../ui/IconButton'
import { formatMessageTime } from '../../utils/messageTime'
import { useMessageFork } from './useMessageFork'
import { RememberMessageButton } from '../memory/RememberMessageButton'
import { DesktopPluginMessageActions } from '../desktopPlugins/DesktopPluginActions'
import { formatWebCitations, NO_WEB_CITATION_SOURCES, type WebCitationSources } from '../../utils/webCitations'
import type { ThreadGoal } from '../../types/thread'
import { formatDuration } from '../../utils/threadGoal'

interface AgentMessageProps {
  text: string
  threadId?: string
  turnId?: string
  itemId?: string
  citations?: WebCitationSources
  streaming?: boolean
  turnRunning?: boolean
  createdAt?: string
  showFooter?: boolean
  /** Whether this message belongs to the latest turn (forks straight to local). */
  isLastTurn?: boolean
  readOnly?: boolean
  completedGoal?: ThreadGoal | null
  afterContent?: ReactNode
}

/** Renders agent message text as Markdown. Spec §10.3.3. */
export function AgentMessage({
  text,
  threadId,
  turnId,
  itemId,
  citations = NO_WEB_CITATION_SOURCES,
  streaming = false,
  turnRunning = false,
  createdAt,
  showFooter = true,
  isLastTurn = false,
  readOnly = false,
  completedGoal = null,
  afterContent
}: AgentMessageProps): JSX.Element {
  const t = useT()
  const [hovered, setHovered] = useState(false)
  const [focusedWithin, setFocusedWithin] = useState(false)
  const actionsVisible = hovered || focusedWithin
  const fork = useMessageFork({ threadId, turnId, itemId, isLastTurn, readOnly })
  const sentTime = formatMessageTime(createdAt)
  const renderedText = useMemo(
    () => formatWebCitations(text, citations, 'display', streaming),
    [citations, streaming, text]
  )
  const copyText = useMemo(() => formatWebCitations(text, citations, 'copy'), [citations, text])
  const displayText = useTypewriterReveal(renderedText, streaming)

  function handleContextMenu(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.defaultPrevented || (event.target instanceof Element &&
      event.target.closest('a, input, textarea, [contenteditable="true"], [role="menu"]'))) return
    event.preventDefault()
    event.stopPropagation()
    useResponseSelectionStore.getState().dismiss()
    void window.api.shell.showReplyTextMenu({
      x: event.clientX,
      y: event.clientY,
      selectionText: window.getSelection()?.toString() ?? '',
    }).catch(() => addToast(t('conversation.selection.menuFailed'), 'error'))
  }

  return (
    <div
      style={{ userSelect: 'text' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocusedWithin(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocusedWithin(false)
        }
      }}
      onContextMenu={handleContextMenu}
    >
      {threadId && turnId && itemId ? (
        <ResponseFeedback key={`${threadId}:${turnId}:${itemId}`} threadId={threadId} turnId={turnId} itemId={itemId} disabled={streaming}>
          <AssistantMessageContent text={displayText} streaming={streaming} threadId={threadId} turnId={turnId} itemId={itemId} turnRunning={turnRunning} readOnly={readOnly} />
        </ResponseFeedback>
      ) : <AssistantMessageContent text={displayText} streaming={streaming} turnRunning={turnRunning} readOnly={readOnly} />}
      {afterContent}
      {showFooter && (
        <div
          data-testid="agent-message-footer"
          style={{
            minHeight: '24px',
            marginTop: '8px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-start',
            gap: '6px',
            color: 'var(--text-tertiary)',
            fontSize: 'var(--conversation-meta-size)',
            lineHeight: 1,
            userSelect: 'none'
          }}
        >
          {completedGoal && !streaming && (
            <>
              <span
                data-testid="agent-message-goal-achieved"
                className="dc-message-state"
                style={{
                  color: 'var(--text-tertiary)',
                  gap: '5px'
                }}
              >
                <Target size={13} strokeWidth={1.9} aria-hidden />
                <span>{t('goal.achieved.footer', { duration: formatDuration(completedGoal.timeUsedSeconds) })}</span>
              </span>
              <span
                aria-hidden
                style={{
                  width: 0,
                  height: '12px',
                  marginInline: '2px',
                  borderLeft: '1px solid var(--border-subtle)',
                  opacity: actionsVisible ? 1 : 0,
                  transition: 'opacity 120ms ease',
                  flexShrink: 0
                }}
              />
            </>
          )}
          <MessageCopyButton
            getText={() => assistantMessageCopyText(copyText)}
            visible={actionsVisible && text.length > 0}
            disabled={streaming || text.length === 0}
            wrapperStyle={{
              position: 'static',
              display: 'inline-flex',
              opacity: actionsVisible && text.length > 0 ? 1 : 0,
              pointerEvents: actionsVisible && text.length > 0 ? 'auto' : 'none',
              transition: 'opacity 120ms ease'
            }}
          />
          {fork.available && !streaming && (
            <IconButton
              size={24}
              radius={6}
              icon={<GitBranch size={14} aria-hidden />}
              label={t('conversation.forkMessage')}
              tooltipLabel={t('conversation.forkMessage')}
              tooltipPlacement="top"
              tooltipWrapperStyle={{
                position: 'static',
                display: 'inline-flex',
                opacity: actionsVisible ? 1 : 0,
                pointerEvents: actionsVisible ? 'auto' : 'none',
                transition: 'opacity 120ms ease'
              }}
              onClick={(event) => {
                event.stopPropagation()
                fork.fork()
              }}
            />
          )}
          {!streaming && threadId && turnId && itemId && (
            <>
              <RememberMessageButton visible={actionsVisible} message={{ id: itemId, threadId, turnId, text: copyText, createdAt }} />
              <DesktopPluginMessageActions
                visible={actionsVisible}
                message={{
                  id: itemId,
                  threadId,
                  turnId,
                  text: copyText,
                  createdAt
                }}
              />
            </>
          )}
          {sentTime && (
            <ActionTooltip label={sentTime.title}>
              <span
                data-testid="agent-message-time"
                style={{
                  padding: '0 2px',
                  opacity: actionsVisible ? 1 : 0,
                  transition: 'opacity 120ms ease'
                }}
              >
                {sentTime.label}
              </span>
            </ActionTooltip>
          )}
        </div>
      )}
      {fork.dialog}
    </div>
  )
}
