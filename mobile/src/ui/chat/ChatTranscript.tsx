import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView } from 'react-native'
import { KeyboardEvents, KeyboardStickyView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useComputerLink, useComputerSelector } from '../../app-state/SessionContext'
import type { Decision } from '../../core/decisions'
import { shallowEqual } from '../../core/selection'
import { computerStatus, isReachable, NO_SIGNALS, projectById, type ComputerState } from '../../core/state'
import { createTranscriptProjector } from '../../core/transcript'
import { createWorkingSubagentSelector } from '../../core/taskTree'
import type { ChangesProjector } from '../../core/turnChanges'
import { useI18n } from '../../i18n'
import { MascotNote } from '../mascot/Mascot'
import { Notice, PhoneButton, ReadOnlyNotice } from '../parts'
import { RefreshScrollView } from '../RefreshScrollView'
import { projectTitle } from '../rows'
import { RunningShimmer } from '../RunningShimmer'
import { metrics, type, useTheme } from '../theme'
import { TasksPill } from './BackgroundTasks'
import { ChangesOpenerContext } from './Changes'
import { CatchingUpRows } from './CatchingUpRows'
import { BAR_HEIGHT } from './ChatBar'
import { FileViewerContext } from './Chips'
import type { DecisionActions } from './DecisionBodies'
import { DecisionCard } from './DecisionCard'
import { ImageReaderContext, type ImageReader } from './Images'
import { NextStepContext } from './NextStepBox'
import { ScrollToBottom } from './ScrollToBottom'
import { LiveSignals, RetryContext, ThreadLinksContext, type ThreadLinks } from './TimelineMarkers'
import { isToolRow, useKeptWorkingLine } from './Transcript'
import { TranscriptRows } from './TranscriptRows'
import { TurnWorkContext } from './TurnWork'
import { useNextStep } from './useNextStep'
import { useOffscreenLines } from './useOffscreenLines'

const OLDER_THRESHOLD = 800
const LINE_GAP = 14

