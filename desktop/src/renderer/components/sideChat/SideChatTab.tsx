import { useCallback, useContext, useEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import { MessagesSquare } from 'lucide-react'
import { DESKTOP_TURN_TRIGGERS } from '../../../shared/turnTriggers'
import { useT } from '../../contexts/LocaleContext'
import { useAutoScroll } from '../../hooks/useAutoScroll'
import { useShallow } from 'zustand/react/shallow'
import { useConversationStore, type PendingApproval } from '../../stores/conversationStore'
import { captureThreadConnection } from '../../stores/threadConnectionStore'
import { useConductorPreviewStore, type PreviewPage } from '../../stores/conductorPreviewStore'
import { isSideChatRunning, useSideChatStore, type SideChat } from '../../stores/sideChatStore'
import { addToast } from '../../stores/toastStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { deriveItemDiffs, filesForTurns, foldHistoryTurnDiffs } from '../../stores/turnDiffs'
import type { ConversationTurn } from '../../types/conversation'
import { turnNextStep } from '../../utils/threadToolDisplay'
import { isEmptyCompletedTurn } from '../../utils/turnPresentation'
import { isVisibleQueuedInput, isVisibleUserMessage } from '../../utils/visibleUserMessage'
import { ApprovalDecisionComposer } from '../conversation/ApprovalDecisionComposer'
import { ConversationFilesContext, type ConversationFiles } from '../conversation/conversationFiles'
import { InputComposer, type InputComposerSubmitPayload } from '../conversation/InputComposer'
import type { ComposerRuntime } from '../conversation/useComposerRunState'
import { collectConversationImages, ConversationImagesContext, ImageReadScopeContext } from '../conversation/imagePreview/galleryImages'
import { RequestUserInputComposer } from '../conversation/RequestUserInputComposer'
import { ScrollToBottomButton } from '../conversation/ScrollToBottomButton'
import { ConversationColumn } from '../conversation/ConversationColumn'
import { ComposerDock, ComposerDockProvider } from '../conversation/imagePreview/composerDock'
import { transcriptDockLayout } from '../conversation/queuedInputDockLayout'
import { placeResponses } from '../conversation/responseRuns'
import { TranscriptTurn } from '../conversation/TranscriptTurn'
import { NextStepBox } from '../conversation/TurnNextStep'
import { TurnArtifactCards } from '../conversation/TurnArtifacts'
import { TranscriptTurnsContext } from '../conversation/useWebCitationSources'
import { Button } from '../ui/Button'
import styles from './SideChat.module.css'
import { useFollowedModelControls } from './useFollowedModelControls'

const NO_TURN_COMPLETION = (): null => null
const NO_TURNS: ConversationTurn[] = []

export function SideChatTab({ tabId }: { tabId: string }): JSX.Element | null {
  const sideChatKey = useDetailPanelStore((state) => {
    const tab = state.getThreadState(state.currentThreadId ?? '').tabs.find((candidate) => candidate.id === tabId)
    return tab?.kind === 'sideChat' ? tab.sideChatKey : null
  })
  const chat = useSideChatStore((state) => sideChatKey ? state.chats.get(sideChatKey) : undefined)
  const inPreview = useConductorPreviewStore((state) => state.preview != null && state.preview.chat.threadId === chat?.threadId)
  if (!chat) return null
  return <SideChatView chat={chat} readOnly={inPreview} />
}

function useChatFiles({ parentThreadId, threadId, followed, identityWorkspacePath, effectiveWorkspacePath, remoteWorkspace, label, createdAt }: SideChat): ConversationFiles | null {
  const inherited = useContext(ConversationFilesContext)
  const projectId = followed?.projectId
  const own = useMemo<ConversationFiles | null>(() => {
    if (!threadId || !projectId || !identityWorkspacePath) return null
    const open = (page: PreviewPage): void => useConductorPreviewStore.getState().open({
      parentThreadId,
      chat: { threadId, projectId, workspacePath: identityWorkspacePath, title: label, createdAt },
      page
    })
    return {
      workspacePath: effectiveWorkspacePath || identityWorkspacePath,
      openImage: (image) => open({ kind: 'image', image }),
      ...(remoteWorkspace ? {} : { open: ({ absolutePath, ...place }) => open({ kind: 'file', path: absolutePath, ...place }) })
    }
  }, [createdAt, effectiveWorkspacePath, identityWorkspacePath, label, parentThreadId, projectId, remoteWorkspace, threadId])
  return inherited ?? own
}

export function SideChatView({ chat, readOnly = false }: { chat: SideChat; readOnly?: boolean }): JSX.Element {
  const t = useT()
  const foregroundWorkspacePath = useConversationStore((state) => state.workspacePath)
  const workspacePath = chat.identityWorkspacePath ?? foregroundWorkspacePath
  const remoteWorkspace = chat.remoteWorkspace === true
  const imageScope = useMemo(() => ({
    source: chat.source,
    threadId: chat.threadId ?? undefined,
    workspacePath: chat.identityWorkspacePath,
    effectiveWorkspacePath: chat.effectiveWorkspacePath,
    projectId: chat.followed?.projectId,
    remoteWorkspace
  }), [chat.source, chat.threadId, chat.identityWorkspacePath, chat.effectiveWorkspacePath, chat.followed?.projectId, remoteWorkspace])
  const focusRequest = useSideChatStore((state) => state.focusRequest?.key === chat.key ? state.focusRequest.nonce : undefined)
  const running = isSideChatRunning(chat)
  const expired = chat.status === 'expired'
  const approval = chat.pendingApprovals[0] ?? null
  const modelControls = useFollowedModelControls(chat)
  const files = useChatFiles(chat)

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

  const queue = useMemo<ComposerRuntime['queue']>(() => {
    if (chat.status !== 'ready' || !chat.threadId) return undefined
    return {
      threadId: chat.threadId,
      activeTurnId: running ? chat.turns.at(-1)?.id ?? null : null,
      compacting: chat.compacting === true,
      paused: chat.queuePaused,
      queuedInputs: chat.queuedInputs ?? [],
      getQueuedInputs: () => useSideChatStore.getState().chats.get(chat.key)?.queuedInputs ?? [],
      setQueuedInputs: (inputs) => useSideChatStore.getState().setQueuedInputs(chat.key, inputs),
      request: captureThreadConnection(chat.threadId).request
    }
  }, [chat.status, chat.threadId, chat.key, chat.turns, chat.queuedInputs, chat.compacting, chat.queuePaused, running])

  const queuedInputCount = queue && !readOnly && !approvalRequest && !chat.pendingUserInput
    ? queue.queuedInputs.filter(isVisibleQueuedInput).length : 0

  const runtime = useMemo<ComposerRuntime>(() => ({
    turns: chat.turns,
    queue,
    running,
    interrupting: chat.interruptingTurnId != null,
    onStop: stop,
    contextUsage: chat.contextUsage,
    // A remote project's providers are read only while that project is in the foreground.
    showsProviderUsage: !chat.followed || !remoteWorkspace
  }), [chat.contextUsage, chat.followed, chat.interruptingTurnId, chat.turns, queue, remoteWorkspace, running, stop])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || (!running && !chat.compacting) || approvalRequest || chat.pendingUserInput) return
    event.preventDefault()
    event.stopPropagation()
    stop()
  }

  return (
    <ConversationFilesContext.Provider value={files}>
      <ImageReadScopeContext.Provider value={imageScope}>
        <ComposerDockProvider threadId={chat.key} workspacePath={workspacePath} remoteWorkspace={remoteWorkspace}>
        <div className={styles.root} data-conversation-surface="" data-side-chat={chat.key} onKeyDown={onKeyDown}>
          <SideChatTranscript
            chat={chat}
            running={running}
            readOnly={readOnly}
            focusRequest={focusRequest}
            queuedInputCount={queuedInputCount}
          />
          {readOnly ? null : <ComposerDock>{expired ? (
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
              sessionThreadId={chat.threadId}
              workspacePath={workspacePath}
              fileWorkspacePath={chat.effectiveWorkspacePath}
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
              } : { providerId: chat.providerId })}
            />
          )}</ComposerDock>}
        </div>
        </ComposerDockProvider>
      </ImageReadScopeContext.Provider>
    </ConversationFilesContext.Provider>
  )
}

