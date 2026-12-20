import { useMemo, type CSSProperties, type ReactNode } from 'react'
import type { PendingThreadCreation, PendingWelcomeTurn } from '../../stores/uiStore'
import { createOptimisticUserMessage } from '../../utils/inputPresentation'
import { ConversationColumn } from './ConversationColumn'
import { MESSAGE_STREAM_BOTTOM_BASE_PX } from './queuedInputDockLayout'
import { UserMessageBlock } from './UserMessageBlock'

export function ThreadCreatingContent({
  submission,
  children
}: {
  submission: PendingThreadCreation | PendingWelcomeTurn | null
  children?: ReactNode
}): JSX.Element {
  const message = useMemo(() => {
    if (!submission) return null
    const id = 'requestId' in submission ? submission.requestId : submission.clientUserMessageId
    return createOptimisticUserMessage(submission.inputParts, submission.text, id, submission.sentAsGoal)
  }, [submission])
  return (
    <div style={frameStyle}>
      <div className="dc-conversation-message-stream" style={{ paddingBottom: MESSAGE_STREAM_BOTTOM_BASE_PX }}>
        <ConversationColumn className="dc-conversation-column-stack">
          <div className="dc-conversation-turn-shell">
            <div style={turnStyle}>
              {message ? (
                <UserMessageBlock
                  messageId={message.id}
                  entranceId={message.clientUserMessageId}
                  text={message.text ?? ''}
                  nativeInputParts={message.nativeInputParts}
                  imageDataUrls={message.imageDataUrls}
                  images={message.images}
                  createdAt={message.createdAt}
                  sentAsGoal={message.sentAsGoal}
                />
              ) : null}
              {children}
            </div>
          </div>
        </ConversationColumn>
      </div>
    </div>
  )
}

const frameStyle: CSSProperties = { position: 'relative', flex: 1, overflow: 'hidden' }
const turnStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--conversation-block-gap)' }
