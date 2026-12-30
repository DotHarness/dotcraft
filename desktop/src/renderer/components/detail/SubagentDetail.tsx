import { memo, useCallback, useLayoutEffect, useMemo } from 'react'
import { ChevronLeft } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useConnectionStore } from '../../stores/connectionStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { useConversationStore } from '../../stores/conversationStore'
import { isChildRuntimeRunning, isChildRuntimeWorking, type SubAgentChild } from '../../stores/subAgentStore'
import { useThreadStore } from '../../stores/threadStore'
import { useSubAgentTaskActivity } from '../../stores/subAgentTaskActivity'
import { loadTranscriptFileChanges, useSubAgentTranscriptStore, type SubAgentTranscript } from '../../stores/subAgentTranscriptStore'
import type { TranscriptLiveText } from '../../stores/subAgentTranscriptEvents'
import { useTranscriptViewport } from '../../hooks/useTranscriptViewport'
import type { TurnDiffSource } from '../../hooks/useTurnDiffActions'
import type { ConversationTurn } from '../../types/conversation'
import type { ThreadConfigurationWire } from '../../types/thread'
import { filesForTurns } from '../../stores/turnDiffs'
import { formatSubAgentMeta } from '../../utils/subAgentPresentation'
import { readReasoningObject } from '../conversation/modelReasoning'
import { attachmentImageScope, collectConversationImages, ConversationImagesContext, ImageReadScopeContext } from '../conversation/imagePreview/galleryImages'
import { ScrollToBottomButton } from '../conversation/ScrollToBottomButton'
import { TurnChangesCard } from '../conversation/TurnCompletionSummary'
import { TranscriptTurn } from '../conversation/TranscriptTurn'
import { placeResponses } from '../conversation/responseRuns'
import { isEmptyCompletedTurn } from '../../utils/turnPresentation'
import { TranscriptTurnsContext } from '../conversation/useWebCitationSources'
import { RobotAvatar } from '../agents/RobotAvatar'
import { IconButton } from '../ui/IconButton'
import { Skeleton } from '../ui/Skeleton'
import { SubagentRunningTasks } from './SubagentRunningTasks'
import styles from './SubagentDetail.module.css'


type Translate = (key: string, vars?: Record<string, string | number>) => string

export function SubagentDetail({ child, onBack }: { child: SubAgentChild; onBack: () => void }): JSX.Element {
  const t = useT()
  const childThreadId = child.childThreadId
  const transcript = useSubAgentTranscriptStore((s) => s.transcripts.get(childThreadId))
  const watchTranscript = useSubAgentTranscriptStore((s) => s.watchTranscript)
  const connected = useConnectionStore((s) => s.status === 'connected')
  const connectionEpoch = useConnectionStore((s) => s.connectionEpoch)
  const projectKey = useWorkspaceProjectsStore((s) => s.foregroundProjectId)
  const runtime = useThreadStore((s) => s.runtimeSnapshots.get(childThreadId))
  const reconciling = useSubAgentTaskActivity((s) => s.reconcilingThreads.has(childThreadId))
  const running = isChildRuntimeRunning(child, runtime)
  const working = isChildRuntimeWorking(child, runtime, reconciling)
  const viewportKey = JSON.stringify([projectKey, childThreadId])

  useLayoutEffect(() => {
    if (!connected) return
    return watchTranscript(childThreadId)
  }, [childThreadId, connected, connectionEpoch, projectKey, watchTranscript])

  const meta = formatSubAgentMeta({ agentRole: child.agentRole })
  const modelLabel = formatModelLabel(transcript?.configuration ?? null, t)

  return (
    <div className={styles.detail}>
      <div className={styles.header}>
        <IconButton
          icon={<ChevronLeft size={16} strokeWidth={1.8} aria-hidden />}
          label={t('subagentsPanel.back')}
          tooltipLabel={t('subagentsPanel.back')}
          tooltipPlacement="bottom"
          size={24}
          onClick={onBack}
        />
        <span className={styles.avatar}>
          <RobotAvatar name={child.nickname} size={24} />
        </span>
        <span className={styles.nameGroup}>
          <span className={styles.name}>{child.nickname}</span>
          {meta && <span className={styles.meta}>({meta})</span>}
        </span>
        {modelLabel && <span className={styles.model}>{modelLabel}</span>}
      </div>
      <SubagentTranscript key={viewportKey} viewportKey={viewportKey} childThreadId={childThreadId} transcript={transcript} running={running} working={working} />
    </div>
  )
}

