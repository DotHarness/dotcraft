import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ConductorPausedComposer } from '../conductor/ConductorControls'
import { ConductorIntro } from '../conductor/ConductorIntro'
import { ConductorTransitionShell } from '../conductor/ConductorTransitionShell'
import { useConductorByThread } from '../conductor/conductorThread'
import { spaceTintStyle } from '../conductor/SpaceMarker'
import type {
  DesktopPluginComposerSurfaceContext,
  DesktopPluginDispose,
  DesktopPluginEmptyConversationContext,
  DesktopPluginThreadSurfaceContext
} from '@dotcraft/plugin'
import { useT } from '../../contexts/LocaleContext'
import { useActiveSpace, useSpaceStore } from '../../stores/spaceStore'
import { useThreadStore } from '../../stores/threadStore'
import { selectLatestCreatePlanTurnId, useConversationStore, type PendingApproval } from '../../stores/conversationStore'
import { useConnectionStore } from '../../stores/connectionStore'
import { useThreadRestorationStore } from '../../stores/threadRestoration'
import { useUIStore } from '../../stores/uiStore'
import { ThreadHeader } from '../conversation/ThreadHeader'
import { MessageStream } from '../conversation/MessageStream'
import { ConversationColumn } from '../conversation/ConversationColumn'
import { ComposerDock, ComposerDockProvider } from '../conversation/imagePreview/composerDock'
import { ErrorBlock } from '../conversation/ErrorBlock'
import { InputComposer, type InputComposerSubmitPayload } from '../conversation/InputComposer'
import { PlanApprovalComposer } from '../conversation/PlanApprovalComposer'
import { RequestUserInputComposer } from '../conversation/RequestUserInputComposer'
import { ApprovalDecisionComposer } from '../conversation/ApprovalDecisionComposer'
import { ConversationWelcome } from '../conversation/ConversationWelcome'
import { useWelcomeContentRef } from '../conversation/welcomeBackdrop/WelcomeBackdrop'
import { ThreadCreatingContent } from '../conversation/ThreadCreatingContent'
import { WorktreeCreationCard } from '../worktreeCreation/WorktreeCreationCard'
import { useWorktreeCreationStore } from '../../stores/worktreeCreationStore'
import { useComposerDraftStore } from '../../stores/composerDraftStore'
import { useComposerContextStore } from '../../stores/composerContextStore'
import type { ComposerDraftSnapshot } from '../../utils/composerHistory'
import { mergeRestoredComposerDraft } from '../../utils/composerSubmission'
import type { Thread } from '../../types/thread'
import { useComposerModelControls } from '../conversation/useComposerModelControls'
import { AgentBuilderChatEmptyState } from '../agents/AgentBuilderChatEmptyState'
import { resolveComposerMascotEffectState } from '../conversation/composerMascotEffectState'
import {
  DesktopPluginConversationTabs,
  DesktopPluginConversationViewOutlet
} from '../desktopPlugins/DesktopPluginConversationView'
import { useDesktopPluginRegistry } from '../../plugins/desktopPluginRegistry'
import { DesktopPluginSurface } from '../desktopPlugins/DesktopPluginSurface'
import { ConversationAsideProvider, ConversationAsides } from '../conversation/conversationAside/ConversationAside'
import { useComposerProvider } from '../conversation/useComposerProvider'
import { Spinner } from '../ui/Spinner'
import { ComposerPetSurface } from '../../pet/gpu/AcceleratedPet'
import { isDefaultChatWorkspacePathCandidate } from '../../../shared/defaultChatWorkspace'
import { sameWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { useComposerSendScroll } from '../../hooks/useComposerSendScroll'
import { useFloatingChatContext } from '../../contexts/FloatingChatContext'
import { formatDurationShort } from '../../utils/formatDurationShort'

interface ConversationPanelProps {
  workspacePath?: string
  identityWorkspacePath?: string
  projectKey?: string
  remoteWorkspace?: boolean
  workspaceReady?: boolean
  onInteractionResponseAccepted?: () => void
  minimalComposer?: boolean
  mascotName?: string
  variant?: 'default' | 'agentBuilder'
  onBeforeSend?: () => Promise<void> | void
}

function approvalComposerKey(request: PendingApproval): string {
  return `${request.source ?? 'tool'}:${request.requestId || request.itemId || request.bridgeId}`
}

function useCompactWorkingPlaceholder(active: boolean, startedAtMs: number | null): string | undefined {
  const t = useT()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active, startedAtMs])

  if (!active) return undefined
  const elapsedMs = startedAtMs != null && Number.isFinite(startedAtMs) ? Math.max(0, now - startedAtMs) : 0
  if (elapsedMs < 1000) return t('conversation.working')
  return t('conversation.workingFor', { duration: formatDurationShort(elapsedMs) })
}

