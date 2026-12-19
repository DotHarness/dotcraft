import { savePlainComposerDraft } from '../../utils/plainComposerDraft'
import type { ComposerWindow } from './composerFocus'
import { hasPendingPastedText, usePastedText } from './usePastedText'
import { buildComposerHistory, queuedInputToComposerDraft, linearLengthOfComposerEntry, type ComposerHistoryEntry, type ComposerDraftSnapshot } from '../../utils/composerHistory'
import { useComposerContextStore } from '../../stores/composerContextStore'
import { useRef, useState, useCallback, useEffect, useLayoutEffect, useMemo, type CSSProperties } from 'react'
import type { DesktopPluginComposerSurfaceContext } from '@dotcraft/plugin'
import { Bot, ChevronsDown, FileText, Infinity as InfinityIcon, ListChecks, MessagesSquare, RefreshCw, Target } from 'lucide-react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useFloatingChatContext } from '../../contexts/FloatingChatContext'
import { useConversationStore } from '../../stores/conversationStore'
import { sendComposerFollowUp } from '../../utils/composerFollowUp'
import { ComposerAsyncQuestionDock, useComposerAsyncQuestions } from './AsyncQuestionDock'
import { useAsyncQuestionStore } from '../../stores/asyncQuestionStore'
import { asyncQuestionStoreKey, parseAsyncQuestionReply } from '../../utils/asyncQuestions'
import { enqueueTurn } from '../../utils/enqueueTurn'
import { addToast } from '../../stores/toastStore'
import { useUIStore } from '../../stores/uiStore'
import { useConnectionStore } from '../../stores/connectionStore'
import { useBuiltinCommandAvailability } from '../../hooks/useBuiltinCommandAvailability'
import { requestThreadModeChange } from '../../hooks/useActiveThreadModeSync'
import { useSkillsStore } from '../../stores/skillsStore'
import { useThreadStore } from '../../stores/threadStore'
import {
  useComposerDraftStore,
  threadComposerDraftHasContent,
  type ThreadComposerDraft,
  type ThreadComposerDraftInput
} from '../../stores/composerDraftStore'

import type { ComposerDraftSegment } from '../../types/composerDraft'
import type {
  ComposerFileAttachment,
  ImageAttachment,
  InputPart,
  QueuedTurnInput
} from '../../types/conversation'
import { startTurnWithOptimisticUI } from '../../utils/startTurn'
import { markUserMessageSent } from '../../utils/userMessageEntrance'
import type { TurnModelSettings } from '../../utils/turnModelSettings'
import { mergeVisibleQueueOrder } from '../../utils/visibleUserMessage'
import { useIsConductorThread } from '../conductor/conductorThread'
import { canOpenSideChat as canOpenSideChatNow, openSideChat, parseSideSlashCommand, useCanOpenSideChat, withoutSideCommand } from '../../utils/sideChat'
import { useFailedTurnResume } from './useFailedTurnResume'
import { useComposerRunState, type ComposerRuntime } from './useComposerRunState'
import { emptyComposerDraftSnapshot, mergeRestoredComposerDraft } from '../../utils/composerSubmission'
import { expandInitCommand } from '../../utils/initCommand'
import { executeReloadSkills } from '../../utils/reloadSkillsCommand'
import { useComposerMascot } from './useComposerMascot'
import { useLinkedChatMascot } from './useLinkedChatMascot'
import { usePromptSuggestion } from './usePromptSuggestion'
import { useComposerFileReferenceRequest } from './useComposerFileReferenceRequest'
import { useComposerImageAttachmentRequest } from './useComposerImageAttachmentRequest'
import { buildComposerInputParts } from '../../utils/composeInputParts'
import { compactThreadContext } from '../../utils/manualCompaction'
import { interruptTurn } from '../../utils/interruptTurn'
import { buildGoalObjective, parseGoalSlashCommand, type GoalSlashCommand } from '../../utils/threadGoal'
import { useComposerAttachments } from './useComposerAttachments'
import { captureComposerAttachmentTarget, prepareComposerAttachments, describeComposerAttachmentError } from '../../utils/prepareComposerAttachments'
import { droppedWebLink, insertDroppedLink } from './composerLinkDrop'
import { PendingMessageIndicator } from './PendingMessageIndicator'
import { RichInputArea, type ComposerSubmitOptions, type RichInputAreaHandle } from './RichInputArea'
import { registerComposerSend } from './composerSend'
import { AttachmentStrip } from './AttachmentStrip'
import { ComposerContextAttachments } from './ComposerContextAttachments'
import { FileSearchPopover } from './FileSearchPopover'
import { useComposerThreadReferences } from './useComposerThreadReferences'
import { useComposerProjectMentions } from './useComposerProjectMentions'
import { useComposerBrowserMentions } from './useComposerBrowserMentions'
import { useComposerPluginMentions } from './useComposerPluginMentions'
import { mentionedProjectIds } from '../../utils/projectReferences'
import { mentionedThreadIds } from '../../utils/threadReferences'
import { CommandSearchPopover, type SlashSystemActionInfo } from './CommandSearchPopover'
import { useSlashSkills } from './useSlashSkills'
import { CREATOR_SYSTEM_ACTION_ID, isCreatorSlashCommand, useThreadComposerCreator } from './useComposerCreator'
import { useSubagentChatSignal } from '../featureGuides/guides'
import { GoalComposePill } from './GoalComposePill'
import { ThreadGoalRail } from './ThreadGoalRail'
import { GoalEditDialog, GoalReplaceConfirmDialog, GoalResumeConfirmDialog } from './GoalDialogs'
import { useThreadGoalControls } from './useThreadGoalControls'
import { ModelPicker, type ReasoningQuickValue } from './ModelPicker'
import { useComposerPreferencesStore } from '../../stores/composerPreferencesStore'
import { PersistentModelPickerPopover } from './PersistentModelPickerPopover'
import {
  PERSISTENT_SYSTEM_ACTION_ID,
  findPersistentModels,
  isPersistentSlashCommand,
  modelSupportsPersistent
} from './persistentSlashCommand'
import type { InferenceSpeedWire, ModelCatalogItem } from '../../stores/modelCatalogStore'
import { useProviderSummary } from '../../stores/providersStore'
import { ProviderUsageBadge } from './ProviderUsageBadge'
import { ComposerCommandTrigger } from './ComposerCommandTrigger'
import { ContextUsageRing, ThreadContextUsageRing } from './ContextUsageRing'
import { ApprovalPolicyPicker } from './ApprovalPolicyPicker'
import { QueuedInputDock } from './QueuedInputDock'
import { SideChatFeatureGuide } from '../featureGuides/SideChatFeatureGuide'
import { AutoCompactFeatureGuide } from '../featureGuides/AutoCompactFeatureGuide'
import { useQueuedInputEditing } from './useQueuedInputEditing'
import { usePausedQueueActions } from './usePausedQueueActions'
import {
  ComposerCustomProfileLabel,
  ComposerPlanModeLabel,
  ComposerShell,
  composerModelPillStyle
} from './ComposerShell'
import { ComposerSubmitButton } from './ComposerSubmitButton'
import { ProfilePickerPopover } from './ProfilePickerPopover'
import { ComposerWorkspaceFooter } from './ComposerWorkspaceFooter'
import { useWorktreeRecovery } from './useWorktreeRecovery'
import { WorktreeRecoveryRail } from './WorktreeRecoveryRail'
import { useResolvedProfileName } from '../../stores/agentProfileNameStore'
import { ACTION_SHORTCUTS } from '../ui/shortcutKeys'
import { useChoiceDialog } from '../ui/ConfirmDialog'
import { ConversationColumn } from './ConversationColumn'
import { resolveComposerMascotEffectState } from './composerMascotEffectState'
import { ComposerVoiceInputStatus, LiveTranscriptEditorFrame, VoiceInputControl } from './VoiceInputControl'
import { useComposerProvider } from './useComposerProvider'
import { richInputVoiceLive } from './richInputDictation'
import { registerComposerVoiceTarget } from '../../voice/composerDraftBridge'
import { shouldUseCompactVoiceFooter, useVoiceStore, voiceProcessingIntent } from '../../voice/voiceStore'
import {
  executeDesktopPluginCommand,
  isDesktopPluginContributionAvailable,
  useDesktopPluginRegistry
} from '../../plugins/desktopPluginRegistry'
import { DesktopPluginSurface } from '../desktopPlugins/DesktopPluginSurface'
import {
  ComposerStatusContent,
  ComposerToolbarLeadingSlots,
  ComposerToolbarTrailingSlots
} from './ComposerSurfaceSlots'

const MAX_TEXT_LENGTH = 100_000

export interface InputComposerSubmitPayload {
  text: string
  segments: ComposerDraftSegment[]
  files: ComposerFileAttachment[]
  images: ImageAttachment[]
  contexts: import('../../../shared/composerContext').ComposerContextRecord[]
  inputParts: InputPart[]
  visibleText: string
  bodyText: string
}

interface InputComposerProps {
  threadId: string
  /** Thread state/identity workspace path. Worktree threads still belong to this root. */
  workspacePath: string
  /** File browsing and local attachment root. Worktree threads use effectiveWorkspacePath here. */
  fileWorkspacePath?: string
  modelName?: string
  providerId?: string
  providerOptions?: Array<{ id: string; displayName: string }>
  modelOptions?: string[]
  modelCatalog?: ModelCatalogItem[]
  reasoningValue?: ReasoningQuickValue
  speedValue?: InferenceSpeedWire
  modelLoading?: boolean
  modelDisabled?: boolean
  remoteWorkspace?: boolean
  modelListUnsupportedEndpoint?: boolean
  modelCatalogError?: boolean
  modelCatalogErrorMessage?: string | null
  onModelChange?: (model: string) => void
  onSelectModelWithReasoning?: (model: string, reasoning: ReasoningQuickValue) => void
  onProviderChange?: (providerId: string) => void
  onReasoningChange?: (value: ReasoningQuickValue) => void
  onSpeedChange?: (value: InferenceSpeedWire) => void
  onModelCatalogRetry?: () => void
  minimalChrome?: boolean
  mascotName?: string
  variant?: 'default' | 'agentBuilder' | 'sideChat'
  placeholder?: string
  /** One-shot text injection request from an external empty state or suggestion. */
  prefillRequest?: { id: number; text: string } | null
  onBeforeSend?: () => Promise<void> | void
  captureTurnSettings?: () => Promise<TurnModelSettings>
  onOptimisticEcho?: () => void
  /** The caller owns submission; the composer still serializes input and restores failed drafts. */
  submitOverride?: (payload: InputComposerSubmitPayload) => Promise<void> | void
  /** The Session thread behind a Composer whose caller owns submission. */
  sessionThreadId?: string | null
  runtime?: ComposerRuntime
  focusRequest?: number
  /** Discards voice work when this pre-thread Composer unmounts. */
  transientVoiceOrigin?: boolean
  dockPadding?: CSSProperties['padding']
}