function FollowedTurnArtifacts({ chatKey, turnIds }: { chatKey: string; turnIds: readonly string[] }): JSX.Element | null {
  const files = useContext(ConversationFilesContext)
  const turns = useSideChatStore(useShallow((state) =>
    state.chats.get(chatKey)?.turns.filter((turn) => turnIds.includes(turn.id)) ?? NO_TURNS))
  const workspacePath = files?.workspacePath
  const openPath = useConductorPreviewStore(({ preview }) => preview?.page.kind === 'file' ? preview.page.path : undefined)
  const rows = useMemo(() => filesForTurns(
    foldHistoryTurnDiffs(turns, deriveItemDiffs(turns, new Map(), workspacePath), new Map(), workspacePath),
    turns.map((turn) => turn.id)
  ), [turns, workspacePath])
  if (!files?.open) return null
  return <TurnArtifactCards rows={rows} workspacePath={files.workspacePath} openPath={openPath} onOpen={files.open} />
}

function SideChatTranscript({ chat, running, readOnly, focusRequest, queuedInputCount }: {
  chat: SideChat
  queuedInputCount: number
  running: boolean
  readOnly: boolean
  focusRequest?: number
}): JSX.Element {
  const t = useT()
  const { turns, live } = chat
  const { bottomClearancePx, scrollButtonBottomOffsetPx } = transcriptDockLayout(queuedInputCount)
  const responses = useMemo(() => placeResponses(turns, {
    shown: (turn) => !isEmptyCompletedTurn(turn) || turn.items.some(isVisibleUserMessage),
    separated: () => false
  }), [turns])
  const lastTurn = turns.at(-1)
  const contentLength = turns.length
    + (lastTurn?.items.length ?? 0)
    + (lastTurn?.items.reduce((total, item) => total + (item.text?.length ?? 0), 0) ?? 0)
    + (live?.text.length ?? 0)
  const { scrollRef, showScrollButton, jumpToBottom } = useAutoScroll(contentLength)
  const step = chat.followed && !readOnly && chat.status === 'ready' && lastTurn?.status === 'completed'
    ? turnNextStep(lastTurn.items)
    : null
  const previousFocus = useRef(focusRequest)
  useEffect(() => {
    if (focusRequest !== previousFocus.current && focusRequest != null && step?.blocked) jumpToBottom()
    previousFocus.current = focusRequest
  }, [focusRequest, jumpToBottom, step?.blocked])

  const renderTurnCompletion = useCallback(
    (turnIds: readonly string[]) => <FollowedTurnArtifacts chatKey={chat.key} turnIds={turnIds} />,
    [chat.key]
  )
  const imageScope = useContext(ImageReadScopeContext)
  const getConversationImages = useCallback(
    () => collectConversationImages(turns, { localFiles: !chat.remoteWorkspace, scope: imageScope ?? undefined }),
    [chat.remoteWorkspace, imageScope, turns]
  )

  const turnNodes = turns.map((turn, index) => {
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
        nextStep={isLastTurn && step && chat.threadId && (
          <NextStepBox
            key={step.callId}
            threadId={chat.threadId}
            step={step}
            onReply={(text) => useSideChatStore.getState().send(chat.key, { text, turnTrigger: DESKTOP_TURN_TRIGGERS.nextStep })}
          />
        )}
        renderTurnCompletion={chat.followed ? renderTurnCompletion : NO_TURN_COMPLETION}
      />
    )
  })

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
          <ConversationImagesContext.Provider value={getConversationImages}>
            <TranscriptTurnsContext.Provider value={turns}>
              <ConversationColumn className="dc-conversation-column-stack">
                {turnNodes}
                <div className="dc-conversation-bottom-clearance" style={{ height: bottomClearancePx }} aria-hidden="true" />
              </ConversationColumn>
            </TranscriptTurnsContext.Provider>
          </ConversationImagesContext.Provider>
        )}
      </div>
      {showScrollButton && (
        <ScrollToBottomButton onClick={jumpToBottom} working={running} bottomOffsetPx={scrollButtonBottomOffsetPx} />
      )}
    </div>
  )
}