export function ConversationPanel(props: ConversationPanelProps): JSX.Element {
  return <ComposerPetSurface><ConversationPanelContent {...props} /></ComposerPetSurface>
}

function ConversationPanelContent({
  workspacePath = '',
  identityWorkspacePath,
  projectKey,
  remoteWorkspace = false,
  workspaceReady = true,
  onInteractionResponseAccepted,
  minimalComposer = false,
  mascotName,
  variant = 'default',
  onBeforeSend
}: ConversationPanelProps): JSX.Element {
  const t = useT()
  const floatingChat = useFloatingChatContext()
  const isAgentBuilder = variant === 'agentBuilder'
  const welcomeContentRef = useWelcomeContentRef()
  const [composerPrefillRequest, setComposerPrefillRequest] = useState<{ id: number; text: string } | null>(null)
  const activeThread = useThreadStore((s) => s.activeThread?.id === s.activeThreadId ? s.activeThread : null)
  const activeThreadId = useThreadStore((s) => s.activeThreadId)
  const conversationReady = useConversationStore.useThreadId() === activeThreadId
  const activeThreadLoadError = useThreadStore((s) => s.activeThreadLoadError)
  const openingSummary = useThreadStore((s) =>
    s.activeThreadId && s.activeThread?.id !== s.activeThreadId
      ? s.threadList.find((entry) => entry.id === s.activeThreadId) : undefined)
  const turns = useConversationStore((s) => s.turns)
  const turnStatus = useConversationStore((s) => conversationReady ? s.turnStatus : 'idle')
  const turnStartedAt = useConversationStore((s) => conversationReady ? s.turnStartedAt : null)
  const compactWorkingPlaceholder = useCompactWorkingPlaceholder(
    floatingChat.active && floatingChat.isCompact && floatingChat.working,
    turnStartedAt
  )
  const threadMode = useConversationStore((s) => conversationReady ? s.threadMode : 'agent')
  const pendingApproval = useConversationStore((s) => conversationReady ? s.pendingApproval : null)
  const genericApproval = useConversationStore((s) => conversationReady ? s.genericApproval : null)
  const conversationViews = useDesktopPluginRegistry((s) => s.conversationViews)
  const selectedConversationViewKey = useDesktopPluginRegistry((s) =>
    activeThreadId ? s.conversationSelections.get(activeThreadId) ?? null : null
  )
  const composerApproval = pendingApproval ?? genericApproval
  const pendingUserInput = useConversationStore((s) => conversationReady ? s.pendingUserInput : null)
  const latestCreatePlanTurnId = useConversationStore(selectLatestCreatePlanTurnId)
  const plan = useConversationStore((s) => s.plan)
  const connectionStatus = useConnectionStore((s) => s.status)
  const connectionErrorMessage = useConnectionStore((s) => s.errorMessage)
  const planApprovalDismissed = useUIStore((s) => s.planApprovalDismissed)
  const restoring = useThreadRestorationStore((s) => activeThreadId != null && s.restoringThreadId === activeThreadId)
  const runtime = useThreadStore((s) => activeThreadId ? s.runtimeSnapshots.get(activeThreadId) : undefined)
  const waitingForRequest = (runtime?.waitingOnApproval === true && pendingApproval == null)
    || (runtime?.waitingOnInput === true && pendingUserInput == null)
  const interactionLoading = restoring || waitingForRequest || (activeThreadId != null && !conversationReady)
  const pendingThreadCreation = useUIStore((s) => s.pendingThreadCreation)
  const setPendingThreadCreation = useUIStore((s) => s.setPendingThreadCreation)
  const pendingWelcomeTurn = useUIStore((s) => s.pendingWelcomeTurn)
  const enteringSpace = useSpaceStore((s) => s.entering)
  const activeSpace = useActiveSpace()
  const pendingProjectThreadOpen = useUIStore((s) => s.pendingProjectThreadOpen)
  const openingProjectThread = pendingProjectThreadOpen != null
    && sameWorkspaceProjectKey(pendingProjectThreadOpen.projectKey, projectKey)
  const protocolWorkspacePath = identityWorkspacePath || workspacePath
  const { scrollRequest, onOptimisticEcho } = useComposerSendScroll(
    projectKey ?? protocolWorkspacePath,
    activeThreadId,
    !isAgentBuilder && activeThread != null && selectedConversationViewKey == null
  )
  const threadStateWorkspacePath = activeThread?.workspacePath || protocolWorkspacePath
  const activeEffectiveWorkspacePath =
    activeThread?.effectiveWorkspacePath?.trim() || threadStateWorkspacePath
  const creating = !activeThread && !isAgentBuilder ? pendingThreadCreation : null
  const creatingThread: Thread | null = creating
    ? {
        id: creating.requestId,
        displayName: creating.threadName,
        status: 'active',
        originChannel: 'dotcraft-desktop',
        createdAt: new Date(creating.createdAt).toISOString(),
        lastActiveAt: new Date(creating.createdAt).toISOString(),
        workspacePath: creating.workspacePath,
        userId: 'local',
        metadata: {},
        configuration: creating.configuration,
        turns: []
      }
    : null
  const openingThread: Thread | null = !activeThread && !creating && !isAgentBuilder && openingSummary
    ? {
        ...openingSummary,
        workspacePath: openingSummary.workspacePath || protocolWorkspacePath,
        userId: openingSummary.userId ?? 'local',
        metadata: openingSummary.metadata ?? {},
        turns: []
      }
    : null
  const modelControls = useComposerModelControls({
    activeThread: activeThread ?? creatingThread ?? openingThread,
    activeThreadId
  })
  const composerProvider = useComposerProvider(modelControls.providerId)
  const mascotEffectState = resolveComposerMascotEffectState({
    modelName: modelControls.modelName,
    modelCatalog: modelControls.modelCatalog,
    reasoningValue: modelControls.reasoningValue,
    speedValue: modelControls.speedValue,
  })

  const showReconnectionBanner = connectionStatus === 'disconnected'
  const showPlanApproval = !isAgentBuilder
    && !interactionLoading
    && pendingUserInput == null
    && threadMode === 'plan'
    && turnStatus === 'idle'
    && composerApproval == null
    && latestCreatePlanTurnId != null
    && plan != null
    && planApprovalDismissed[latestCreatePlanTurnId] !== true

  const parkedWhileCreatingRef = useRef<ComposerDraftSnapshot | null>(null)
  const parkWhileCreating = useCallback((payload: InputComposerSubmitPayload): void => {
    const submitted: ComposerDraftSnapshot = {
      text: payload.text,
      segments: payload.segments,
      contexts: [],
      files: payload.files,
      images: payload.images
    }
    const parked = parkedWhileCreatingRef.current
    parkedWhileCreatingRef.current = parked ? mergeRestoredComposerDraft(parked, submitted) : submitted
  }, [])

  // The thread the user ends up on may not be the created one, but the draft belongs to it either way.
  useEffect(() => {
    const createdThreadId = pendingThreadCreation?.threadId
    if (!createdThreadId || !activeThread) return
    const parked = parkedWhileCreatingRef.current
    parkedWhileCreatingRef.current = null
    const draftStore = useComposerDraftStore.getState()
    const pendingDraft = draftStore.getDraft(pendingThreadCreation.requestId)
    if (pendingDraft) draftStore.clearDraft(pendingThreadCreation.requestId)
    const migrated = parked && pendingDraft
      ? mergeRestoredComposerDraft(parked, pendingDraft)
      : parked ?? pendingDraft
    if (migrated) {
      draftStore.saveDraft(createdThreadId, migrated)
      if (activeThread.id === createdThreadId) {
        useComposerContextStore.getState().requestRestore(createdThreadId, migrated)
      }
    }
    setPendingThreadCreation(null)
  }, [activeThread, pendingThreadCreation, setPendingThreadCreation])

  const thread = activeThread ?? creatingThread ?? openingThread
  const spaceTint = spaceTintStyle(useConductorByThread(thread?.id))
  const worktreeCreation = useWorktreeCreationStore((s) => (thread && !isAgentBuilder ? s.creations[thread.id] : undefined))
  const waitForWorktree = useCallback((): void => {
    throw new Error(t('worktreeCreation.composerBlocked'))
  }, [t])
  const waitForThread = useCallback((): void => {
    throw new Error(t('conversation.loadingThread'))
  }, [t])
  const [covers, setCovers] = useState(0)
  const cover = useCallback((): DesktopPluginDispose => {
    let held = true
    setCovers((count) => count + 1)
    return () => {
      if (!held) return
      held = false
      setCovers((count) => count - 1)
    }
  }, [])

  if (!creating && activeThreadId && activeThreadLoadError?.threadId === activeThreadId) {
    if (conversationReady && turns.length > 0) {
      return (
        <ConversationAsideProvider thread={null} style={floatingChat.active ? floatingPanelStyle : panelStyle}>
          <MessageStream key={activeThreadId} readOnly />
          <ConversationColumn>
            <ErrorBlock message={`${t('conversation.loadFailed')}\n${activeThreadLoadError.message}`} />
          </ConversationColumn>
        </ConversationAsideProvider>
      )
    }
    return (
      <div style={centeredStyle} role="alert">
        <div style={loadErrorTitleStyle}>{t('conversation.loadFailed')}</div>
        <div style={loadErrorDetailStyle}>{activeThreadLoadError.message}</div>
      </div>
    )
  }

  const conductorTransitioning = !isAgentBuilder
    && !floatingChat.active
    && !creating
    && (
      enteringSpace
      || (activeSpace != null && (!workspaceReady || activeThread?.id !== activeSpace || !conversationReady))
    )

  if (conductorTransitioning) return <ConductorTransitionShell />

  const loadingIndicator = (
    <div style={centeredStyle} role="status" aria-label={t(isAgentBuilder ? 'conversation.startingBuilder' : 'conversation.loadingThread')}>
      <span className="dc-delayed-reveal" style={openingIndicatorStyle}>
        <Spinner size={20} />
      </span>
    </div>
  )

  if (!workspaceReady && (thread || activeThreadId || pendingProjectThreadOpen)) return loadingIndicator

  if (!creating && !openingThread && (activeThreadId || openingProjectThread) && !activeThread) {
    return loadingIndicator
  }

  if (!thread) {
    return (
      <ConversationWelcome
        key={projectKey || protocolWorkspacePath}
        welcomeContentRef={welcomeContentRef}
        workspacePath={workspacePath}
        identityWorkspacePath={protocolWorkspacePath}
        projectKey={projectKey}
        remoteWorkspace={remoteWorkspace}
        workspaceReady={workspaceReady}
      />
    )
  }

  const threadName = thread.displayName ?? t('sidebar.newConversation')
  const hasContent = conversationReady && (turns.length > 0 || turnStatus === 'running')
  const viewportKey = JSON.stringify([projectKey ?? protocolWorkspacePath, thread.id])
  const selectedConversationView = !isAgentBuilder && selectedConversationViewKey
    ? conversationViews.find((view) => view.contributionKey === selectedConversationViewKey) ?? null
    : null
  const desktopPluginSurfaceContext: DesktopPluginComposerSurfaceContext = {
    workspacePath: threadStateWorkspacePath || null,
    threadId: thread.id,
    mode: threadMode,
    busy: turnStatus === 'running' || turnStatus === 'waitingInput',
    awaitingApproval: composerApproval != null || showPlanApproval,
    variant,
    minimalChrome: minimalComposer || isAgentBuilder,
    provider: composerProvider
  }
  const threadSurfaceContext: DesktopPluginThreadSurfaceContext | null =
    isAgentBuilder || creating || selectedConversationView || floatingChat.active
      ? null
      : {
          workspacePath: isDefaultChatWorkspacePathCandidate(threadStateWorkspacePath)
            ? null
            : desktopPluginSurfaceContext.workspacePath,
          threadId: thread.id,
          busy: desktopPluginSurfaceContext.busy
        }

  const covered = covers > 0 && !hasContent

  return (
    <ComposerDockProvider threadId={thread.id} workspacePath={activeEffectiveWorkspacePath} remoteWorkspace={remoteWorkspace}>
    <ConversationAsideProvider
      thread={threadSurfaceContext}
      style={{ ...(floatingChat.active ? floatingPanelStyle : panelStyle), ...spaceTint }}
    >
      {!isAgentBuilder && !covered && !floatingChat.active && (
        <ThreadHeader
          threadName={threadName}
          threadId={thread.id}
          workspacePath={activeEffectiveWorkspacePath}
          projectWorkspacePath={threadStateWorkspacePath}
          remoteWorkspace={remoteWorkspace}
          pluginSurfaceContext={threadSurfaceContext}
        />
      )}

      {showReconnectionBanner && (
        <div
          role="status"
          aria-live="polite"
          style={{
            padding: '8px 16px',
            backgroundColor: 'rgba(220,38,38,0.1)',
            borderBottom: '1px solid var(--error)',
            color: 'var(--error)',
            fontSize: '12px',
            fontWeight: 500,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexShrink: 0
          }}
        >
          <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: 'var(--error)', flexShrink: 0, animation: 'pulse 1.5s ease-in-out infinite' }} />
          {connectionErrorMessage || t('main.status.reconnecting')}
        </div>
      )}

      {thread.status === 'archived' && (
        <div
          role="status"
          style={{
            padding: '8px 16px',
            backgroundColor: 'rgba(160,160,160,0.1)',
            borderBottom: '1px solid var(--border-default)',
            color: 'var(--text-secondary)',
            fontSize: '12px',
            fontWeight: 500,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexShrink: 0
          }}
        >
          {t('conversation.archivedNotice')}
        </div>
      )}

      {!isAgentBuilder && !covered && !floatingChat.active && <DesktopPluginConversationTabs threadId={thread.id} />}

      {floatingChat.active && floatingChat.isCompact && !floatingChat.working && floatingChat.unread && floatingChat.latestPreview && (
        <button
          type="button"
          className="dc-floating-chat-compact-preview"
          data-testid="floating-chat-compact-preview"
          onClick={floatingChat.expand}
          aria-label={t('floatingChat.expand')}
        >
          <span className="dc-floating-chat-compact-preview__text">{floatingChat.latestPreview}</span>
        </button>
      )}

      <div
        className={floatingChat.active ? 'dc-floating-chat-stream-slot' : undefined}
        data-open={floatingChat.active ? (!floatingChat.isCompact ? 'true' : 'false') : undefined}
        aria-hidden={floatingChat.active && floatingChat.isCompact ? true : undefined}
        inert={floatingChat.active && floatingChat.isCompact ? true : undefined}
        style={floatingChat.active
          ? undefined
          : { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        {selectedConversationView ? (
          <DesktopPluginConversationViewOutlet
            contribution={selectedConversationView}
            threadId={thread.id}
          />
        ) : worktreeCreation || creating ? (
          <ThreadCreatingContent submission={creating}>
            {worktreeCreation && <WorktreeCreationCard creation={worktreeCreation} />}
          </ThreadCreatingContent>
        ) : !hasContent && pendingWelcomeTurn?.threadId === thread.id ? (
          <ThreadCreatingContent submission={pendingWelcomeTurn} />
        ) : !conversationReady || ((openingThread || restoring) && !hasContent) ? (
          loadingIndicator
        ) : hasContent ? (
          <MessageStream
            key={viewportKey}
            viewportKey={viewportKey}
            readOnly={restoring || Boolean(openingThread)}
            sendScrollRequest={scrollRequest}
            captureTurnSettings={modelControls.captureTurnSettings}
            persistentWorking={modelControls.reasoningValue === 'persistent'}
          />
        ) : isAgentBuilder ? (
          <AgentBuilderChatEmptyState
            onPick={(text) => {
              setComposerPrefillRequest({ id: Date.now(), text })
            }}
          />
        ) : (
          <EmptyConversation context={threadSurfaceContext} cover={cover} covered={covered} />
        )}
      </div>

      {covered ? null : (
      <ComposerDock>
      <ConductorPausedComposer threadId={thread.id}>
      {!restoring && composerApproval ? (
        <DesktopPluginSurface name="composer" context={desktopPluginSurfaceContext}>
          <ApprovalDecisionComposer
            key={approvalComposerKey(composerApproval)}
            request={composerApproval}
            onResponseAccepted={onInteractionResponseAccepted}
            mascotEffectState={mascotEffectState}
            desktopPluginSurfaceContext={desktopPluginSurfaceContext}
          />
        </DesktopPluginSurface>
      ) : !restoring && pendingUserInput ? (
        <DesktopPluginSurface name="composer" context={desktopPluginSurfaceContext}>
          <RequestUserInputComposer
            request={pendingUserInput}
            onResponseAccepted={onInteractionResponseAccepted}
            mascotEffectState={mascotEffectState}
            desktopPluginSurfaceContext={desktopPluginSurfaceContext}
          />
        </DesktopPluginSurface>
      ) : showPlanApproval && latestCreatePlanTurnId ? (
        <DesktopPluginSurface name="composer" context={desktopPluginSurfaceContext}>
          <PlanApprovalComposer
            threadId={thread.id}
            workspacePath={protocolWorkspacePath}
            turnId={latestCreatePlanTurnId}
            mascotEffectState={mascotEffectState}
            desktopPluginSurfaceContext={desktopPluginSurfaceContext}
          />
        </DesktopPluginSurface>
      ) : (
        <InputComposer
          threadId={thread.id}
          sessionThreadId={creating || worktreeCreation ? null : thread.id}
          submitOverride={creating ? parkWhileCreating : worktreeCreation ? waitForWorktree : openingThread || interactionLoading ? waitForThread : undefined}
          placeholder={worktreeCreation ? t('worktreeCreation.composerPlaceholder') : compactWorkingPlaceholder}
          workspacePath={threadStateWorkspacePath}
          fileWorkspacePath={activeEffectiveWorkspacePath}
          remoteWorkspace={remoteWorkspace}
          minimalChrome={minimalComposer || isAgentBuilder}
          mascotName={mascotName}
          variant={variant}
          prefillRequest={composerPrefillRequest}
          onBeforeSend={() => {
            if (floatingChat.active && floatingChat.isCompact) floatingChat.expand()
            return onBeforeSend?.()
          }}
          captureTurnSettings={modelControls.captureTurnSettings}
          onOptimisticEcho={onOptimisticEcho}
          modelName={modelControls.modelName}
          providerId={modelControls.providerId}
          providerOptions={modelControls.providerOptions}
          modelOptions={modelControls.modelOptions}
          modelCatalog={modelControls.modelCatalog}
          reasoningValue={modelControls.reasoningValue}
          speedValue={modelControls.speedValue}
          modelLoading={modelControls.modelLoading}
          modelDisabled={modelControls.modelDisabled}
          modelListUnsupportedEndpoint={modelControls.modelListUnsupportedEndpoint}
          modelCatalogError={modelControls.modelCatalogError}
          modelCatalogErrorMessage={modelControls.modelCatalogErrorMessage}
          onModelChange={modelControls.onModelChange}
          onSelectModelWithReasoning={modelControls.onSelectModelWithReasoning}
          onProviderChange={modelControls.onProviderChange}
          onReasoningChange={modelControls.onReasoningChange}
          onSpeedChange={modelControls.onSpeedChange}
          onModelCatalogRetry={modelControls.onModelCatalogRetry}
        />
      )}
      </ConductorPausedComposer>
      </ComposerDock>
      )}
    </ConversationAsideProvider>
    </ComposerDockProvider>
  )
}

const panelStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  height: '100%',
  background: 'transparent',
  overflow: 'hidden'
}

const floatingPanelStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  flex: '1 1 auto',
  minHeight: 0,
  background: 'transparent',
  overflow: 'hidden'
}

const openingIndicatorStyle: CSSProperties = { display: 'inline-flex', color: 'var(--text-secondary)' }

const loadErrorTitleStyle: CSSProperties = { color: 'var(--text-primary)', fontSize: 14, fontWeight: 500 }

const loadErrorDetailStyle: CSSProperties = {
  marginTop: 6,
  maxWidth: 480,
  padding: '0 16px',
  color: 'var(--text-secondary)',
  fontSize: 13,
  textAlign: 'center',
  overflowWrap: 'anywhere'
}

function EmptyConversation({ context, cover, covered }: {
  context: DesktopPluginThreadSurfaceContext | null
  cover: () => DesktopPluginDispose
  covered: boolean
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const workspacePath = context?.workspacePath ?? null
  const threadId = context?.threadId
  const busy = context?.busy ?? false
  const emptyContext = useMemo<DesktopPluginEmptyConversationContext | null>(
    () => threadId ? { workspacePath, threadId, busy, cover } : null,
    [workspacePath, threadId, busy, cover]
  )
  return (
    <div ref={ref} style={emptyConversationStyle}>
      {threadId && <ConductorIntro threadId={threadId} cover={cover} />}
      {emptyContext && <DesktopPluginSurface name="conversation.empty" context={emptyContext} />}
      {!covered && <ConversationAsides scrollRef={ref} />}
    </div>
  )
}

const centeredStyle: CSSProperties = {
  display: 'flex',
  flex: 1,
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'transparent'
}

const emptyConversationStyle: CSSProperties = { ...centeredStyle, position: 'relative' }