export function InputComposer(props: InputComposerProps): JSX.Element {
  const threadMode = useConversationStore((state) => state.threadMode)
  const turnStatus = useConversationStore((state) => state.turnStatus)
  const maintenanceKind = useConversationStore((state) => state.maintenanceKind)
  const hasSubmitOverride = props.submitOverride !== undefined
  const waitingForInput = !hasSubmitOverride && turnStatus === 'waitingInput'
  const provider = useComposerProvider(props.providerId, props.threadId)
  const context = {
    workspacePath: props.workspacePath || null,
    threadId: hasSubmitOverride ? props.sessionThreadId ?? null : props.threadId,
    mode: hasSubmitOverride ? 'agent' : threadMode,
    busy: hasSubmitOverride
      ? props.runtime?.running === true
      : turnStatus === 'running' || waitingForInput || maintenanceKind === 'compacting',
    awaitingApproval: !hasSubmitOverride && turnStatus === 'waitingApproval',
    variant: props.variant === 'agentBuilder' ? 'agentBuilder' : 'default',
    minimalChrome: props.minimalChrome ?? false,
    provider
  } as const

  return (
    <DesktopPluginSurface name="composer" context={context}>
      <InputComposerCore key={props.threadId} {...props} desktopPluginSurfaceContext={context} />
    </DesktopPluginSurface>
  )
}

interface InputComposerCoreProps extends InputComposerProps {
  desktopPluginSurfaceContext: DesktopPluginComposerSurfaceContext
}

