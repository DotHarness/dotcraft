import { useCallback, useEffect, useMemo, type KeyboardEvent } from 'react'
import { ArrowUpRight, MessagesSquare } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useAutoScroll } from '../../hooks/useAutoScroll'
import { useConversationStore, type PendingApproval } from '../../stores/conversationStore'
import { useThreadStore } from '../../stores/threadStore'
import { isSideChatRunning, useSideChatStore, type SideChat } from '../../stores/sideChatStore'
import { addToast } from '../../stores/toastStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { isEmptyCompletedTurn } from '../../utils/turnPresentation'
import { isVisibleUserMessage } from '../../utils/visibleUserMessage'
import { ApprovalDecisionComposer } from '../conversation/ApprovalDecisionComposer'
import { InputComposer, type InputComposerSubmitPayload } from '../conversation/InputComposer'
import type { ComposerRuntime } from '../conversation/useComposerRunState'
import { collectConversationImages, ConversationImagesContext, ImageReadScopeContext } from '../conversation/imagePreview/galleryImages'
import { RequestUserInputComposer } from '../conversation/RequestUserInputComposer'
import { ScrollToBottomButton } from '../conversation/ScrollToBottomButton'
import { ConversationColumn } from '../conversation/ConversationColumn'
import { placeResponses } from '../conversation/responseRuns'
import { TranscriptTurn } from '../conversation/TranscriptTurn'
import { TranscriptTurnsContext } from '../conversation/useWebCitationSources'
import { Button } from '../ui/Button'
import { openThread } from '../sidebar/projectConnectionActions'
import styles from './SideChat.module.css'
import { useFollowedModelControls } from './useFollowedModelControls'

const NO_TURN_COMPLETION = (): null => null

export function SideChatTab({ tabId }: { tabId: string }): JSX.Element | null {
  const sideChatKey = useDetailPanelStore((state) => {
    const tab = state.getThreadState(state.currentThreadId ?? '').tabs.find((candidate) => candidate.id === tabId)
    return tab?.kind === 'sideChat' ? tab.sideChatKey : null
  })
  const chat = useSideChatStore((state) => sideChatKey ? state.chats.get(sideChatKey) : undefined)
  if (!chat) return null
  return <SideChatView chat={chat} />
}