function SubagentTranscript({
  childThreadId,
  viewportKey,
  transcript,
  running,
  working
}: {
  childThreadId: string
  viewportKey: string
  transcript: SubAgentTranscript | undefined
  running: boolean
  working: boolean
}): JSX.Element {
  const t = useT()
  const turns = transcript?.turns ?? []
  const live = transcript?.live ?? null
  const lastTurn = turns[turns.length - 1]
  const contentLength = turns.length
    + (lastTurn?.items.length ?? 0)
    + (lastTurn?.items.reduce((total, item) => total + (item.text?.length ?? 0), 0) ?? 0)
    + (live?.text.length ?? 0)
  const { scrollRef, showScrollButton, jumpToBottom } = useTranscriptViewport(contentLength, viewportKey, turns.length > 0)
  const loadEarlier = useSubAgentTranscriptStore((s) => s.loadEarlier)
  const onScroll = useCallback(() => {
    const viewport = scrollRef.current
    if (!viewport || viewport.scrollTop > 0 || transcript?.status !== 'ready') return
    const height = viewport.scrollHeight
    void loadEarlier(childThreadId).then(() => {
      if (scrollRef.current === viewport) viewport.scrollTop += viewport.scrollHeight - height
    }).catch(() => {})
  }, [childThreadId, loadEarlier, scrollRef, transcript?.status])
  const waiting = turns.length === 0 && (transcript == null
    || transcript.status === 'loading'
    || (transcript.status === 'ready' && working))
  const unavailable = !waiting && turns.length === 0
  const remoteWorkspaceActive = useConversationStore((s) => s.remoteWorkspaceActive)
  const connectionEpoch = useConnectionStore(state => state.connectionEpoch)
  const imageScope = useMemo(() => attachmentImageScope(childThreadId), [childThreadId, remoteWorkspaceActive, connectionEpoch])
  const getConversationImages = useCallback(
    () => collectConversationImages(transcript?.turns ?? [], { localFiles: !remoteWorkspaceActive, scope: imageScope }),
    [remoteWorkspaceActive, transcript?.turns, imageScope]
  )

  const turnDiffs = transcript?.turnDiffs
  const responses = useMemo(() => placeResponses(turns, {
    shown: (turn) => !isEmptyCompletedTurn(turn, (turnDiffs?.get(turn.id)?.files.length ?? 0) > 0),
    separated: () => false
  }), [turns, turnDiffs])

  return (
    <div className={styles.viewport}>
      <div ref={scrollRef} onScroll={onScroll} className={`${styles.transcript} dc-scrollbar-stable`}>
        {waiting ? (
          <TranscriptSkeleton label={t('subagentsPanel.transcriptLoading')} />
        ) : unavailable ? (
          <p className={styles.notice}>{t('subagentsPanel.transcriptUnavailable')}</p>
        ) : (
          <div className={styles.transcriptContent}>
            <ImageReadScopeContext.Provider value={imageScope}>
            <ConversationImagesContext.Provider value={getConversationImages}>
              <TranscriptTurnsContext.Provider value={turns}>
                {turns.map((turn, index) => {
                  const isLastTurn = index === turns.length - 1
                  const response = responses.get(turn.id)
                  return (
                    <SubagentTurn
                      key={turn.id}
                      childThreadId={childThreadId}
                      turn={turn}
                      leadingTurns={response?.leading}
                      absorbed={response?.absorbed === true}
                      isLastTurn={isLastTurn}
                      running={running && isLastTurn}
                      live={isLastTurn ? live : null}
                    />
                  )
                })}
              </TranscriptTurnsContext.Provider>
            </ConversationImagesContext.Provider>
            </ImageReadScopeContext.Provider>
          </div>
        )}
        <SubagentRunningTasks threadId={childThreadId} />
      </div>
      {showScrollButton && <ScrollToBottomButton onClick={jumpToBottom} working={working} />}
    </div>
  )
}

const SubagentTurn = memo(function SubagentTurn({
  childThreadId,
  turn,
  leadingTurns,
  absorbed,
  isLastTurn,
  running,
  live
}: {
  childThreadId: string
  turn: ConversationTurn
  leadingTurns?: readonly ConversationTurn[]
  absorbed: boolean
  isLastTurn: boolean
  running: boolean
  live: TranscriptLiveText | null
}): JSX.Element {
  const renderTurnCompletion = useCallback(
    (turnIds: readonly string[]) => <SubagentTurnChanges childThreadId={childThreadId} turnIds={turnIds} />,
    [childThreadId]
  )
  return (
    <TranscriptTurn
      threadId={childThreadId}
      turn={turn}
      leadingTurns={leadingTurns}
      absorbed={absorbed}
      isLastTurn={isLastTurn}
      running={running}
      live={live}
      renderTurnCompletion={renderTurnCompletion}
    />
  )
})

function SubagentTurnChanges({ childThreadId, turnIds }: { childThreadId: string; turnIds: readonly string[] }): JSX.Element | null {
  const turnDiffs = useSubAgentTranscriptStore((s) => s.transcripts.get(childThreadId)?.turnDiffs)
  const rows = useMemo(() => turnDiffs ? filesForTurns(turnDiffs, turnIds) : [], [turnDiffs, turnIds])
  const childWorkspacePath = useSubAgentTranscriptStore((s) => s.transcripts.get(childThreadId)?.workspacePath)
  const parentWorkspacePath = useConversationStore((s) => s.workspacePath)
  const source = useMemo<TurnDiffSource>(() => ({
    loadFileChanges: loadTranscriptFileChanges,
    rows: (id) => useSubAgentTranscriptStore.getState().transcripts.get(childThreadId)?.turnDiffs.get(id)?.files ?? [],
    setStatus: (id, key, status) =>
      useSubAgentTranscriptStore.getState().setTurnFileStatus(childThreadId, id, key, status)
  }), [childThreadId])
  return (
    <TurnChangesCard
      turnIds={turnIds}
      rows={rows}
      workspacePath={childWorkspacePath || parentWorkspacePath}
      source={source}
    />
  )
}

function TranscriptSkeleton({ label }: { label: string }): JSX.Element {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={styles.skeleton}>
      <Skeleton width="64%" height={36} radius={16} style={{ alignSelf: 'flex-end' }} />
      <Skeleton width="92%" />
      <Skeleton width="86%" />
      <Skeleton width="54%" />
    </div>
  )
}

function formatModelLabel(configuration: ThreadConfigurationWire | null, t: Translate): string | null {
  const model = configuration?.model ?? configuration?.Model
  if (!model) return null
  const reasoning = readReasoningObject(configuration?.reasoning ?? configuration?.Reasoning)
  return reasoning?.enabled ? `${model} · ${t(`composer.reasoning.${reasoning.effort}`)}` : model
}