function InputComposerCore({
  threadId,
  workspacePath,
  fileWorkspacePath,
  modelName = 'Default',
  providerId,
  providerOptions = [],
  modelOptions = [],
  modelCatalog = [],
  reasoningValue = 'off',
  speedValue = 'standard',
  modelLoading = false,
  modelDisabled = false,
  remoteWorkspace = false,
  modelListUnsupportedEndpoint = false,
  modelCatalogError = false,
  modelCatalogErrorMessage = null,
  onModelChange,
  onSelectModelWithReasoning,
  onProviderChange,
  onReasoningChange,
  onSpeedChange,
  onModelCatalogRetry,
  minimalChrome = false,
  mascotName,
  variant = 'default',
  placeholder,
  prefillRequest = null,
  onBeforeSend,
  captureTurnSettings,
  onOptimisticEcho,
  submitOverride,
  runtime,
  focusRequest,
  transientVoiceOrigin = false,
  dockPadding = composerDockStyle.padding,
  desktopPluginSurfaceContext
}: InputComposerCoreProps): JSX.Element {
  const t = useT()
  const floatingInline = useFloatingChatContext().active
  const isAgentBuilder = variant === 'agentBuilder'
  const isSideChat = variant === 'sideChat'
  const ownsThreadControls = !isAgentBuilder && !isSideChat
  const conductor = useIsConductorThread(threadId)
  const ownsModeControls = ownsThreadControls && !conductor
  const hasSubmitOverride = submitOverride !== undefined
  const [initialDraft] = useState<ThreadComposerDraft | null>(() => {
    if (!isSideChat && useUIStore.getState().composerPrefill) return null
    const draft = useComposerDraftStore.getState().getDraft(threadId)
    return draft && threadComposerDraftHasContent(draft) ? draft : null
  })
  const [images, setImages] = useState<ImageAttachment[]>(() => [...(initialDraft?.images ?? [])])
  const [files, setFiles] = useState<ComposerFileAttachment[]>(() => [...(initialDraft?.files ?? [])])
  const [atQuery, setAtQuery] = useState<string | null>(null)
  const [mentionDismissed, setMentionDismissed] = useState(false)
  const [slashQuery, setSlashQuery] = useState<string | null>(null)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const [commandQuery, setCommandQuery] = useState<string | null>(null)
  const [skillQuery, setSkillQuery] = useState<string | null>(null)
  const [skillDismissed, setSkillDismissed] = useState(false)
  const [goalComposeMode, setGoalComposeMode] = useState(false)
  const [profilePickerOpen, setProfilePickerOpen] = useState(false)
  const [persistentPickerOpen, setPersistentPickerOpen] = useState(false)
  const visibleReasoningEfforts = useComposerPreferencesStore((s) => s.visibleReasoningEfforts)
  const persistentSettingEnabled = visibleReasoningEfforts.includes('persistent')
  const persistentModels = useMemo(() => findPersistentModels(modelCatalog), [modelCatalog])
  const [dragOver, setDragOver] = useState(false)
  const [dragOverThread, setDragOverThread] = useState(false)
  const [editorFocused, setEditorFocused] = useState(false)
  /** Bumps on rich-input edits so `canSend` re-evaluates from ref (contentEditable has no React state). */
  const [contentRevision, setContentRevision] = useState(0)
  const [historyCursor, setHistoryCursor] = useState<number | null>(null)
  const [mascotBounce, setMascotBounce] = useState(0)
  const richRef = useRef<RichInputAreaHandle>(null)
  const voiceLive = useMemo(() => richInputVoiceLive(richRef), [])
  const [hydratedThreadId, setHydratedThreadId] = useState<string | null>(null)
  const [appliedPrefillRequestId, setAppliedPrefillRequestId] = useState<number | null>(null)
  const threadReferences = useComposerThreadReferences(threadId, richRef, { crossProject: conductor })
  const projectMentions = useComposerProjectMentions(conductor && Boolean(threadReferences.mentions), richRef)
  const browserMentions = useComposerBrowserMentions(richRef)
  const pluginMentions = useComposerPluginMentions(richRef)
  const sendInFlightRef = useRef(false)
  const pendingModeChangeRef = useRef<Promise<unknown> | null>(null)
  const applyingHistoryRef = useRef(false)
  const historyDraftRef = useRef<ComposerDraftSnapshot | null>(null)
  // Latest composer contents, mirrored from change handlers so the per-thread
  // draft can be saved on unmount even after `richRef` has been detached.
  const latestDraftRef = useRef<ComposerDraftSnapshot>(
    initialDraft
      ? {
          clientUserMessageId: initialDraft.clientUserMessageId,
          text: initialDraft.text,
          contexts: initialDraft.contexts,
          segments: [...initialDraft.segments],
          files: [...initialDraft.files],
          images: [...initialDraft.images]
        }
      : emptyComposerDraftSnapshot()
  )
  const capabilities = useConnectionStore((s) => s.capabilities)
  const effectiveFileWorkspacePath = fileWorkspacePath ?? workspacePath
  const activeThread = useThreadStore((s) => s.activeThread?.id === threadId ? s.activeThread : null)
  const worktreeRecovery = useWorktreeRecovery(activeThread, !hasSubmitOverride && !isAgentBuilder)
  const voiceRecording = useVoiceStore((state) => state.recording?.threadId === threadId)
  const voiceIntent = useVoiceStore((state) => voiceProcessingIntent(state.snapshot, state.finalizing, threadId))
  const voiceProcessing = voiceIntent != null
  const compactVoiceFooter = useVoiceStore((state) => shouldUseCompactVoiceFooter(
    state.snapshot,
    state.recording?.threadId,
    state.finalizing?.threadId,
    threadId
  ))

  const activeUsageProvider = useProviderSummary(desktopPluginSurfaceContext.provider?.id)

  const {
    turns,
    historyTurns,
    turnStatus,
    activeTurnId,
    visiblePendingMessage,
    visibleQueuedInputs,
    stopping,
    isRunning,
    isWaitingApproval,
    isWaitingInput,
    isMaintenanceActive,
    isBusyForInput,
    queuePaused,
    followUpMode
  } = useComposerRunState(hasSubmitOverride, runtime)
  const rawMascotInteraction = useComposerMascot({ threadId, workspacePath })
  useSubagentChatSignal(threadId)
  const linkedMascot = useLinkedChatMascot(threadId ?? null)
  const mascotInteraction = hasSubmitOverride
    ? undefined
    : rawMascotInteraction?.bubble ? rawMascotInteraction : linkedMascot.interaction ?? rawMascotInteraction
  const threadMode = useConversationStore((s) => s.threadMode)
  const setThreadMode = useConversationStore((s) => s.setThreadMode)
  const composerPrefill = useUIStore((s) => isSideChat ? null : s.composerPrefill)
  const canUseCommandPicker = capabilities?.commandManagement === true
  const canUseSkillPicker = capabilities?.skillsManagement === true
  const canUseThreadGoals = ownsModeControls && capabilities?.threadGoals === true
  const goalControls = useThreadGoalControls({ threadId, canUseThreadGoals })
  const currentGoal = goalControls.currentGoal
  const showGoalRail = canUseThreadGoals && !isAgentBuilder && currentGoal != null && currentGoal.status !== 'complete'
  const activeTurn = hasSubmitOverride
    ? runtime?.turns[runtime.turns.length - 1]
    : turns.find((turn) => turn.id === activeTurnId) ?? turns[turns.length - 1]
  const asyncQuestions = useComposerAsyncQuestions(activeTurn)
  const hasBackgroundActivityDock = visibleQueuedInputs.length > 0 || showGoalRail
  const locale = useLocale()
  const choose = useChoiceDialog()
  const activeMainView = useUIStore((s) => s.activeMainView)
  const desktopCommandContributions = useDesktopPluginRegistry((s) => s.commands)
  const canUseManualCompaction = ownsThreadControls && capabilities?.manualCompaction === true
  const turnsLength = turns.length
  const canCompactCurrentThread = canUseManualCompaction && turnsLength > 0 && turnStatus === 'idle' && !isMaintenanceActive
  const canUseSystemActions = ownsThreadControls
  const canOpenSideChat = useCanOpenSideChat() && !hasSubmitOverride && !conductor
  const canUseAgentProfiles = ownsModeControls && capabilities?.agentProfileManagement === true
  const rawProfileId = (activeThread?.configuration as Record<string, unknown> | null | undefined)?.agentProfileId
  const activeProfileId = typeof rawProfileId === 'string' && rawProfileId.length > 0 ? rawProfileId : undefined
  const hasProfile = activeProfileId !== undefined
  const creatorControls = useThreadComposerCreator(threadId, ownsModeControls)
  const resolvedProfileName = useResolvedProfileName(activeProfileId, workspacePath)
  const effectiveMascotName = mascotName ?? resolvedProfileName
  const desktopCommandContext = useMemo(() => ({
    workspacePath: workspacePath || null,
    threadId,
    viewId: activeMainView
  }), [activeMainView, threadId, workspacePath])
  const desktopCommands = useMemo(
    () => isSideChat ? [] : desktopCommandContributions.filter((command) =>
      isDesktopPluginContributionAvailable(command, desktopCommandContext)),
    [desktopCommandContext, desktopCommandContributions, isSideChat]
  )
  const canUseSlashPicker = canUseCommandPicker
    || canUseSkillPicker
    || canUseThreadGoals
    || canUseSystemActions
    || desktopCommands.length > 0
  const showMentionPopover = atQuery !== null && !mentionDismissed && !remoteWorkspace
  const normalizedSlashQuery = slashQuery?.toLowerCase() ?? null
  const isAgentBuilderModeSlashQuery = isAgentBuilder
    && (normalizedSlashQuery === 'plan' || normalizedSlashQuery === 'agent')
  const isExactSystemSlashQuery = ownsThreadControls
    && (normalizedSlashQuery === 'compact'
      || normalizedSlashQuery === 'reload-skills'
      || (ownsModeControls && (normalizedSlashQuery === 'plan' || normalizedSlashQuery === 'agent' || normalizedSlashQuery === 'init')))
  const showSlashPopover = slashQuery !== null && !slashDismissed && canUseSlashPicker && !isExactSystemSlashQuery && !isAgentBuilderModeSlashQuery
  const showCommandQueryPopover = commandQuery !== null && canUseSlashPicker
  const showCommandPopover = showSlashPopover || showCommandQueryPopover
  const commandPopoverQuery = commandQuery ?? slashQuery ?? ''
  const showSkillPopover = skillQuery !== null && !skillDismissed && canUseSkillPicker
  const { initAvailable, reloadSkillsAvailable, status: builtinCommandStatus, reload: reloadCommands } = useBuiltinCommandAvailability({
    enabled: canUseCommandPicker
  })
  const skillsLoading = useSkillsStore((s) => s.loading)
  const fetchSkills = useSkillsStore((s) => s.fetchSkills)
  const availableSkills = useSlashSkills()
  const richRefCatalog = useMemo(
    () => ({
      skills: availableSkills
    }),
    [availableSkills]
  )
  const composerHistory = useMemo(
    () => buildComposerHistory(historyTurns, threadId),
    [historyTurns, threadId]
  )
  const systemActions = useMemo(
    () => {
      const actions: SlashSystemActionInfo[] = []
      if (!canUseSystemActions) return actions
      if (ownsModeControls && canUseCommandPicker && initAvailable) {
        actions.push({
          id: 'init',
          label: t('cmd.init'),
          description: t('composer.system.init.description'),
          keywords: ['init', 'agents'],
          icon: <FileText size={15} strokeWidth={2} aria-hidden />
        })
      }
      // A profile-backed thread runs its agent's fixed capability scope, so it has no Plan/Agent mode.
      if (!hasProfile && ownsModeControls) {
        actions.push({
          id: 'planMode',
          label: t('composer.mode.plan'),
          description: t('composer.system.plan.description'),
          keywords: ['plan', 'agent'],
          icon: <ListChecks size={15} strokeWidth={2} aria-hidden />
        })
      }
      if (creatorControls.action) actions.push(creatorControls.action)
      if (canUseAgentProfiles) {
        actions.push({
          id: 'profile',
          label: t('composer.mode.custom'),
          description: t('composer.system.profile.description'),
          keywords: ['profile', 'agent', 'custom'],
          icon: <Bot size={15} strokeWidth={2} aria-hidden />
        })
      }
      if (canCompactCurrentThread) {
        actions.push({
          id: 'compact',
          label: t('composer.system.compact'),
          description: t('composer.system.compact.description'),
          keywords: ['compact'],
          icon: <ChevronsDown size={15} strokeWidth={2} aria-hidden />
        })
      }
      if (threadId && canUseCommandPicker && reloadSkillsAvailable) {
        actions.push({
          id: 'reloadSkills',
          label: t('composer.system.reloadSkills'),
          description: t('composer.system.reloadSkills.description'),
          keywords: ['reload-skills', 'reload', 'skills'],
          icon: <RefreshCw size={15} strokeWidth={2} aria-hidden />
        })
      }
      if (ownsThreadControls && persistentSettingEnabled) {
        actions.push({
          id: PERSISTENT_SYSTEM_ACTION_ID,
          label: t('composer.system.persistent'),
          description: t('composer.system.persistent.description'),
          keywords: ['persistent', '持久', '持续'],
          icon: <InfinityIcon size={15} strokeWidth={2} aria-hidden />
        })
      }
      if (canUseThreadGoals) {
        actions.push({
          id: 'goal',
          label: t('goal.system.label'),
          description: t('goal.system.description'),
          keywords: ['goal', '目标'],
          icon: <Target size={15} strokeWidth={2} aria-hidden />
        })
      }
      if (canOpenSideChat) {
        actions.push({
          id: 'side',
          label: t('composer.system.side'),
          description: t('composer.system.side.description'),
          keywords: ['side', 'btw'],
          icon: <MessagesSquare size={15} strokeWidth={2} aria-hidden />
        })
      }
      return actions
    },
    [canCompactCurrentThread, canOpenSideChat, canUseAgentProfiles, canUseCommandPicker, canUseSystemActions, canUseThreadGoals, creatorControls.action, hasProfile, initAvailable, ownsModeControls, ownsThreadControls, persistentSettingEnabled, reloadSkillsAvailable, threadId, t]
  )

  useEffect(() => {
    if (!canUseSkillPicker) return
    void fetchSkills()
  }, [canUseSkillPicker, fetchSkills])

  const reloadSkills = useCallback(async (): Promise<boolean> => {
    if (!threadId) return false
    try {
      await executeReloadSkills(threadId)
      addToast(t('composer.system.reloadSkills.done'), 'success')
      void fetchSkills()
      return true
    } catch (err) {
      addToast(t('composer.system.reloadSkills.failed', { error: err instanceof Error ? err.message : String(err) }), 'error')
      return false
    }
  }, [fetchSkills, t, threadId])

  useEffect(() => {
    setHistoryCursor(null)
    historyDraftRef.current = null
  }, [threadId])

  const pastedText = usePastedText(threadId, effectiveFileWorkspacePath, remoteWorkspace)
  const contexts = useComposerContextStore((state) => state.getContexts(threadId))

  const restoredSubmissionId = useRef<string | undefined>(initialDraft?.clientUserMessageId)
  const captureComposerDraft = useCallback((): ComposerDraftSnapshot => ({
    clientUserMessageId: restoredSubmissionId.current,
    text: richRef.current?.getText() ?? '',
    segments: richRef.current?.getSegments() ?? [],
    files: [...files],
    contexts: useComposerContextStore.getState().getContexts(threadId),
    images: [...images]
  }), [files, images, threadId])

  const applyComposerSnapshot = useCallback((
    snapshot: ComposerHistoryEntry,
    nextFiles: ComposerFileAttachment[] = [],
    nextImages: ImageAttachment[] = snapshot.images ?? [],
    options?: { focus?: boolean }
  ): void => {
    restoredSubmissionId.current = snapshot.clientUserMessageId
    applyingHistoryRef.current = true
    try {
      richRef.current?.setContent({
        text: snapshot.text,
        segments: snapshot.segments
      })
      if (options?.focus !== false) {
        const cursor = linearLengthOfComposerEntry(snapshot)
        richRef.current?.setSelectionRange({ start: cursor, end: cursor })
      }
      useComposerContextStore.getState().setContexts(threadId, snapshot.contexts ?? [])
      setFiles([...nextFiles])
      setImages([...nextImages])
    } finally {
      applyingHistoryRef.current = false
    }
  }, [threadId])

  const restoreRequest = useComposerContextStore((state) => state.restoreRequests[threadId])
  useEffect(() => {
    if (!restoreRequest) return
    applyComposerSnapshot(restoreRequest, restoreRequest.files, restoreRequest.images)
    useComposerContextStore.getState().consumeRestore(threadId)
  }, [restoreRequest, applyComposerSnapshot, threadId])

  const applyQueuedDraft = useCallback((draft: ComposerDraftSnapshot): void => {
    applyComposerSnapshot(draft, draft.files, draft.images)
    latestDraftRef.current = {
      clientUserMessageId: draft.clientUserMessageId,
      text: draft.text,
      contexts: draft.contexts,
      segments: [...draft.segments],
      files: [...draft.files],
      images: [...draft.images]
    }
    if (threadComposerDraftHasContent(draft)) {
      useComposerDraftStore.getState().saveDraft(threadId, draft)
    } else {
      useComposerDraftStore.getState().clearDraft(threadId)
    }
    setHistoryCursor(null)
    historyDraftRef.current = null
    window.setTimeout(() => richRef.current?.focus(), 0)
  }, [applyComposerSnapshot, threadId])
  const reportQueueEditError = useCallback((err: unknown): void => {
    addToast(t('composer.queueEditFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
  }, [t])
  const queuedEditing = useQueuedInputEditing({ threadId, applyDraft: applyQueuedDraft, onError: reportQueueEditError })
  const { placeEditedSubmission, hasEditPosition, clearEditPosition } = queuedEditing
  const { resumeQueue, sendQueuedNow, clearPausedQueue } = usePausedQueueActions(threadId, t)

  const handleComposerContentChange = useCallback((): void => {
    latestDraftRef.current = {
      ...latestDraftRef.current,
      clientUserMessageId: restoredSubmissionId.current,
      text: richRef.current?.getText() ?? '',
      segments: richRef.current?.getSegments() ?? []
    }
    savePlainComposerDraft(threadId, latestDraftRef.current.text)
    setContentRevision((n) => n + 1)
    if (applyingHistoryRef.current) return
    setHistoryCursor(null)
    historyDraftRef.current = null
  }, [threadId])

  useEffect(() => {
    latestDraftRef.current = { ...latestDraftRef.current, images }
  }, [images])
  useEffect(() => {
    latestDraftRef.current = { ...latestDraftRef.current, files }
  }, [files])

  useEffect(() => {
    latestDraftRef.current = {
      ...latestDraftRef.current,
      contexts: useComposerContextStore.getState().getContexts(threadId)
    }
  }, [contexts, threadId])

  const resetComposerInput = useCallback((): void => {
    restoredSubmissionId.current = undefined
    useComposerContextStore.getState().clearContexts(threadId)
    richRef.current?.clear()
    setImages([])
    setFiles([])
    latestDraftRef.current = emptyComposerDraftSnapshot()
    useComposerDraftStore.getState().clearDraft(threadId)
  }, [threadId])

  const clearComposerForSubmission = useCallback((): void => {
    resetComposerInput()
    savePlainComposerDraft(threadId, '')
  }, [resetComposerInput, threadId])

  const restoreComposerSubmission = useCallback((submission: ComposerDraftSnapshot): void => {
    const restored = mergeRestoredComposerDraft(submission, {
      ...latestDraftRef.current,
      segments: richRef.current?.getSegments() ?? [],
      contexts: useComposerContextStore.getState().getContexts(threadId)
    })
    applyComposerSnapshot(restored, restored.files, restored.images)
    latestDraftRef.current = {
      ...restored,
      segments: [...restored.segments],
      files: [...restored.files],
      images: [...restored.images]
    }
    useComposerDraftStore.getState().saveDraft(threadId, latestDraftRef.current)
    savePlainComposerDraft(threadId, restored.text)
  }, [applyComposerSnapshot, threadId])

  useLayoutEffect(() => {
    const id = threadId
    if (initialDraft) {
      const liveContexts = useComposerContextStore.getState().getContexts(id)
      const restoredContexts = liveContexts.length > 0 ? liveContexts : initialDraft.contexts
      applyComposerSnapshot(
        {
          clientUserMessageId: initialDraft.clientUserMessageId,
          text: initialDraft.text,
          segments: initialDraft.segments,
          contexts: restoredContexts
        },
        initialDraft.files,
        initialDraft.images,
        { focus: !floatingInline }
      )
    }
    if (isSideChat || !useUIStore.getState().composerPrefill) {
      setHydratedThreadId(id)
    }
    return () => {
      const snapshot = latestDraftRef.current
      if (threadComposerDraftHasContent(snapshot)) {
        useComposerDraftStore.getState().saveDraft(id, snapshot)
      } else {
        useComposerDraftStore.getState().clearDraft(id)
      }
    }
  }, [threadId, initialDraft, applyComposerSnapshot, isSideChat, floatingInline])

  const handleHistoryNavigate = useCallback((direction: 'previous' | 'next'): boolean => {
    if (showMentionPopover || showCommandPopover || showSkillPopover || goalControls.editDialogOpen) {
      return false
    }
    const historyCount = composerHistory.length
    if (historyCount === 0) return false

    if (direction === 'previous') {
      const currentCursor = Math.min(Math.max(historyCursor ?? historyCount, 0), historyCount)
      if (currentCursor <= 0) return false
      if (historyCursor === null) {
        historyDraftRef.current = captureComposerDraft()
      }
      const nextCursor = currentCursor - 1
      const entry = composerHistory[nextCursor]
      if (!entry) return false
      setHistoryCursor(nextCursor)
      applyComposerSnapshot(entry)
      return true
    }

    if (historyCursor === null) return false
    const nextCursor = historyCursor + 1
    if (nextCursor >= historyCount) {
      const draft = historyDraftRef.current
      setHistoryCursor(null)
      historyDraftRef.current = null
      if (draft) {
        applyComposerSnapshot(draft, draft.files, draft.images)
      } else {
        applyComposerSnapshot({ text: '', segments: [] })
      }
      return true
    }

    const entry = composerHistory[nextCursor]
    if (!entry) return false
    setHistoryCursor(nextCursor)
    applyComposerSnapshot(entry)
    return true
  }, [
    applyComposerSnapshot,
    captureComposerDraft,
    composerHistory,
    goalControls.editDialogOpen,
    historyCursor,
    showMentionPopover,
    showSkillPopover,
    showCommandPopover
  ])

  const handleAtQuery = useCallback((q: string | null): void => {
    if (remoteWorkspace) {
      setAtQuery(null)
      setMentionDismissed(true)
      return
    }
    setAtQuery(q)
    if (q !== null) setMentionDismissed(false)
  }, [remoteWorkspace])

  const handleSlashQuery = useCallback((q: string | null): void => {
    setSlashQuery(q)
    if (q !== null) setSlashDismissed(false)
  }, [])

  const handleCommandQuery = useCallback((q: string | null): void => {
    setCommandQuery(q)
  }, [])

  const handleSkillQuery = useCallback((q: string | null): void => {
    setSkillQuery(q)
    if (q !== null) setSkillDismissed(false)
  }, [])

  useEffect(() => {
    if (composerPrefill) {
      setHydratedThreadId(null)
      const prefill = composerPrefill
      useUIStore.getState().consumeComposerPrefill()
      setTimeout(() => {
        richRef.current?.setPlainText(prefill)
        richRef.current?.setSelectionRange({ start: prefill.length, end: prefill.length })
        richRef.current?.focus()
        setHydratedThreadId(threadId)
      }, 0)
    }
  }, [composerPrefill, threadId])

  useComposerFileReferenceRequest(
    richRef,
    effectiveFileWorkspacePath,
    isWaitingApproval || isWaitingInput,
    threadId,
    hydratedThreadId === threadId && !composerPrefill && (!prefillRequest?.text || appliedPrefillRequestId === prefillRequest.id)
  )

  useEffect(() => {
    const prefill = prefillRequest?.text
    if (!prefill) return
    setTimeout(() => {
      richRef.current?.setPlainText(prefill)
      richRef.current?.setSelectionRange({ start: prefill.length, end: prefill.length })
      richRef.current?.focus()
      setAppliedPrefillRequestId(prefillRequest.id)
    }, 0)
  }, [prefillRequest?.id, prefillRequest?.text])

  useEffect(() => {
    if (focusRequest !== undefined) richRef.current?.focus()
  }, [focusRequest])

  useEffect(() => {
    if (isSideChat) return
    const focus = (): void => {
      richRef.current?.focus()
    }
    const prefill = (value: string): boolean => {
      const rich = richRef.current
      if (!value || !rich || rich.getText().trim()) return false
      rich.setPlainText(value)
      rich.setSelectionRange({ start: value.length, end: value.length })
      setTimeout(() => richRef.current?.focus(), 0)
      return true
    }
    const composerWindow = window as ComposerWindow
    composerWindow.__inputComposerFocus = focus
    composerWindow.__inputComposerPrefill = prefill
    return () => {
      delete composerWindow.__inputComposerFocus
      delete composerWindow.__inputComposerPrefill
    }
  }, [isSideChat])

  const prevTurnStatusRef = useRef(turnStatus)
  useEffect(() => {
    const prev = prevTurnStatusRef.current
    if (!hasSubmitOverride && prev === 'waitingApproval' && turnStatus !== 'waitingApproval') {
      richRef.current?.focus()
    }
    prevTurnStatusRef.current = turnStatus
  }, [hasSubmitOverride, turnStatus])

  const previousCommandRefreshStatusRef = useRef(turnStatus)
  useEffect(() => {
    const previous = previousCommandRefreshStatusRef.current
    previousCommandRefreshStatusRef.current = turnStatus
    if (previous !== 'idle' && turnStatus === 'idle' && canUseCommandPicker) {
      void reloadCommands()
    }
  }, [canUseCommandPicker, reloadCommands, turnStatus])

  const { executeGoalCommand, showGoalUnavailable } = goalControls

  const enterGoalComposeMode = useCallback((): void => {
    if (!canUseThreadGoals) {
      showGoalUnavailable()
      return
    }
    if (ownsThreadControls && !hasProfile && threadMode === 'plan') {
      void setComposerMode('agent')
    }
    setGoalComposeMode(true)
    window.setTimeout(() => richRef.current?.focus(), 0)
  }, [canUseThreadGoals, hasProfile, ownsThreadControls, setComposerMode, showGoalUnavailable, threadMode])

  const sendGoalFromComposer = useCallback(async (
    draftOverride?: ThreadComposerDraftInput,
    options?: { skipReplaceConfirm?: boolean }
  ): Promise<void> => {
    if (!canUseThreadGoals) {
      showGoalUnavailable()
      return
    }
    const text = draftOverride?.text ?? richRef.current?.getText() ?? ''
    const segments = draftOverride?.segments ?? richRef.current?.getSegments() ?? []
    const inputFiles = draftOverride?.files ?? files
    const inputImages = draftOverride?.images ?? images
    let objective = buildGoalObjective({ text, segments, files: inputFiles, images: inputImages })
    if (!objective.trim()) {
      addToast(t('goal.toast.emptyObjective'), 'warning')
      return
    }
    if (sendInFlightRef.current) return
    const target = captureComposerAttachmentTarget(threadId)
    if (!options?.skipReplaceConfirm) {
      try {
        if (await goalControls.needsReplaceConfirmation(objective, target)) {
          const snapshotDraft: ThreadComposerDraftInput = { ...draftOverride, text, segments, files: inputFiles, images: inputImages }
          goalControls.requestReplaceConfirmation(objective, async () => {
            await sendGoalFromComposer(snapshotDraft, { skipReplaceConfirm: true })
          })
          return
        }
      } catch (err) {
        addToast(t('goal.toast.updateFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
        return
      }
    }
    sendInFlightRef.current = true
    let submission: ComposerDraftSnapshot = { ...captureComposerDraft(), ...draftOverride, text, segments, files: inputFiles, images: inputImages }
    try {
      clearComposerForSubmission()
      const prepared = await prepareComposerAttachments({ threadId, workspacePath, files: inputFiles, images: inputImages, target })
      submission = { ...submission, files: prepared.files, images: prepared.images }
      objective = buildGoalObjective({ text, segments, ...prepared })
      const modelSettings = await captureTurnSettings?.()
      if (isBusyForInput) {
        const ok = await goalControls.commitGoalObjective(objective, target, 'edit')
        if (!ok) {
          restoreComposerSubmission(submission)
          return
        }
        const { inputParts } = buildComposerInputParts({ text: objective })
        await enqueueTurn({
          identityWorkspacePath: workspacePath,
          clientUserMessageId: crypto.randomUUID(),
          threadId,
          input: inputParts,
          request: target.request,
          sender: undefined,
          sentAsGoal: true
        })
      } else {
        // Idle turn/start with sentAsGoal sets the goal atomically so auto-continuation cannot race this turn.
        await startTurnWithOptimisticUI({
          threadId,
          workspacePath: effectiveFileWorkspacePath,
          identityWorkspacePath: workspacePath,
          text: objective,
          request: target.request,
          attachmentTarget: target,
          modelSettings,
          segments: [],
          images: [],
          files: [],
          fallbackThreadName: t('toast.imageMessage'),
          fileFallbackThreadName: t('toast.fileReferenceMessage'),
          attachmentFallbackThreadName: t('toast.attachmentMessage'),
          throwOnStartError: true,
          onOptimisticEcho,
          sentAsGoal: true
        })
      }
      setGoalComposeMode(false)
      setMascotBounce((n) => n + 1)
    } catch (err) {
      restoreComposerSubmission(submission)
      if (!(err instanceof DOMException && err.name === 'AbortError')) addToast(describeComposerAttachmentError(locale, err), 'error')
    } finally {
      sendInFlightRef.current = false
    }
  }, [canUseThreadGoals, captureComposerDraft, captureTurnSettings, clearComposerForSubmission, effectiveFileWorkspacePath, files, goalControls, images, isBusyForInput, locale, onOptimisticEcho, restoreComposerSubmission, showGoalUnavailable, t, threadId, workspacePath])

  const { saveDataUrlAsTemp, onPasteImage, attachDroppedFiles } = useComposerAttachments({ remoteWorkspace, images, setImages, setFiles, t })

  useComposerImageAttachmentRequest((image) => {
    void saveDataUrlAsTemp(image.dataUrl, image.fileName, image.mimeType)
    setTimeout(() => richRef.current?.focus(), 0)
  }, !isSideChat)

  const onDragOver = useCallback((e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    const threadDrag = threadReferences.isThreadDrag(e)
    if (threadDrag && !threadReferences.mentions) return
    setDragOverThread(threadDrag)
    setDragOver(true)
  }, [remoteWorkspace, threadReferences])

  const onDragLeave = useCallback((e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
  }, [])

  const onDrop = useCallback(
    (e: React.DragEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      setDragOver(false)
      if (threadReferences.isThreadDrag(e)) {
        if (!remoteWorkspace) threadReferences.drop(e)
        return
      }
      const droppedLink = droppedWebLink(e.dataTransfer)
      if (droppedLink) {
        insertDroppedLink(e as React.DragEvent<HTMLElement>, droppedLink)
        return
      }
      attachDroppedFiles(e.dataTransfer)
    },
    [attachDroppedFiles, remoteWorkspace, threadReferences]
  )

  const sendMessage = useCallback(async (draftOverride?: ThreadComposerDraftInput, options?: ComposerSubmitOptions) => {
    if (hasPendingPastedText(threadId)) return
    if (!isAgentBuilder && goalComposeMode && canUseThreadGoals) {
      await sendGoalFromComposer(draftOverride)
      return
    }
    const text = draftOverride?.text ?? richRef.current?.getText() ?? ''
    const segments = draftOverride?.segments ?? richRef.current?.getSegments() ?? []
    let inputImages = draftOverride?.images ?? images
    let inputFiles = draftOverride?.files ?? files
    let inputContexts = draftOverride?.contexts ?? useComposerContextStore.getState().getContexts(threadId)
    const target = captureComposerAttachmentTarget(threadId)
    const trimmed = text.trim()
    if (!trimmed && inputImages.length === 0 && inputFiles.length === 0 && inputContexts.length === 0) return
    if (isWaitingApproval || isWaitingInput) return
    if (modelLoading) return
    if (worktreeRecovery.blocked) {
      addToast(
        worktreeRecovery.kind === 'restorable'
          ? t('worktreeRecovery.submitBlockedRestorable')
          : worktreeRecovery.kind === 'gone'
            ? t('worktreeRecovery.submitBlockedMissing')
            : t('worktreeRecovery.submitBlockedUnavailable'),
        'error'
      )
      return
    }
    if ((mentionedThreadIds(segments).length > 0 || mentionedProjectIds(segments).length > 0) && !threadReferences.mentions) {
      addToast(t('composer.threadReferences.unavailable'), 'error')
      return
    }
    // Snapshots the submission itself, which a voice override may hold instead of the composer.
    const submissionId = restoredSubmissionId.current
    const submissionSnapshot = (): ComposerDraftSnapshot => ({
      clientUserMessageId: submissionId,
      text,
      segments: [...segments],
      contexts: [...inputContexts],
      files: [...inputFiles],
      images: [...inputImages]
    })

    const sendFollowUpWithEcho = async (
      messageId: string,
      parts: InputPart[],
      displayText: string,
      mode: 'queue' | 'steer',
      placeEdited = false
    ): Promise<void> => {
      const echo: QueuedTurnInput = {
        id: `local-${messageId}`,
        clientUserMessageId: messageId,
        threadId,
        nativeInputParts: parts,
        displayText,
        status: mode === 'steer' ? 'guidancePending' : 'queued',
        createdAt: new Date().toISOString()
      }
      const conversation = useConversationStore.getState()
      conversation.setQueuedInputs([...conversation.queuedInputs, echo])
      if (mode === 'steer') {
        markUserMessageSent(messageId)
        onOptimisticEcho?.()
      }
      try {
        const result = await sendComposerFollowUp({ clientUserMessageId: messageId, mode, threadId, identityWorkspacePath: workspacePath, activeTurnId, input: parts, request: target.request })
        if (placeEdited) await placeEditedSubmission(result)
      } catch (err) {
        const latest = useConversationStore.getState()
        latest.setQueuedInputs(latest.queuedInputs.filter((item) => item.id !== echo.id))
        throw err
      }
    }

    if (ownsModeControls && trimmed.toLowerCase() === '/init') {
      if (sendInFlightRef.current) return
      sendInFlightRef.current = true
      const submission = submissionSnapshot()
      try {
        clearComposerForSubmission()
        const prepared = await prepareComposerAttachments({ threadId, workspacePath, files: inputFiles, images: inputImages, contexts: inputContexts, target })
        const modelSettings = await captureTurnSettings?.()
        const expandedPrompt = await expandInitCommand(threadId, target.request)
        setMascotBounce((n) => n + 1)
        await startTurnWithOptimisticUI({
          threadId,
          workspacePath: effectiveFileWorkspacePath,
          identityWorkspacePath: workspacePath,
          text: expandedPrompt,
          ...prepared,
          request: target.request,
          attachmentTarget: target,
          modelSettings,
          fallbackThreadName: t('cmd.init'),
          throwOnStartError: true,
          onOptimisticEcho
        })
      } catch (err) {
        restoreComposerSubmission(submission)
        if (!(err instanceof DOMException && err.name === 'AbortError')) addToast(describeComposerAttachmentError(locale, err), 'error')
      } finally {
        sendInFlightRef.current = false
      }
      return
    }

    if (isSideChat && parseSideSlashCommand(trimmed)) {
      addToast(t('sideChat.nestedUnavailable'), 'warning')
      return
    }
    const sideCommand = isAgentBuilder || hasSubmitOverride || conductor ? null : parseSideSlashCommand(trimmed)
    if (sideCommand) {
      if (!canOpenSideChatNow()) {
        addToast(t('sideChat.unavailable'), 'warning')
        return
      }
      if (sendInFlightRef.current) return
      sendInFlightRef.current = true
      const hasPrompt = sideCommand.question || inputContexts.length > 0 || inputFiles.length > 0 || inputImages.length > 0
      const prompt = hasPrompt
        ? { text: sideCommand.question, segments: withoutSideCommand(segments), contexts: inputContexts, files: inputFiles, images: inputImages }
        : undefined
      try {
        if (await openSideChat(threadId, t, { prompt })) resetComposerInput()
      } finally {
        sendInFlightRef.current = false
      }
      return
    }

    if (creatorControls.action && isCreatorSlashCommand(trimmed)) {
      creatorControls.toggle()
      resetComposerInput()
      return
    }

    if (ownsThreadControls && persistentSettingEnabled && isPersistentSlashCommand(trimmed)) {
      if (modelSupportsPersistent(modelCatalog, modelName)) {
        onReasoningChange?.('persistent')
      } else {
        setPersistentPickerOpen(true)
      }
      resetComposerInput()
      return
    }

    const parsedCommand = ownsThreadControls ? parseSystemSlashCommand(trimmed) : null
    const systemCommand = parsedCommand && (ownsModeControls || (parsedCommand.kind !== 'plan' && parsedCommand.kind !== 'agent'))
      ? parsedCommand
      : null
    if (systemCommand) {
      let clearInput = false
      if (systemCommand.kind === 'plan') clearInput = await setComposerMode('plan')
      else if (systemCommand.kind === 'agent') clearInput = await setComposerMode('agent')
      else if (systemCommand.kind === 'reloadSkills') clearInput = await reloadSkills()
      else clearInput = await compactCurrentThread()
      if (clearInput) {
        resetComposerInput()
      }
      return
    }

    const goalCommand: GoalSlashCommand | null = ownsThreadControls ? parseGoalSlashCommand(trimmed) : null
    if (goalCommand) {
      const clearInput = await executeGoalCommand(goalCommand)
      if (clearInput) {
        resetComposerInput()
      }
      return
    }

    if (sendInFlightRef.current) return
    sendInFlightRef.current = true
    const pendingSubmission = submissionSnapshot()
    let modelSettings: TurnModelSettings | undefined
    try {
      if (!submitOverride && !isBusyForInput && queuePaused) {
        const pausedCount = useConversationStore.getState().queuedInputs.filter((item) => !item.triggerKind).length
        const choice = await choose({
          title: t('composer.pausedQueueSubmit.title'),
          message: t('composer.pausedQueueSubmit.description', { count: pausedCount }),
          confirmLabel: t('composer.pausedQueueSubmit.send'),
          alternateLabel: t('composer.pausedQueueSubmit.clear'),
          cancelLabel: t('common.cancel')
        })
        if (choice === 'cancel') return
        if (choice === 'alternate') await clearPausedQueue()
      }
      clearComposerForSubmission()
      if (!isSideChat && target.remote) {
        const prepared = await prepareComposerAttachments({ threadId, workspacePath, images: inputImages, files: inputFiles, contexts: inputContexts, target })
        inputImages = prepared.images
        inputFiles = prepared.files
        inputContexts = prepared.contexts
      }
      modelSettings = submitOverride ? undefined : await captureTurnSettings?.()
      await onBeforeSend?.()
      if (pendingModeChangeRef.current) await pendingModeChangeRef.current
    } catch (err) {
      restoreComposerSubmission(pendingSubmission)
      if (!(err instanceof DOMException && err.name === 'AbortError')) addToast(describeComposerAttachmentError(locale, err), 'error')
      return
    } finally {
      sendInFlightRef.current = false
    }

    setMascotBounce((n) => n + 1)

    if (submitOverride) {
      if (sendInFlightRef.current) return
      sendInFlightRef.current = true
      const capturedImages = [...inputImages]
      const capturedFiles = [...inputFiles]
      const capturedSegments = [...segments]
      const { inputParts, visibleText, bodyText } = buildComposerInputParts({
        text: trimmed,
        threadId,
        segments: capturedSegments,
        contexts: inputContexts,
        files: capturedFiles,
        images: capturedImages
      })
      const submission = submissionSnapshot()
      try {
        await submitOverride({
          text: trimmed,
          segments: capturedSegments,
          files: capturedFiles,
          images: capturedImages,
          contexts: inputContexts,
          inputParts,
          visibleText,
          bodyText
        })
      } catch (err) {
        console.error('composer submit override failed:', err)
        restoreComposerSubmission(submission)
        addToast(describeComposerAttachmentError(locale, err), 'error')
      } finally {
        sendInFlightRef.current = false
      }
      return
    }

    if (isBusyForInput) {
      if (sendInFlightRef.current) return
      sendInFlightRef.current = true
      const editingQueued = hasEditPosition()
      const mode = editingQueued ? 'queue' : options?.invertFollowUp && isRunning ? (followUpMode === 'steer' ? 'queue' : 'steer') : followUpMode
      const submission = submissionSnapshot()
      const clientUserMessageId = submission.clientUserMessageId ?? crypto.randomUUID()
      const { inputParts, visibleText } = buildComposerInputParts({
        text: trimmed,
        threadId,
        segments,
        contexts: inputContexts,
        files: inputFiles,
        images: inputImages
      })
      try {
        await sendFollowUpWithEcho(clientUserMessageId, inputParts, visibleText, mode, editingQueued)
      } catch (err) {
        console.error(`turn/${mode === 'steer' ? 'steer' : 'enqueue'} failed:`, err)
        restoreComposerSubmission(submission)
        addToast(describeComposerAttachmentError(locale, err), 'error')
      } finally {
        sendInFlightRef.current = false
      }
      return
    }

    if (sendInFlightRef.current) return
    sendInFlightRef.current = true
    const capturedImages = [...inputImages]
    const capturedFiles = [...inputFiles]
    const capturedSegments = [...segments]
    const submission = submissionSnapshot()
    try {
      await startTurnWithOptimisticUI({
        clientUserMessageId: submission.clientUserMessageId,
        threadId,
        modelSettings,
        request: target.request,
        attachmentTarget: target,
        workspacePath: effectiveFileWorkspacePath,
        identityWorkspacePath: workspacePath,
        text: trimmed,
        segments: capturedSegments,
        contexts: inputContexts,
        images: capturedImages,
        files: capturedFiles,
        fallbackThreadName: t('toast.imageMessage'),
        fileFallbackThreadName: t('toast.fileReferenceMessage'),
        attachmentFallbackThreadName: t('toast.attachmentMessage'),
        throwOnStartError: true,
        onOptimisticEcho
      })
      clearEditPosition()
    } catch (err) {
      console.error('turn/start failed:', err)
      restoreComposerSubmission(submission)
      addToast(describeComposerAttachmentError(locale, err), 'error')
    } finally {
      sendInFlightRef.current = false
    }
  }, [activeTurnId, clearComposerForSubmission, compactCurrentThread, conductor, creatorControls, reloadSkills, effectiveFileWorkspacePath, executeGoalCommand, files, followUpMode, placeEditedSubmission, hasEditPosition, clearEditPosition, queuePaused, choose, clearPausedQueue, images, isAgentBuilder, isBusyForInput, isRunning, isSideChat, isWaitingApproval, isWaitingInput, locale, modelLoading, onBeforeSend, captureTurnSettings, onOptimisticEcho, ownsModeControls, ownsThreadControls, remoteWorkspace, restoreComposerSubmission, setComposerMode, submitOverride, threadId, workspacePath, t, goalComposeMode, canUseThreadGoals, sendGoalFromComposer, threadReferences, worktreeRecovery.blocked, worktreeRecovery.kind])

  useEffect(() => registerComposerVoiceTarget(threadId, {
    capture: captureComposerDraft,
    apply: (draft) => {
      applyComposerSnapshot({ clientUserMessageId: draft.clientUserMessageId, text: draft.text, segments: draft.segments, contexts: draft.contexts }, draft.files, draft.images)
      latestDraftRef.current = {
        clientUserMessageId: draft.clientUserMessageId,
        text: draft.text,
        contexts: draft.contexts,
        segments: [...draft.segments],
        files: [...draft.files],
        images: [...draft.images]
      }
    },
    submit: sendMessage,
    live: voiceLive
  }), [applyComposerSnapshot, captureComposerDraft, sendMessage, threadId, voiceLive])

  useEffect(() => () => {
    if (transientVoiceOrigin) void useVoiceStore.getState().discardOrigin(threadId)
  }, [threadId, transientVoiceOrigin])

  const removeQueuedInput = useCallback(async (queuedInputId: string): Promise<void> => {
    const removed = useConversationStore.getState().queuedInputs.find((item) => item.id === queuedInputId)
    try {
      const res = await window.api.appServer.sendRequest('turn/queue/remove', { threadId, queuedInputId }) as {
        queuedInputs?: unknown[]
      }
      useConversationStore.getState().setQueuedInputs((res.queuedInputs ?? []) as QueuedTurnInput[])
      const replies = parseAsyncQuestionReply(removed?.displayText)
      if (replies) {
        useAsyncQuestionStore.getState().unmarkSubmitted(
          replies.map((reply) => asyncQuestionStoreKey(threadId, reply.questionItemId))
        )
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }, [threadId])

  const sendQueuedInputInSideChat = useCallback(async (queuedInputId: string): Promise<void> => {
    const queued = useConversationStore.getState().queuedInputs.find((item) => item.id === queuedInputId)
    if (!queued || queued.status !== 'queued') return
    try {
      const draft = await queuedInputToComposerDraft(queued)
      const res = await window.api.appServer.sendRequest('turn/queue/remove', { threadId, queuedInputId }) as {
        queuedInputs?: unknown[]
      }
      useConversationStore.getState().setQueuedInputs((res.queuedInputs ?? []) as QueuedTurnInput[])
      const key = await openSideChat(threadId, t, { prompt: draft })
      if (!key) restoreComposerSubmission(draft)
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }, [restoreComposerSubmission, threadId, t])

  const steerQueuedInput = useCallback(async (queuedInputId: string): Promise<void> => {
    const state = useConversationStore.getState()
    const queued = state.queuedInputs.find((item) => item.id === queuedInputId)
    if (!queued) return
    try {
      const status = queued.status === 'guidancePending' ? 'queued' : 'guidancePending'
      const expectedTurnId = status === 'queued'
        ? (queued.readyAfterTurnId ?? state.activeTurnId)
        : state.activeTurnId
      if (!expectedTurnId) return
      const res = await window.api.appServer.sendRequest('turn/queue/update', {
        threadId,
        expectedTurnId,
        queuedInputId,
        status
      }) as { queuedInputs?: unknown[] }
      useConversationStore.getState().setQueuedInputs((res.queuedInputs ?? []) as QueuedTurnInput[])
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }, [threadId])

  const reorderQueuedInputs = useCallback(async (visibleOrder: string[]): Promise<void> => {
    const previousQueue = useConversationStore.getState().queuedInputs
    const previousById = new Map(previousQueue.map((item) => [item.id, item]))
    const orderedQueuedInputIds = mergeVisibleQueueOrder(previousQueue, visibleOrder)
    const optimisticQueue = orderedQueuedInputIds
      .map((id) => previousById.get(id))
      .filter((item): item is QueuedTurnInput => item !== undefined)
    if (optimisticQueue.length !== previousQueue.length) return

    useConversationStore.getState().setQueuedInputs(optimisticQueue)
    try {
      const res = await window.api.appServer.sendRequest('turn/queue/reorder', {
        threadId,
        orderedQueuedInputIds
      }) as { queuedInputs?: unknown[] }
      useConversationStore.getState().setQueuedInputs((res.queuedInputs ?? []) as QueuedTurnInput[])
    } catch (err) {
      useConversationStore.getState().setQueuedInputs(previousQueue)
      addToast(
        t('composer.queueReorderFailed', {
          error: err instanceof Error ? err.message : String(err)
        }),
        'error'
      )
    }
  }, [threadId, t])

  const stopTurn = useCallback(async () => {
    if (runtime) {
      runtime.onStop()
      return
    }
    const state = useConversationStore.getState()
    const activeTurnId = state.activeTurnId
    try {
      if (activeTurnId && !activeTurnId.startsWith('local-turn-')) {
        await interruptTurn({
          threadId,
          turnId: activeTurnId,
          onError: (error) => {
            addToast(t('composer.stopFailed', {
              error: error instanceof Error ? error.message : String(error)
            }), 'error')
          }
        })
        return
      }
      if (state.maintenanceKind === 'compacting') {
        await window.api.appServer.sendRequest('thread/maintenance/interrupt', { threadId })
      }
    } catch (err) {
      console.error('interrupt failed:', err)
    }
  }, [runtime, threadId, t])

  async function setComposerMode(nextMode: 'agent' | 'plan'): Promise<boolean> {
    if (hasProfile) return false
    if (pendingModeChangeRef.current) return false
    const previousMode = useConversationStore.getState().threadMode
    if (previousMode === nextMode) return true

    const request = requestThreadModeChange(threadId, nextMode)
      .catch((err) => {
        console.error('thread/mode/set failed:', err)
        addToast(
          t('composer.modeSwitchFailed', {
            error: err instanceof Error ? err.message : String(err)
          }),
          'error'
        )
        return false
      })
      .finally(() => {
        if (pendingModeChangeRef.current === request) {
          pendingModeChangeRef.current = null
        }
      })

    pendingModeChangeRef.current = request
    const result = await request
    return result !== false
  }

  async function toggleMode(): Promise<void> {
    const previousMode = useConversationStore.getState().threadMode
    const newMode = previousMode === 'agent' ? 'plan' : 'agent'
    await setComposerMode(newMode)
  }

  async function compactCurrentThread(): Promise<boolean> {
    if (!canCompactCurrentThread) {
      addToast(t('composer.compact.unavailable'), 'warning')
      return false
    }
    return compactThreadContext(threadId, t)
  }

  const canSend = useMemo(() => {
    const textLen = (richRef.current?.getText() ?? '').trim().length
    return (textLen > 0 || images.length > 0 || files.length > 0 || contexts.length > 0) && pastedText.pending === 0 && !isWaitingApproval && !isWaitingInput && !modelLoading && !worktreeRecovery.blocked
  }, [contentRevision, pastedText.pending, contexts.length, files.length, images.length, isWaitingApproval, isWaitingInput, modelLoading, worktreeRecovery.blocked])
  const composerEmpty = (richRef.current?.getText() ?? '').trim().length === 0
    && images.length === 0 && files.length === 0 && contexts.length === 0 && pastedText.pending === 0
  const promptSuggestion = usePromptSuggestion({
    threadId,
    canSuggest: !hasSubmitOverride && !isWaitingApproval && !isWaitingInput,
    visible: composerEmpty && !modelLoading && !voiceRecording && !voiceProcessing
  })
  const { canResume: canResumeTurn, resume: resumeFailedTurn } = useFailedTurnResume({
    threadId,
    workspacePath: effectiveFileWorkspacePath,
    identityWorkspacePath: workspacePath,
    captureTurnSettings,
    enabled: !hasSubmitOverride && !goalComposeMode
  })
  const resumeAvailable = canResumeTurn && composerEmpty && !voiceRecording && !voiceProcessing
    && !isWaitingApproval && !isWaitingInput && !modelLoading && !worktreeRecovery.blocked
  const canSendWithVoice = voiceRecording || (canSend && !voiceProcessing)
  const submitOrStopVoice = useCallback((options?: ComposerSubmitOptions): void => {
    if (voiceRecording && !isBusyForInput) {
      void useVoiceStore.getState().stopRecording('send')
      return
    }
    void sendMessage(undefined, options)
  }, [isBusyForInput, sendMessage, voiceRecording])
  useEffect(() => registerComposerSend(threadId, () => { void sendMessage() }), [threadId, sendMessage])

  const onSelectFile = useCallback(
    (relativePath: string): void => {
      richRef.current?.insertFileTag(relativePath)
    },
    []
  )

  const onSelectDesktopCommand = useCallback((contributionKey: string): void => {
    setSlashDismissed(true)
    richRef.current?.removeCommandQuery()
    void executeDesktopPluginCommand(contributionKey, desktopCommandContext)
  }, [desktopCommandContext])

  const applyProfile = useCallback(async (profileId: string): Promise<void> => {
    setProfilePickerOpen(false)
    try {
      const res = await window.api.appServer.sendRequest('agent/profiles/refreshThread', { threadId, profileId }) as { config?: Record<string, unknown> }
      const active = useThreadStore.getState().activeThread
      if (active && active.id === threadId && useThreadStore.getState().activeThreadId === threadId) {
        setThreadMode('agent')
        const nextConfig = res.config && typeof res.config === 'object'
          ? res.config
          : { ...(active.configuration ?? {}), agentProfileId: profileId }
        useThreadStore.getState().setActiveThread({ ...active, configuration: nextConfig as unknown as typeof active.configuration })
      }
    } catch (err) {
      addToast(t('composer.profile.changeFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }, [threadId, setThreadMode, t])

  const clearProfile = useCallback(async (): Promise<void> => {
    try {
      const readRes = await window.api.appServer.sendRequest('thread/read', { threadId }) as { thread?: { configuration?: Record<string, unknown> | null } }
      const config = readRes.thread?.configuration && typeof readRes.thread.configuration === 'object'
        ? { ...readRes.thread.configuration }
        : {}
      delete config.agentProfileId
      delete config.agentProfileFingerprint
      const active = useThreadStore.getState().activeThread
      if (active && active.id === threadId) {
        useThreadStore.getState().setActiveThread({ ...active, configuration: config as unknown as typeof active.configuration })
      }
      await window.api.appServer.sendRequest('thread/config/update', { threadId, config })
    } catch (err) {
      addToast(t('composer.profile.changeFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }, [threadId, t])

  const onSelectSystemAction = useCallback((actionId: string): void => {
    setSlashDismissed(true)
    richRef.current?.removeCommandQuery()
    if (actionId === 'planMode') {
      void toggleMode()
      return
    }
    if (actionId === CREATOR_SYSTEM_ACTION_ID) {
      creatorControls.toggle()
      return
    }
    if (actionId === 'init') {
      if (!ownsModeControls) return
      richRef.current?.setContent({ text: '/init', segments: [] })
      void sendMessage()
      return
    }
    if (actionId === 'profile') {
      setProfilePickerOpen(true)
      return
    }
    if (actionId === PERSISTENT_SYSTEM_ACTION_ID) {
      if (!persistentSettingEnabled) return
      if (modelSupportsPersistent(modelCatalog, modelName)) {
        onReasoningChange?.('persistent')
      } else {
        setPersistentPickerOpen(true)
      }
      return
    }
    if (actionId === 'compact') {
      void compactCurrentThread()
      return
    }
    if (actionId === 'reloadSkills') {
      void reloadSkills()
      return
    }
    if (actionId === 'side') {
      if (!canOpenSideChat) return
      void openSideChat(threadId, t)
      return
    }
    if (actionId !== 'goal') return
    if (goalComposeMode) {
      setGoalComposeMode(false)
    } else if (currentGoal) {
      goalControls.openEditDialog()
    } else {
      enterGoalComposeMode()
    }
  }, [canOpenSideChat, currentGoal, enterGoalComposeMode, goalComposeMode, goalControls, compactCurrentThread, creatorControls, modelCatalog, modelName, onReasoningChange, ownsModeControls, persistentSettingEnabled, reloadSkills, sendMessage, toggleMode, t, threadId])

  const onSelectSkill = useCallback((skillName: string): void => {
    richRef.current?.insertSkillTag(skillName)
  }, [])
  const effectiveComposerDockStyle =
    dockPadding === composerDockStyle.padding
      ? composerDockStyle
      : { ...composerDockStyle, padding: dockPadding }

  const mascotEffectState = resolveComposerMascotEffectState({
    modelName,
    modelCatalog,
    reasoningValue,
    speedValue,
  })
  return (
    <>
      <div style={effectiveComposerDockStyle}>
        <ConversationColumn>
      <ComposerShell
        mascotOutfit={creatorControls.mascotOutfit}
        mascotOutfitSignal={creatorControls.mascotOutfitSignal}
        before={(
          <>
            <DesktopPluginSurface name="composer.before" context={desktopPluginSurfaceContext} />
            {visiblePendingMessage && <PendingMessageIndicator message={visiblePendingMessage} />}
            {worktreeRecovery.kind !== 'available' && (
              <WorktreeRecoveryRail
                kind={worktreeRecovery.kind}
                busy={worktreeRecovery.busy}
                onRestore={() => { void worktreeRecovery.restore() }}
                onDetach={() => { void worktreeRecovery.detach() }}
                onRetry={() => { void worktreeRecovery.retry() }}
              />
            )}
          </>
        )}
        stacked={asyncQuestions.length > 0 ? (
          <ComposerAsyncQuestionDock
            questions={asyncQuestions}
            threadId={threadId}
            workspacePath={workspacePath}
            activeTurnId={activeTurnId}
            onSubmitText={submitOverride
              ? (text) => Promise.resolve(submitOverride({
                  text,
                  segments: [{ type: 'text', value: text }],
                  contexts: [],
                  files: [],
                  images: [],
                  inputParts: [{ type: 'text', text }],
                  visibleText: text,
                  bodyText: text
                }))
              : undefined}
          />
        ) : undefined}
        adaptiveToolbar
        inputEffectsVoiceOrigin={threadId}
        desktopPluginSurfaceContext={desktopPluginSurfaceContext}
        dragOver={dragOver}
        dropLabel={t(dragOverThread ? 'composer.dropThread' : 'composer.dropImage')}
        topAccessory={(
          <div style={queuedDockAnchorStyle}>
          <QueuedInputDock
            queuedInputs={visibleQueuedInputs}
            onQueueSteer={(id: string) => { void steerQueuedInput(id) }}
            onQueueRemove={(id: string) => { void removeQueuedInput(id) }}
            onQueueEdit={(id: string) => { void queuedEditing.editQueuedInput(id) }}
            onQueueReorder={(orderedIds: string[]) => { void reorderQueuedInputs(orderedIds) }}
            onQueueSideChat={canOpenSideChat ? (id: string) => { void sendQueuedInputInSideChat(id) } : undefined}
            onQueueSendNow={queuePaused ? (id: string) => { void sendQueuedNow(id) } : undefined}
            onQueueResume={queuePaused ? () => { void resumeQueue() } : undefined}
            paused={queuePaused}
            editingQueuedInputId={queuedEditing.editingQueuedInputId}
            attachedAbove={showGoalRail}
          />
          {showGoalRail && currentGoal && (
            <ThreadGoalRail
              goal={currentGoal}
              busyAction={goalControls.goalBusyAction}
              attachedBelow={visibleQueuedInputs.length > 0}
              onEdit={goalControls.openEditDialog}
              onPause={() => { void goalControls.updateGoalStatus('paused') }}
              onResume={() => { void goalControls.updateGoalStatus('active') }}
              onClear={() => { void goalControls.clearGoal() }}
            />
          )}
          <SideChatFeatureGuide
            queuedInputs={visibleQueuedInputs}
            onSendInSideChat={canOpenSideChat && !queuePaused ? (id: string) => { void sendQueuedInputInSideChat(id) } : undefined}
          />
          </div>
        )}
        topAccessoryVisible={hasBackgroundActivityDock}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        focused={editorFocused}
        showMascot={!isSideChat}
        mascotSendSignal={mascotBounce}
        mascotBounceSignal={linkedMascot.bounce}
        mascotInteraction={mascotInteraction}
        mascotReasoningEffort={mascotEffectState.reasoningEffort}
        mascotSpeed={mascotEffectState.speed}
        mascotName={effectiveMascotName}
        mascotHandoff
        attachmentStrip={
          <AttachmentStrip
            hasContextAttachments={contexts.length > 0 || pastedText.pending > 0}
            contextAttachments={<ComposerContextAttachments threadId={threadId} editorRef={richRef} pastedText={pastedText} />}
            images={images}
            files={files}
            onRemoveImage={(idx) => {
              setImages((prev) => prev.filter((_, i) => i !== idx))
            }}
            onRemoveFile={(idx) => {
              setFiles((prev) => prev.filter((_, i) => i !== idx))
            }}
            removeImageLabel={t('composer.removeImageAria')}
            removeFileLabel={t('composer.removeFileAria')}
          />
        }
        editor={
          <div style={{ position: 'relative' }}>
            <div style={{ position: 'relative', minWidth: 0 }}>
              <GoalEditDialog
                visible={goalControls.editDialogOpen}
                goal={currentGoal}
                busy={goalControls.goalBusy}
                onSave={(objective) => goalControls.commitGoalObjective(objective, undefined, 'edit')}
                onDismiss={goalControls.closeEditDialog}
              />
              <GoalReplaceConfirmDialog
                visible={goalControls.pendingReplacement != null}
                nextObjective={goalControls.pendingReplacement?.nextObjective ?? ''}
                busy={goalControls.goalBusy}
                onConfirm={goalControls.confirmPendingReplacement}
                onCancel={goalControls.cancelPendingReplacement}
              />
              <GoalResumeConfirmDialog
                visible={goalControls.resumePromptOpen}
                goal={currentGoal}
                busy={goalControls.goalBusy}
                onResume={goalControls.confirmResumePrompt}
                onDismiss={goalControls.dismissResumePrompt}
              />
              <ProfilePickerPopover
                visible={profilePickerOpen}
                activeProfileId={activeProfileId}
                onPick={(profileId) => {
                  void applyProfile(profileId)
                }}
                onClear={() => {
                  setProfilePickerOpen(false)
                  void clearProfile()
                }}
                onDismiss={() => {
                  setProfilePickerOpen(false)
                }}
              />
              <PersistentModelPickerPopover
                visible={persistentPickerOpen}
                models={persistentModels}
                onPick={(nextModel) => {
                  setPersistentPickerOpen(false)
                  if (onSelectModelWithReasoning) {
                    onSelectModelWithReasoning(nextModel, 'persistent')
                  } else {
                    onModelChange?.(nextModel)
                    onReasoningChange?.('persistent')
                  }
                }}
                onDismiss={() => setPersistentPickerOpen(false)}
              />
              <CommandSearchPopover
                query={commandPopoverQuery}
                visible={showCommandPopover}
                loading={builtinCommandStatus === 'loading' || skillsLoading}
                systemActions={systemActions}
                desktopCommands={desktopCommands}
                skills={availableSkills}
                onSelectSystemAction={onSelectSystemAction}
                onSelectDesktopCommand={onSelectDesktopCommand}
                onSelectSkill={onSelectSkill}
                onDismiss={() => {
                  if (commandQuery !== null) richRef.current?.endCommandQuery()
                  else setSlashDismissed(true)
                }}
              />
              <CommandSearchPopover
                query={skillQuery ?? ''}
                visible={showSkillPopover}
                loading={skillsLoading}
                skills={availableSkills}
                onSelectSkill={onSelectSkill}
                onDismiss={() => {
                  setSkillDismissed(true)
                }}
              />
              <FileSearchPopover
                query={atQuery ?? ''}
                visible={showMentionPopover}
                workspacePath={effectiveFileWorkspacePath}
                onSelect={onSelectFile}
                onComplete={(query) => { richRef.current?.completeAtQuery(query) }}
                onDismiss={() => {
                  setMentionDismissed(true)
                }}
                disableFileMentions={conductor}
                projectMentions={projectMentions}
                threadMentions={threadReferences.mentions}
                browserMentions={browserMentions}
                pluginMentions={pluginMentions}
              />
              <div className={floatingInline ? 'dc-floating-chat-inline-row' : undefined}>
                {floatingInline && (
                  <ComposerCommandTrigger
                    label={t('composer.openCommands')}
                    expanded={showCommandPopover}
                    active={showCommandQueryPopover}
                    disabled={!canUseSlashPicker || isWaitingApproval || isWaitingInput}
                    onClick={() => {
                      if (showCommandPopover) {
                        if (commandQuery !== null) richRef.current?.endCommandQuery()
                        else setSlashDismissed(true)
                        return
                      }
                      setSlashDismissed(false)
                      richRef.current?.beginCommandQuery()
                    }}
                  />
                )}
                <div className={floatingInline ? 'dc-floating-chat-inline-editor' : undefined}>
              <LiveTranscriptEditorFrame threadId={threadId}>
                <RichInputArea
                  ref={richRef}
                  chrome={floatingInline ? 'inline' : 'minimal'}
                  suggestion={promptSuggestion.suggestion}
                  suggestionHint={t('composer.promptSuggestionHint')}
                  onAcceptSuggestion={() => {
                    const value = promptSuggestion.accept()
                    if (value) {
                      richRef.current?.setPlainText(value)
                      richRef.current?.setSelectionRange({ start: value.length, end: value.length })
                    }
                  }}
                  onDismissSuggestion={promptSuggestion.dismiss}
                  disabled={isWaitingApproval || isWaitingInput}
                  suppressSubmit={showMentionPopover || showCommandPopover || showSkillPopover || persistentPickerOpen || modelLoading}
                  voiceOrigin={threadId}
                  onToggleModeShortcut={!ownsModeControls ? undefined : () => {
                    void toggleMode()
                  }}
                  onHistoryNavigate={handleHistoryNavigate}
                  historyNavigationActive={historyCursor !== null}
                  placeholder={
                    isWaitingApproval
                      ? t('composer.placeholder.approval')
                      : isWaitingInput
                        ? t('composer.placeholder.userInput')
                        : goalComposeMode
                          ? t('goal.objective.placeholder')
                          : placeholder
                            ?? (!hasProfile && ownsModeControls && threadMode === 'plan'
                              ? t('composer.placeholder.plan')
                              : t('composer.placeholder.ask'))
                  }
                  onSubmit={(options) => {
                    promptSuggestion.dismiss()
                    submitOrStopVoice(options)
                  }}
                  onAtQuery={remoteWorkspace ? undefined : handleAtQuery}
                  onSlashQuery={handleSlashQuery}
                  onCommandQuery={handleCommandQuery}
                  onSkillQuery={handleSkillQuery}
                  onContentChange={handleComposerContentChange}
                  onFocusChange={setEditorFocused}
                  onPasteImage={onPasteImage}
                  onPasteText={pastedText.onPasteText}
                  onPasteTextOversized={() => {
                    addToast(
                      t('input.truncated', { max: MAX_TEXT_LENGTH.toLocaleString() }),
                      'warning'
                    )
                  }}
                  refCatalog={richRefCatalog}
                />
              </LiveTranscriptEditorFrame>
                </div>
                {floatingInline && (
                  <div className="dc-floating-chat-inline-actions">
                    {!isWaitingApproval && !isWaitingInput && (
                      <VoiceInputControl threadId={threadId} />
                    )}
                    {!isWaitingApproval && !isWaitingInput && (
                      isBusyForInput ? (
                        canSend ? (
                          <ComposerSubmitButton mode={queuedEditing.isEditingQueuedInput ? 'queue' : followUpMode} onClick={submitOrStopVoice} />
                        ) : (
                          <ComposerSubmitButton
                            mode={stopping ? 'stopping' : 'stop'}
                            tone="enabled"
                            disabled={stopping}
                            onClick={stopTurn}
                          />
                        )
                      ) : (
                        <ComposerSubmitButton
                          mode={voiceIntent === 'send' ? 'transcribing' : resumeAvailable ? 'resume' : 'send'}
                          tone={canSendWithVoice || resumeAvailable || voiceIntent === 'send' ? 'enabled' : 'disabled'}
                          disabled={!canSendWithVoice && !resumeAvailable}
                          onClick={resumeAvailable ? resumeFailedTurn : submitOrStopVoice}
                        />
                      )
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        }
        footerLeading={floatingInline ? null : (
          <ComposerToolbarLeadingSlots
            context={desktopPluginSurfaceContext}
            compact={compactVoiceFooter}
            commands={(
              <ComposerCommandTrigger
                label={t('composer.openCommands')}
                expanded={showCommandPopover}
                active={showCommandQueryPopover}
                disabled={!canUseSlashPicker || isWaitingApproval || isWaitingInput}
                onClick={() => {
                  if (showCommandPopover) {
                    if (commandQuery !== null) richRef.current?.endCommandQuery()
                    else setSlashDismissed(true)
                    return
                  }
                  setSlashDismissed(false)
                  richRef.current?.beginCommandQuery()
                }}
              />
            )}
            voiceStatus={<ComposerVoiceInputStatus threadId={threadId} />}
            permissions={!compactVoiceFooter && !minimalChrome ? (
              <ApprovalPolicyPicker threadId={threadId} disabled={isWaitingInput} />
            ) : null}
            mode={!compactVoiceFooter && (hasProfile || ownsModeControls) ? (
              <>
                {hasProfile ? (
                  <ComposerCustomProfileLabel
                    label={t('composer.mode.custom')}
                    onClear={() => {
                      void clearProfile()
                    }}
                    title={t('composer.customPill.title', { name: resolvedProfileName ?? activeProfileId ?? '' })}
                    ariaLabel={t('composer.customPill.aria')}
                  />
                ) : (
                  <ComposerPlanModeLabel
                    value={threadMode}
                    onDisable={() => {
                      void setComposerMode('agent')
                    }}
                    label={t('composer.mode.plan')}
                    shortcut={ACTION_SHORTCUTS.toggleMode}
                    title={t('composer.planPill.create')}
                    ariaLabel={t('composer.system.plan.disable')}
                  />
                )}
                {creatorControls.pill}
              </>
            ) : null}
            goal={!compactVoiceFooter && canUseThreadGoals && !isAgentBuilder && goalComposeMode ? (
              <GoalComposePill
                label={t('goal.system.label')}
                title={t('goal.compose.active')}
                ariaLabel={t('goal.compose.exit')}
                onExit={() => setGoalComposeMode(false)}
              />
            ) : null}
          />
        )}
        footerAction={floatingInline ? null : (
          <ComposerToolbarTrailingSlots
            context={desktopPluginSurfaceContext}
            contextUsage={compactVoiceFooter ? null : runtime ? (
              <ContextUsageRing usage={runtime.contextUsage} />
            ) : !hasSubmitOverride ? (
              <span style={{ position: 'relative', display: 'inline-flex' }}>
                <ThreadContextUsageRing />
                <AutoCompactFeatureGuide running={isRunning || isWaitingApproval || isWaitingInput} />
              </span>
            ) : null}
            model={!compactVoiceFooter && (!isSideChat || onModelChange) ? (
              <ModelPicker
                conductor={conductor}
                providerId={providerId}
                providerOptions={providerOptions}
                modelName={modelName}
                modelOptions={modelOptions}
                modelCatalog={modelCatalog}
                reasoningValue={reasoningValue}
                speedValue={speedValue}
                loading={modelLoading}
                unsupported={modelListUnsupportedEndpoint}
                modelListReady={!modelLoading && !modelListUnsupportedEndpoint && !modelCatalogError && modelOptions.length > 0}
                errorMessage={modelCatalogError ? (modelCatalogErrorMessage || t('composer.modelListError')) : null}
                disabled={modelDisabled}
                onChange={onModelChange}
                onProviderChange={onProviderChange}
                allowDefaultModel={false}
                onReasoningChange={onReasoningChange}
                onSpeedChange={onSpeedChange}
                onRetry={onModelCatalogRetry}
                shortcut={ACTION_SHORTCUTS.selectModel}
                triggerStyle={composerModelPillStyle(
                  modelDisabled || modelLoading ? 'var(--composer-footer-muted)' : 'var(--composer-footer-highlight)',
                  modelDisabled || modelLoading
                )}
              />
            ) : null}
            voice={!isWaitingApproval && !isWaitingInput ? (
              <VoiceInputControl threadId={threadId} />
            ) : null}
            submit={!isWaitingApproval && !isWaitingInput ? (
              isBusyForInput ? (
                canSend ? (
                  <ComposerSubmitButton mode={queuedEditing.isEditingQueuedInput ? 'queue' : followUpMode} onClick={submitOrStopVoice} />
                ) : (
                  <ComposerSubmitButton
                    mode={stopping ? 'stopping' : 'stop'}
                    tone="enabled"
                    disabled={stopping}
                    onClick={stopTurn}
                  />
                )
              ) : (
                <ComposerSubmitButton
                  mode={voiceIntent === 'send' ? 'transcribing' : resumeAvailable ? 'resume' : 'send'}
                  tone={canSendWithVoice || resumeAvailable || voiceIntent === 'send' ? 'enabled' : 'disabled'}
                  disabled={!canSendWithVoice && !resumeAvailable}
                  onClick={resumeAvailable ? resumeFailedTurn : submitOrStopVoice}
                />
              )
            ) : null}
          />
        )}
        belowFooter={(
          <ComposerStatusContent
            context={desktopPluginSurfaceContext}
            workspace={minimalChrome ? null : (
              <ComposerWorkspaceFooter
                workspacePath={effectiveFileWorkspacePath}
                mode={activeThread?.worktree ? 'worktree' : 'local'}
                variant="thread"
                thread={activeThread}
                remoteWorkspace={remoteWorkspace}
                turnRunning={isRunning || isWaitingApproval || isWaitingInput}
              />
            )}
            subscription={minimalChrome && !runtime?.showsProviderUsage ? null : <ProviderUsageBadge provider={activeUsageProvider} />}
          />
        )}
        />
        <DesktopPluginSurface name="composer.after" context={desktopPluginSurfaceContext} />
        </ConversationColumn>
      </div>
    </>
  )
}

const queuedDockAnchorStyle: CSSProperties = { position: 'relative' }

const composerDockStyle: CSSProperties = {
  flexShrink: 0,
  padding: '0 var(--dc-conversation-gutter, clamp(20px, 4vw, 40px))'
}

function parseSystemSlashCommand(text: string): { kind: 'plan' | 'agent' | 'compact' | 'reloadSkills' } | null {
  const trimmed = text.trim().toLowerCase()
  if (trimmed === '/plan') return { kind: 'plan' }
  if (trimmed === '/agent') return { kind: 'agent' }
  if (trimmed === '/compact') return { kind: 'compact' }
  if (trimmed === '/reload-skills') return { kind: 'reloadSkills' }
  return null
}