function SideChatView({ chat }: { chat: SideChat }): JSX.Element {
  const t = useT()
  const foregroundWorkspacePath = useConversationStore((state) => state.workspacePath)
  const workspacePath = chat.identityWorkspacePath ?? foregroundWorkspacePath
  const remoteWorkspace = chat.remoteWorkspace === true
  const fileWorkspacePath = useThreadStore((state) => state.activeThread?.id === chat.parentThreadId
    ? state.activeThread.effectiveWorkspacePath?.trim() || undefined
    : undefined)
  const focusRequest = useSideChatStore((state) => state.focusRequest?.key === chat.key ? state.focusRequest.nonce : undefined)
  const running = isSideChatRunning(chat)
  const expired = chat.status === 'expired'
  const approval = chat.pendingApprovals[0] ?? null
  const modelControls = useFollowedModelControls(chat)

  useEffect(() => {
    if (chat.unread || chat.followed?.unreadOnServer) useSideChatStore.getState().markRead(chat.key)
  }, [chat.key, chat.unread, chat.followed?.unreadOnServer])

  const approvalRequest = useMemo<PendingApproval | null>(() => approval && {
    ...approval,
    submit: (value) => useSideChatStore.getState().respondToApproval(chat.key, approval.bridgeId, value)
  }, [approval, chat.key])

  const submit = useCallback((payload: InputComposerSubmitPayload) =>
    useSideChatStore.getState().send(chat.key, {
      text: payload.text, segments: payload.segments, contexts: payload.contexts,
      files: payload.files, images: payload.images
    }),
  [chat.key])

  const stop = useCallback((): void => {
    void useSideChatStore.getState().interrupt(chat.key).catch((error: unknown) => {
      addToast(t('composer.stopFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    })
  }, [chat.key, t])

  const runtime = useMemo<ComposerRuntime>(() => ({
    turns: chat.turns,
    running,
    interrupting: chat.interruptingTurnId != null,
    onStop: stop
  }), [chat.interruptingTurnId, chat.turns, running, stop])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || !running || approvalRequest || chat.pendingUserInput) return
    event.preventDefault()
    event.stopPropagation()
    stop()
  }

  return (
    <div className={styles.root} data-side-chat={chat.key} onKeyDown={onKeyDown}>
      {chat.followed && (
        <div className={styles.followedBar}>
          <span className={styles.followedProject}>{chat.followed.projectName}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => { void openThread(chat.threadId!, chat.followed!.projectId) }}
          >
            {t('conductor.openInProject')}
            <ArrowUpRight size={14} aria-hidden />
          </Button>
        </div>
      )}
      <SideChatTranscript chat={chat} running={running} />
      {expired ? (
        <div className={styles.expired} role="status">
          <span>{t('sideChat.expired')}</span>
          <Button size="sm" variant="secondary" onClick={() => {
            void useSideChatStore.getState().reconnect(chat.key).catch((error: unknown) => {
              addToast(t('sideChat.openFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
            })
          }}>
            {t('sideChat.reconnect')}
          </Button>
        </div>
      ) : approvalRequest ? (
        <ApprovalDecisionComposer key={approvalRequest.bridgeId} request={approvalRequest} showMascot={false} />
      ) : chat.pendingUserInput ? (
        <RequestUserInputComposer
          request={chat.pendingUserInput}
          onResolved={() => useSideChatStore.getState().resolveUserInput(chat.key)}
          showMascot={false}
        />
      ) : (
        <InputComposer
          threadId={chat.key}
          workspacePath={workspacePath}
          fileWorkspacePath={fileWorkspacePath}
          remoteWorkspace={remoteWorkspace}
          minimalChrome
          variant="sideChat"
          placeholder={chat.followed ? undefined : t('sideChat.placeholder')}
          submitOverride={submit}
          runtime={runtime}
          focusRequest={focusRequest}
          dockPadding="0 12px"
          {...(chat.followed ? {
            modelName: modelControls.modelName,
            providerId: modelControls.providerId,
            providerOptions: modelControls.providerOptions,
            modelOptions: modelControls.modelOptions,
            modelCatalog: modelControls.modelCatalog,
            reasoningValue: modelControls.reasoningValue,
            speedValue: modelControls.speedValue,
            modelLoading: modelControls.modelLoading,
            modelDisabled: modelControls.modelDisabled,
            modelListUnsupportedEndpoint: modelControls.modelListUnsupportedEndpoint,
            modelCatalogError: modelControls.modelCatalogError,
            modelCatalogErrorMessage: modelControls.modelCatalogErrorMessage,
            onModelChange: modelControls.onModelChange,
            onProviderChange: modelControls.onProviderChange,
            onReasoningChange: modelControls.onReasoningChange,
            onSpeedChange: modelControls.onSpeedChange,
            onModelCatalogRetry: modelControls.onModelCatalogRetry
          } : {})}
        />
      )}
    </div>
  )
}

function SideChatTranscript({ chat, running }: { chat: SideChat; running: boolean }): JSX.Element {
  const t = useT()
  const { turns, live } = chat
  const responses = useMemo(() => placeResponses(turns, {
    shown: (turn) => !isEmptyCompletedTurn(turn) || turn.items.some(isVisibleUserMessage),
    separated: () => false
  }), [turns])
  const lastTurn = turns.at(-1)
  const contentLength = turns.length
    + (lastTurn?.items.length ?? 0)
    + (lastTurn?.items.reduce((total, item) => total + (item.text?.length ?? 0), 0) ?? 0)
    + (live?.text.length ?? 0)
  const { scrollRef, showScrollButton, scrollToBottom } = useAutoScroll(contentLength)
  const imageScope = useMemo(() => ({
    source: chat.source,
    workspacePath: chat.identityWorkspacePath
  }), [chat.source, chat.identityWorkspacePath])
  const getConversationImages = useCallback(
    () => collectConversationImages(turns, { localFiles: !chat.remoteWorkspace, scope: imageScope }),
    [chat.remoteWorkspace, imageScope, turns]
  )

  return (
    <div className={styles.viewport}>
      <div ref={scrollRef} className={`${styles.transcript} dc-scrollbar-stable`}>
        {turns.length === 0 ? (
          <div className={styles.empty}>
            <MessagesSquare size={32} strokeWidth={1.5} aria-hidden className={styles.emptyIcon} />
            <p className={styles.emptyTitle}>{t('sideChat.emptyTitle')}</p>
            <p className={styles.emptyBody}>{t('sideChat.emptyBody')}</p>
          </div>
        ) : (
          <ImageReadScopeContext.Provider value={imageScope}>
            <ConversationImagesContext.Provider value={getConversationImages}>
              <TranscriptTurnsContext.Provider value={turns}>
                <ConversationColumn className="dc-conversation-column-stack">
                  {turns.map((turn, index) => {
                    const isLastTurn = index === turns.length - 1
                    const response = responses.get(turn.id)
                    return (
                      <TranscriptTurn
                        key={turn.id}
                        threadId={chat.threadId ?? chat.key}
                        turn={turn}
                        leadingTurns={response?.leading}
                        absorbed={response?.absorbed}
                        isLastTurn={isLastTurn}
                        running={running && isLastTurn}
                        live={isLastTurn ? live : null}
                        showsTurnStatus
                        renderTurnCompletion={NO_TURN_COMPLETION}
                      />
                    )
                  })}
                </ConversationColumn>
              </TranscriptTurnsContext.Provider>
            </ConversationImagesContext.Provider>
          </ImageReadScopeContext.Provider>
        )}
      </div>
      {showScrollButton && <ScrollToBottomButton onClick={scrollToBottom} working={running} />}
    </div>
  )
}