export const ChatTranscript = memo(function ChatTranscript({
  chatKey,
  projectId,
  inset,
  docked,
  live,
  ready,
  working,
  decision,
  decisionCount,
  actions,
  runningTasks,
  onTasks,
  openFile,
  imageReader,
  openChanges,
  changesProjector,
  threadLinks,
  retry,
}: {
  chatKey: string
  projectId: string
  inset: number
  docked: boolean
  live: boolean
  ready: boolean
  working: boolean
  decision: Decision | null
  decisionCount: number
  actions: DecisionActions
  runningTasks: number
  onTasks: () => void
  openFile: ((path: string) => void) | null
  imageReader: ImageReader
  openChanges: (turnIds: string[]) => void
  changesProjector: ChangesProjector
  threadLinks: ThreadLinks
  retry: (() => Promise<void>) | null
}) {
  const session = useComputerLink()
  const { t } = useI18n()
  const { colors } = useTheme()
  const selectTranscript = useCallback(
    (state: ComputerState) => {
      const detail = state.details[chatKey]
      return {
        history: detail?.history,
        todoPlan: detail?.todoPlan,
        planInput: detail?.planInput,
        closedNextStep: detail?.closedNextStep,
        loading: detail?.loading,
        loadingOlder: detail?.loadingOlder,
        workspacePath: detail?.effectiveWorkspacePath ?? null,
        profile: state.chats[chatKey]?.profileId ? (detail?.profileName ?? state.chats[chatKey].profileId) : null,
        signals: state.signals[chatKey],
        spawnedFrom: state.chats[chatKey]?.spawnedFrom ?? null,
        maintenance: state.chats[chatKey]?.runtime?.maintenanceKind,
        hasBackgroundWork: state.chats[chatKey]?.runtime?.hasBackgroundWork === true,
        computer: state.computer,
        status: computerStatus(state),
        project: projectById(state, projectId),
        phase: state.phases[projectId],
      }
    },
    [chatKey, projectId],
  )
  const slice = useComputerSelector(selectTranscript, shallowEqual)
  const selectWorkingAgents = useMemo(() => createWorkingSubagentSelector(), [])
  const workingAgentPaths = useComputerSelector(useCallback(
    (state: ComputerState) => selectWorkingAgents(state, chatKey), [selectWorkingAgents, chatKey],
  ))
  const projector = useMemo(() => createTranscriptProjector(changesProjector), [changesProjector])
  useEffect(() => () => projector.clear(), [projector])
  const transcript = useMemo(
    () =>
      slice.history
        ? projector.project(slice.history, slice.workspacePath, {
            stopped: slice.signals?.stopped,
            spawnedFrom: slice.spawnedFrom,
            workingAgentPaths,
            hasBackgroundWork: slice.hasBackgroundWork,
            todoPlan: slice.todoPlan,
            planInput: slice.planInput,
            closedNextStep: slice.closedNextStep,
          })
        : [],
    [slice.history, slice.workspacePath, slice.signals?.stopped, slice.spawnedFrom, workingAgentPaths, projector,
      slice.hasBackgroundWork, slice.todoPlan, slice.planInput, slice.closedNextStep],
  )
  const nextStep = useNextStep(chatKey, ready)
  const lines = useKeptWorkingLine(transcript, chatKey)
  const signals = slice.signals ?? NO_SIGNALS
  const liveSignals = !signals.compacting && slice.maintenance === 'compacting' ? { ...signals, compacting: 'manual' as const } : signals
  const compacting = liveSignals.compacting !== null
  const shownLines = useMemo(() => {
    if (compacting) return lines.filter((entry) => entry.kind !== 'thinking')
    return decision ? lines.map((entry) => (entry.kind === 'thinking' ? { ...entry, working: false } : entry)) : lines
  }, [lines, decision, compacting])
  const lastLine = shownLines.at(-1)
  const { rows, onLine, onWidth, onView } = useOffscreenLines(shownLines, LINE_GAP)
  const scroller = useRef<ScrollView>(null)
  const viewport = useRef(0)
  const pinned = useRef(true)
  const jumping = useRef(false)
  const covered = useRef(0)
  const keyboardMoving = useRef(false)
  const dragged = useRef(false)
  const lastScroll = useRef<NativeScrollEvent | null>(null)
  const [draggedAway, setDraggedAway] = useState(false)
  const bottomInset = useSafeAreaInsets().bottom
  const frame = useRef<number | null>(null)
  const [away, setAway] = useState(false)
  const projectName = slice.project ? projectTitle(slice.project, t) : ''
  const online = isReachable(slice.status)
  const stopped = online && slice.project !== undefined && !slice.project.running
  const olderCursor = slice.history?.olderCursor
  const workListeners = useRef(new Set<() => void>())
  const turnWork = useMemo(() => ({
    load: (turnId: string) => session.loadTurnItems(chatKey, turnId),
    loadItemDetail: (turnId: string, target: { itemId: string; callId?: string }) => session.loadItemDetail(chatKey, turnId, target),
    subscribe(listener: () => void) {
      workListeners.current.add(listener)
      return () => { workListeners.current.delete(listener) }
    },
  }), [session, chatKey])
  const loadOlder = useCallback(() => {
    if (olderCursor && !slice.loadingOlder && live) void session.loadOlder(chatKey).catch(() => undefined)
  }, [olderCursor, slice.loadingOlder, live, session, chatKey])
  const scrollToEnd = useCallback(() => {
    if (frame.current !== null) return
    frame.current = requestAnimationFrame(() => {
      frame.current = null
      if (pinned.current) scroller.current?.scrollToEnd({ animated: false })
    })
  }, [])
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
    },
    [],
  )
  const settle = useCallback(() => {
    if (!lastScroll.current) return
    const { contentSize, contentOffset, layoutMeasurement } = lastScroll.current
    const atEnd = contentSize.height + covered.current - contentOffset.y - layoutMeasurement.height < 48
    if (jumping.current && !atEnd) return
    jumping.current = false
    pinned.current = atEnd
    setAway(!atEnd)
  }, [])
  const loadNearby = () => {
    if (!lastScroll.current) return
    const { contentOffset, contentSize, layoutMeasurement } = lastScroll.current
    for (const listener of workListeners.current) listener()
    if (onView(contentOffset.y, layoutMeasurement.height, contentSize.height) && contentOffset.y < OLDER_THRESHOLD) loadOlder()
  }
  const track = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    lastScroll.current = nativeEvent
    if (keyboardMoving.current) return
    settle()
    loadNearby()
  }
  const keyboardSettled = useEffectEvent(loadNearby)
  // The scroller travels with the keyboard, so a position read on the way says nothing about where it ends.
  useEffect(() => {
    const start = () => {
      keyboardMoving.current = true
    }
    const end = ({ height }: { height: number }) => {
      keyboardMoving.current = false
      keyboardSettled()
      const next = Math.max(0, height - bottomInset)
      // A dialog that opens or closes reports the keyboard again although it did not move.
      if (next === covered.current && !dragged.current) return
      covered.current = next
      if (dragged.current) settle()
      else scrollToEnd()
      dragged.current = false
      setDraggedAway(false)
    }
    const listeners = [
      KeyboardEvents.addListener('keyboardWillShow', start),
      KeyboardEvents.addListener('keyboardWillHide', start),
      KeyboardEvents.addListener('keyboardDidShow', end),
      KeyboardEvents.addListener('keyboardDidHide', end),
    ]
    return () => listeners.forEach((listener) => listener.remove())
  }, [bottomInset, scrollToEnd, settle])
  return (
    <>
      <RefreshScrollView
        chatKey={chatKey}
        top={BAR_HEIGHT + 4}
        scrollRef={scroller}
        // A drag that closes the keyboard already moves the text, so the keyboard must not move it too.
        keyboard={{ offset: bottomInset, keyboardLiftBehavior: draggedAway ? 'never' : decision ? 'always' : 'whenAtEnd' }}
        style={styles.fill}
        contentContainerStyle={[styles.transcript, { paddingBottom: inset + (docked ? 32 : 16) }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={64}
        // Skips the notices, which come and go and so cannot hold the reading position.
        maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
        onScroll={track}
        onScrollBeginDrag={() => {
          jumping.current = false
          dragged.current = keyboardMoving.current || covered.current > 0
          if (dragged.current) setDraggedAway(true)
        }}
        onScrollEndDrag={track}
        onMomentumScrollEnd={track}
        onContentSizeChange={(_width, height) => {
          if (height < viewport.current + OLDER_THRESHOLD) loadOlder()
          scrollToEnd()
        }}
        onLayout={({ nativeEvent }) => {
          viewport.current = nativeEvent.layout.height
          onWidth(nativeEvent.layout.width)
          scrollToEnd()
        }}
      >
        <View collapsable={false} style={[styles.notices, !(slice.loadingOlder || !online || stopped) && styles.noNotices]}>
          {slice.loadingOlder ? (
            <RunningShimmer style={styles.older} textStyle={[type.meta, { color: colors.textDimmed }]}>
              {t('chat.loadingOlder')}
            </RunningShimmer>
          ) : null}
          {!online ? <ReadOnlyNotice status={slice.status} computer={slice.computer.name} /> : null}
          {stopped ? (
            <Notice
              icon="info"
              action={
                <PhoneButton
                  variant="outline"
                  compact
                  loading={slice.phase === 'starting'}
                  disabled={slice.status !== 'online'}
                  onPress={() => void session.startProject(projectId)}
                >
                  {t('notice.start')}
                </PhoneButton>
              }
            >
              {slice.phase === 'cantStart'
                ? t('project.cantStart', { computer: slice.computer.name, project: projectName })
                : t('notice.projectStopped', { project: projectName, computer: slice.computer.name })}
            </Notice>
          ) : null}
        </View>
        {transcript.length === 0 && slice.history && !slice.loading ? (
          <MascotNote moment="greeting" profile={slice.profile}>
            {t('newChat.runsOn', { computer: slice.computer.name, project: projectName })}
          </MascotNote>
        ) : null}
        <FileViewerContext.Provider value={openFile}>
          <ImageReaderContext.Provider value={imageReader}>
            <ChangesOpenerContext.Provider value={openChanges}>
              <ThreadLinksContext.Provider value={threadLinks}>
                <RetryContext.Provider value={retry}>
                  <NextStepContext.Provider value={nextStep}>
                    <TurnWorkContext.Provider value={turnWork}>
                      <TranscriptRows rows={rows} workspacePath={slice.workspacePath} onLine={onLine} />
                    </TurnWorkContext.Provider>
                  </NextStepContext.Provider>
                </RetryContext.Provider>
              </ThreadLinksContext.Provider>
            </ChangesOpenerContext.Provider>
          </ImageReaderContext.Provider>
        </FileViewerContext.Provider>
        {slice.loading && online && slice.project?.running && shownLines.length > 0 ? <CatchingUpRows /> : null}
        <LiveSignals signals={liveSignals} tight={lastLine?.kind === 'thinking' || isToolRow(lastLine)} />
        {decision ? (
          <View style={styles.decision}>
            {runningTasks > 0 ? (
              <View style={styles.decisionPills}>
                <TasksPill count={runningTasks} onPress={onTasks} />
              </View>
            ) : null}
            <DecisionCard key={decision.requestId} decision={decision} count={decisionCount} disabled={!ready} actions={actions} />
          </View>
        ) : null}
      </RefreshScrollView>
      <KeyboardStickyView pointerEvents="box-none" offset={{ opened: bottomInset }} style={StyleSheet.absoluteFill}>
        <ScrollToBottom
          visible={away}
          working={working}
          bottom={inset + 16}
          onPress={() => {
            jumping.current = true
            pinned.current = true
            setAway(false)
            scroller.current?.scrollToEnd({ animated: true })
          }}
        />
      </KeyboardStickyView>
    </>
  )
})

const styles = StyleSheet.create({
  fill: { flex: 1 },
  transcript: { flexGrow: 1, gap: LINE_GAP, paddingTop: BAR_HEIGHT + 20, paddingHorizontal: metrics.gutter, paddingBottom: 16 },
  notices: { gap: LINE_GAP },
  noNotices: { marginBottom: -LINE_GAP },
  decision: { marginTop: 'auto' },
  older: { alignSelf: 'center' },
  decisionPills: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: 12 },
})
