import { normalizeWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { registerThreadConnection, releaseThreadConnection } from '../../stores/threadConnectionStore'
import { DEFAULT_REASONING_CONFIG } from './modelReasoning'
import { useWelcomeModelControls } from './useWelcomeModelControls'
import { useWelcomeApprovalPolicy } from './useWelcomeApprovalPolicy'
import type { WelcomeDraft } from '../../stores/uiStore'
import { useComposerContextStore } from '../../stores/composerContextStore'
import type { ComposerContextRecord } from '../../../shared/composerContext'
import { hasPendingPastedText, usePastedText } from './usePastedText'
import { readPlainComposerDraft, savePlainComposerDraft } from '../../utils/plainComposerDraft'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type Ref,
  type SetStateAction
} from 'react'
import type { DesktopPluginSurfaceContext } from '@dotcraft/plugin'
import { Bot, FileText, Infinity as InfinityIcon, ListChecks, Target } from 'lucide-react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useConnectionStore } from '../../stores/connectionStore'
import { useProviderSummary } from '../../stores/providersStore'
import { useThreadStore } from '../../stores/threadStore'
import { usePerforceChangelistStore } from '../../stores/perforceChangelistStore'
import { useUIStore } from '../../stores/uiStore'
import { useComposerDraftStore, type ThreadComposerDraftInput } from '../../stores/composerDraftStore'
import { useSkillsStore } from '../../stores/skillsStore'
import { addToast } from '../../stores/toastStore'
import { readConfigValue, useConfig } from '../../stores/configStore'
import { useBuiltinCommandAvailability } from '../../hooks/useBuiltinCommandAvailability'
import { useDelayedFlag, WORKSPACE_OPENING_PLACEHOLDER_DELAY_MS } from '../../hooks/useDelayedFlag'
import type { ComposerFileAttachment, ImageAttachment, ThreadMode } from '../../types/conversation'
import type { ComposerDraftSegment } from '../../types/composerDraft'
import type { ThreadConfigurationWire, ThreadSummary } from '../../types/thread'
import { useComposerAttachments } from './useComposerAttachments'
import { captureComposerAttachmentTarget, prepareComposerAttachments, describeComposerAttachmentError } from '../../utils/prepareComposerAttachments'
import { droppedWebLink, insertDroppedLink } from './composerLinkDrop'
import { buildComposerInputParts } from '../../utils/composeInputParts'
import { runtimeWorkspaceRootsFor } from '../../utils/workspaceRuntimeRoots'
import { buildWelcomeThreadConfiguration } from '../../utils/welcomeThreadConfiguration'
import { chatFolderThreadStart, startsInChatFolder } from '../../utils/chatFolderThreadStart'
import { getFallbackThreadName } from '../../utils/threadFallbackName'
import { threadTitleRequest } from '../../utils/threadTitleGeneration'
import { modelSettingsFromConfiguration } from '../../utils/turnModelSettings'
import { isLineCommentContext } from '../../../shared/messageComments'
import { buildGoalObjective, extractGoal, parseGoalSlashCommand, type GoalSlashCommand } from '../../utils/threadGoal'
import { expandInitCommand } from '../../utils/initCommand'
import { startPendingWelcomeTurn } from '../../utils/startPendingWelcomeTurn'
import { createWelcomeWorktreeThread } from '../../utils/worktreeThreadCreation'
import { isWorktreeCreationCancelled } from '../../stores/worktreeCreationStore'
import { welcomeScopeKey } from '../../utils/detailPanelScope'
import { handOffWelcomePanel } from '../../utils/welcomePanelHandoff'
import { useComposerFileReferenceRequest } from './useComposerFileReferenceRequest'
import { useComposerPrefillRequest } from './useComposerPrefillRequest'
import { useComposerImageAttachmentRequest } from './useComposerImageAttachmentRequest'
import { DetailPanelToggleButton } from './DetailPanelToggleButton'
import { CommandSearchPopover } from './CommandSearchPopover'
import { useComposerPreferencesStore } from '../../stores/composerPreferencesStore'
import { PersistentModelPickerPopover } from './PersistentModelPickerPopover'
import {
  PERSISTENT_SYSTEM_ACTION_ID,
  findPersistentModels,
  isPersistentSlashCommand,
  modelSupportsPersistent
} from './persistentSlashCommand'
import { useSlashSkills } from './useSlashSkills'
import { CREATOR_SYSTEM_ACTION_ID, isCreatorSlashCommand, useComposerCreatorControls } from './useComposerCreator'
import { setThreadCreator } from '../../stores/creatorModeStore'
import { GoalComposePill } from './GoalComposePill'
import { FileSearchPopover } from './FileSearchPopover'
import { useComposerThreadReferences } from './useComposerThreadReferences'
import { useComposerBrowserMentions } from './useComposerBrowserMentions'
import { AttachmentStrip } from './AttachmentStrip'
import { ComposerContextAttachments } from './ComposerContextAttachments'
import { ComposerCommandTrigger } from './ComposerCommandTrigger'
import { RichInputArea, type RichInputAreaHandle } from './RichInputArea'
import { WelcomeApprovalPolicyPicker, WelcomeModelPicker } from './WelcomeResourceControls'
import { ProviderUsageBadge } from './ProviderUsageBadge'
import {
  ComposerCustomProfileLabel,
  ComposerPlanModeLabel,
  ComposerSendButton,
  ComposerShell
} from './ComposerShell'
import { ConversationColumn } from './ConversationColumn'
import { ComposerSubmitGlyphs } from './ComposerSubmitButton'
import { ComposerWorkspaceFooter } from './ComposerWorkspaceFooter'
import { useWelcomeWorkspace } from './useWelcomeWorkspace'
import { WelcomeHeading } from './WelcomeHeading'
import { ProfilePickerPopover } from './ProfilePickerPopover'
import { useResolvedProfileName } from '../../stores/agentProfileNameStore'
import { ActionTooltip } from '../ui/ActionTooltip'
import { Skeleton } from '../ui/Skeleton'
import { ACTION_SHORTCUTS } from '../ui/shortcutKeys'
import { ComposerVoiceInputStatus, LiveTranscriptEditorFrame, VoiceInputControl } from './VoiceInputControl'
import { DesktopPluginSurface } from '../desktopPlugins/DesktopPluginSurface'
import {
  ComposerStatusContent,
  ComposerToolbarLeadingSlots,
  ComposerToolbarTrailingSlots
} from './ComposerSurfaceSlots'
import { richInputVoiceLive } from './richInputDictation'
import { registerComposerVoiceTarget, releaseComposerVoiceSubmittersForOrigin } from '../../voice/composerDraftBridge'
import { shouldUseCompactVoiceFooter, useVoiceStore, voiceProcessingIntent } from '../../voice/voiceStore'
import { resolveWorkspaceProviderFromConfig } from '../../utils/workspaceCoreConfig'
import { toComposerMascotReasoningEffort } from './composerMascotEffectState'
import { effectiveSpeed } from './modelSpeed'
import { useComposerProvider } from './useComposerProvider'

interface ConversationWelcomeProps {
  welcomeContentRef?: Ref<HTMLDivElement>
  workspacePath: string
  identityWorkspacePath?: string
  projectKey?: string
  remoteWorkspace?: boolean
  workspaceReady?: boolean
}

interface ConversationWelcomeCoreProps extends ConversationWelcomeProps {
  desktopPluginSurfaceContext: DesktopPluginSurfaceContext<'composer'>
  welcomeMode: ThreadMode
  setWelcomeMode: Dispatch<SetStateAction<ThreadMode>>
  selectedProfileId: string | null
  setSelectedProfileId: Dispatch<SetStateAction<string | null>>
}



const MAX_TEXT_LENGTH = 100_000
const WELCOME_DRAFT_DEBOUNCE_MS = 250

export function ConversationWelcome({
  ...props
}: ConversationWelcomeProps): JSX.Element {
  const draftProjectKey = props.projectKey || props.workspacePath
  const [welcomeMode, setWelcomeMode] = useState<ThreadMode>(() =>
    useUIStore.getState().getWelcomeDraftForWorkspace(draftProjectKey)?.mode ?? 'agent'
  )
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null)
  const connectionStatus = useConnectionStore((state) => state.status)
  const workspaceConfig = useConfig()
  const provider = useComposerProvider(resolveWorkspaceProviderFromConfig(workspaceConfig ?? {}))
  const desktopPluginSurfaceContext = {
    workspacePath: props.workspacePath || null,
    threadId: null,
    mode: selectedProfileId ? 'agent' : welcomeMode,
    busy: connectionStatus !== 'connected' || props.workspaceReady === false,
    awaitingApproval: false,
    variant: 'default',
    minimalChrome: false,
    provider
  } as const

  return (
    <DesktopPluginSurface name="composer" context={desktopPluginSurfaceContext}>
      <ConversationWelcomeCore
        {...props}
        desktopPluginSurfaceContext={desktopPluginSurfaceContext}
        welcomeMode={welcomeMode}
        setWelcomeMode={setWelcomeMode}
        selectedProfileId={selectedProfileId}
        setSelectedProfileId={setSelectedProfileId}
      />
    </DesktopPluginSurface>
  )
}

/** Keeping the stateful runtime below the public surface makes replace("composer") unmount effects too. */
function ConversationWelcomeCore({
  welcomeContentRef,
  workspacePath,
  identityWorkspacePath,
  projectKey,
  remoteWorkspace = false,
  workspaceReady = true,
  desktopPluginSurfaceContext,
  welcomeMode,
  setWelcomeMode,
  selectedProfileId,
  setSelectedProfileId
}: ConversationWelcomeCoreProps): JSX.Element {
  const t = useT()
  const identityPath = identityWorkspacePath || workspacePath
  const draftProjectKey = projectKey || workspacePath
  const voiceThreadId = `welcome-composer:${draftProjectKey}`
  const [contentRevision, setContentRevision] = useState(0)
  const [images, setImages] = useState<ImageAttachment[]>([])
  const [files, setFiles] = useState<ComposerFileAttachment[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [dragOverThread, setDragOverThread] = useState(false)
  const [editorFocused, setEditorFocused] = useState(false)
  const [mascotBounce, setMascotBounce] = useState(0)
  const [atQuery, setAtQuery] = useState<string | null>(null)
  const [mentionDismissed, setMentionDismissed] = useState(false)
  const [slashQuery, setSlashQuery] = useState<string | null>(null)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const [commandQuery, setCommandQuery] = useState<string | null>(null)
  const [skillQuery, setSkillQuery] = useState<string | null>(null)
  const [skillDismissed, setSkillDismissed] = useState(false)
  const [goalComposeMode, setGoalComposeMode] = useState(false)
  const {
    sourceWorkspacePath,
    welcomeWorkspaceMode, changeWelcomeWorkspaceMode,
    welcomeBaseRef, setWelcomeBaseRef,
    welcomeWorktreeBranchName, setWelcomeWorktreeBranchName,
    welcomeChangelist, setWelcomeChangelist
  } = useWelcomeWorkspace(identityPath)
  const initialWelcomeDraftRef = useRef(useUIStore.getState().getWelcomeDraftForWorkspace(draftProjectKey))
  const [welcomeCreator, setWelcomeCreator] = useState(() => initialWelcomeDraftRef.current?.creator === true)
  const workspaceConfig = useConfig()
  const configuredApprovalDefault = readConfigValue(workspaceConfig, 'Permissions.DefaultApprovalPolicy')
  const { welcomeApprovalPolicy, welcomeApprovalPolicyDirty, setWelcomeApprovalPolicyFromUser } =
    useWelcomeApprovalPolicy(configuredApprovalDefault)
  const [skillCatalogReady, setSkillCatalogReady] = useState(false)
  const sendInFlightRef = useRef(false)
  const skipDraftPersistRef = useRef(false)
  const draftHydratedRef = useRef(false)
  const [draftHydrated, setDraftHydrated] = useState(false)
  const draftHydratingRef = useRef(false)
  const userEditedBeforeHydrationRef = useRef(false)
  const latestDraftTextRef = useRef('')
  const latestDraftSegmentsRef = useRef<ComposerDraftSegment[]>([])
  const latestDraftSelectionRef = useRef<{ start: number; end: number } | null>(null)
  const welcomeDraftStageSeq = useUIStore((s) => s.welcomeDraftStageSeq)
  const hydratedStageSeqRef = useRef(welcomeDraftStageSeq)
  const modelControls = useWelcomeModelControls({ workspaceConfig, initialDraftRef: initialWelcomeDraftRef, workspaceReady })
  const { providerId, modelName, reasoningConfig, speedValue, modelLoading, modelCatalog, hydrateDraft } = modelControls
  const richRef = useRef<RichInputAreaHandle>(null)
  const voiceLive = useMemo(() => richInputVoiceLive(richRef), [])
  const threadReferences = useComposerThreadReferences(null, richRef)
  const browserMentions = useComposerBrowserMentions(richRef)
  const voiceRecording = useVoiceStore((state) => state.recording?.threadId === voiceThreadId)
  const voiceIntent = useVoiceStore((state) => voiceProcessingIntent(state.snapshot, state.finalizing, voiceThreadId))
  const voiceProcessing = voiceIntent != null
  const voiceSending = voiceIntent === 'send'
  const compactVoiceFooter = useVoiceStore((state) => shouldUseCompactVoiceFooter(
    state.snapshot,
    state.recording?.threadId,
    state.finalizing?.threadId,
    voiceThreadId
  ))
  const connectionStatus = useConnectionStore((s) => s.status)
  const capabilities = useConnectionStore((s) => s.capabilities)
  const creatorControls = useComposerCreatorControls({
    available: true,
    creator: welcomeCreator,
    onChange: setWelcomeCreator
  })
  const locale = useLocale()
  const activeUsageProvider = useProviderSummary(providerId)
  const { addThread, setActiveThreadId } = useThreadStore()
  const setWelcomeDraft = useUIStore((s) => s.setWelcomeDraft)
  const clearWelcomeDraft = useUIStore((s) => s.clearWelcomeDraft)
  const setWelcomeDraftWorkspace = useUIStore((s) => s.setWelcomeDraftWorkspace)

  const isConnected = connectionStatus === 'connected' && workspaceReady &&
    (capabilities?.workspaceConfigManagement !== true || workspaceConfig != null)
  const openingWorkspace = useDelayedFlag(connectionStatus === 'connecting' || !workspaceReady, WORKSPACE_OPENING_PLACEHOLDER_DELAY_MS)
  const busy = !isConnected
  const showMentionPopover = atQuery !== null && !mentionDismissed && !remoteWorkspace
  const canUseCommandPicker = capabilities?.commandManagement === true
  const canUseSkillPicker = capabilities?.skillsManagement === true
  const canUseThreadGoals = capabilities?.threadGoals === true
  const canUseAgentProfiles = capabilities?.agentProfileManagement === true
  const [profilePickerOpen, setProfilePickerOpen] = useState(false)
  const [persistentPickerOpen, setPersistentPickerOpen] = useState(false)
  const visibleReasoningEfforts = useComposerPreferencesStore((s) => s.visibleReasoningEfforts)
  const persistentSettingEnabled = visibleReasoningEfforts.includes('persistent')
  const persistentModels = useMemo(() => findPersistentModels(modelCatalog), [modelCatalog])
  const resolvedProfileName = useResolvedProfileName(selectedProfileId ?? undefined, workspacePath)
  const canUseSystemActions = true
  const canUseSlashPicker = canUseCommandPicker || canUseSkillPicker || canUseThreadGoals || canUseSystemActions
  const normalizedSlashQuery = slashQuery?.toLowerCase() ?? null
  const isExactSystemSlashQuery = normalizedSlashQuery === 'plan' || normalizedSlashQuery === 'agent' || normalizedSlashQuery === 'init'
  const showSlashPopover = slashQuery !== null && !slashDismissed && canUseSlashPicker && !isExactSystemSlashQuery
  const showCommandQueryPopover = commandQuery !== null && canUseSlashPicker
  const showCommandPopover = showSlashPopover || showCommandQueryPopover
  const commandPopoverQuery = commandQuery ?? slashQuery ?? ''
  const showSkillPopover = skillQuery !== null && !skillDismissed && canUseSkillPicker
  const { initAvailable, status: builtinCommandStatus } = useBuiltinCommandAvailability({
    enabled: canUseCommandPicker
  })
  const skillsLoading = useSkillsStore((s) => s.loading)
  const fetchSkills = useSkillsStore((s) => s.fetchSkills)
  const availableSkills = useSlashSkills()

  useEffect(() => {
    setWelcomeDraftWorkspace(draftProjectKey)
  }, [draftProjectKey, setWelcomeDraftWorkspace])
  const richRefCatalog = useMemo(
    () => ({
      skills: availableSkills
    }),
    [availableSkills]
  )
  const systemActions = useMemo(
    () => {
      const actions = []
      if (canUseCommandPicker && initAvailable) {
        actions.push({
          id: 'init',
          label: t('cmd.init'),
          description: t('composer.system.init.description'),
          keywords: ['init', 'agents'],
          icon: <FileText size={15} strokeWidth={2} aria-hidden />
        })
      }
      // A profile-backed thread runs its agent's fixed capability scope, so it has no Plan/Agent mode.
      if (!selectedProfileId) {
        actions.push({
          id: 'planMode',
          label: t('composer.mode.plan'),
          description: t('composer.system.plan.description'),
          keywords: ['plan', 'agent', '计划'],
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
      if (persistentSettingEnabled) {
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
      return actions
    },
    [canUseAgentProfiles, canUseCommandPicker, canUseThreadGoals, creatorControls.action, initAvailable, persistentSettingEnabled, selectedProfileId, t]
  )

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

  const onSelectFile = useCallback((relativePath: string): void => {
    richRef.current?.insertFileTag(relativePath)
  }, [])

  const toggleWelcomeMode = useCallback((): void => {
    setWelcomeMode((m) => (m === 'agent' ? 'plan' : 'agent'))
  }, [])

  const enterGoalComposeMode = useCallback((): void => {
    setGoalComposeMode(true)
    window.setTimeout(() => richRef.current?.focus(), 0)
  }, [])

  const onSelectSkill = useCallback((skillName: string): void => {
    richRef.current?.insertSkillTag(skillName)
  }, [])

  useEffect(() => {
    if (isConnected) {
      richRef.current?.focus()
    }
  }, [isConnected])

  useEffect(() => {
    if (!canUseSkillPicker) {
      setSkillCatalogReady(true)
      return
    }
    setSkillCatalogReady(false)
    void fetchSkills().finally(() => {
      setSkillCatalogReady(true)
    })
  }, [canUseSkillPicker, fetchSkills])

  useEffect(() => {
    if (hydratedStageSeqRef.current !== welcomeDraftStageSeq) {
      hydratedStageSeqRef.current = welcomeDraftStageSeq
      initialWelcomeDraftRef.current = useUIStore.getState().getWelcomeDraftForWorkspace(draftProjectKey)
      draftHydratedRef.current = false
      userEditedBeforeHydrationRef.current = false
    }
    const persistedText = readPlainComposerDraft(welcomeScopeKey(draftProjectKey))
    const welcomeDraft: WelcomeDraft | null = initialWelcomeDraftRef.current ?? (persistedText ? { text: persistedText, segments: [], images: [], mode: 'agent' as const, model: 'Default', updatedAt: 0 } : null)
    if (draftHydratedRef.current) return
    if (!welcomeDraft) {
      draftHydratedRef.current = true
      setDraftHydrated(true)
      return
    }
    if (userEditedBeforeHydrationRef.current) {
      draftHydratedRef.current = true
      setDraftHydrated(true)
      return
    }
    const hasStructuredSegments = Array.isArray(welcomeDraft.segments) && welcomeDraft.segments.length > 0
    const commandCatalogReady =
      !canUseCommandPicker ||
      builtinCommandStatus === 'ready' ||
      builtinCommandStatus === 'error'
    const refsCatalogReady = hasStructuredSegments || (commandCatalogReady && skillCatalogReady)
    if (!refsCatalogReady) return

    draftHydratingRef.current = true
    try {
      richRef.current?.setContent({
        text: welcomeDraft.text,
        segments: welcomeDraft.segments
      })
      richRef.current?.setSelectionRange({
        start: welcomeDraft.selectionStart ?? welcomeDraft.text.length,
        end: welcomeDraft.selectionEnd ?? welcomeDraft.selectionStart ?? welcomeDraft.text.length
      })
    } finally {
      draftHydratingRef.current = false
    }
    latestDraftSelectionRef.current = {
      start: welcomeDraft.selectionStart ?? welcomeDraft.text.length,
      end: welcomeDraft.selectionEnd ?? welcomeDraft.selectionStart ?? welcomeDraft.text.length
    }
    latestDraftTextRef.current = welcomeDraft.text
    latestDraftSegmentsRef.current = richRef.current?.getSegments() ?? [...(welcomeDraft.segments ?? [])]
    setImages(welcomeDraft.images)
    setFiles([...(welcomeDraft.files ?? [])])
    setWelcomeMode(welcomeDraft.mode)
    setWelcomeCreator(welcomeDraft.creator === true)
    hydrateDraft(welcomeDraft)
    setContentRevision((n) => n + 1)
    draftHydratedRef.current = true
    setDraftHydrated(true)
  }, [canUseCommandPicker, builtinCommandStatus, skillCatalogReady, welcomeDraftStageSeq])

  const contextKey = welcomeScopeKey(draftProjectKey)
  const contexts = useComposerContextStore((state) => state.getContexts(contextKey))
  const pastedText = usePastedText(contextKey, workspacePath, remoteWorkspace)

  const buildWelcomeDraftSnapshot = useCallback((): Omit<WelcomeDraft, 'updatedAt'> | null => {
    const text = richRef.current?.getText() ?? latestDraftTextRef.current
    const segments = richRef.current?.getSegments() ?? latestDraftSegmentsRef.current
    const selection = latestDraftSelectionRef.current ?? richRef.current?.getSelectionRange()
    const hasText = text.trim().length > 0
    const hasImages = images.length > 0
    const hasFiles = files.length > 0 || useComposerContextStore.getState().getContexts(contextKey).length > 0
    const model = modelName || 'Default'
    const hasCustomReasoning = reasoningConfig.enabled
      || reasoningConfig.effort !== DEFAULT_REASONING_CONFIG.effort
      || reasoningConfig.output !== DEFAULT_REASONING_CONFIG.output
    const hasCustomSettings = welcomeMode !== 'agent'
      || welcomeCreator
      || model !== 'Default'
      || hasCustomReasoning
    const fallbackCaret = text.length

    if (!hasText && !hasImages && !hasFiles && !hasCustomSettings) return null

    return {
      text,
      segments: [...segments],
      selectionStart: selection?.start ?? fallbackCaret,
      selectionEnd: selection?.end ?? fallbackCaret,
      images: [...images],
      files: [...files],
      mode: welcomeMode,
      ...(welcomeCreator ? { creator: true } : {}),
      providerId,
      model,
      reasoning: reasoningConfig,
      speed: speedValue
    }
  }, [files, images, modelName, providerId, reasoningConfig, speedValue, welcomeCreator, welcomeMode])

  const flushWelcomeDraft = useCallback((): void => {
    if (skipDraftPersistRef.current) return
    const snapshot = buildWelcomeDraftSnapshot()
    savePlainComposerDraft(contextKey, snapshot?.text ?? '')
    if (snapshot) setWelcomeDraft(snapshot, draftProjectKey)
    else clearWelcomeDraft(draftProjectKey)
  }, [buildWelcomeDraftSnapshot, clearWelcomeDraft, contextKey, draftProjectKey, setWelcomeDraft])

  const clearWelcomeComposer = useCallback((): void => {
    skipDraftPersistRef.current = true
    latestDraftTextRef.current = ''
    latestDraftSegmentsRef.current = []
    latestDraftSelectionRef.current = null
    savePlainComposerDraft(contextKey, '')
    clearWelcomeDraft(draftProjectKey)
    useComposerContextStore.getState().clearContexts(contextKey)
    richRef.current?.clear()
    setImages([])
    setFiles([])
  }, [clearWelcomeDraft, contextKey, draftProjectKey])

  const restoreWelcomeComposer = useCallback((
    snapshot: Omit<WelcomeDraft, 'updatedAt'> | null,
    contexts: ComposerContextRecord[]
  ): void => {
    skipDraftPersistRef.current = false
    if (!snapshot) return
    setWelcomeDraft(snapshot, draftProjectKey)
    savePlainComposerDraft(contextKey, snapshot.text)
    if (contexts.length > 0) useComposerContextStore.getState().setContexts(contextKey, contexts)
  }, [contextKey, draftProjectKey, setWelcomeDraft])

  useEffect(() => {
    if (!draftHydratedRef.current) return
    const timer = setTimeout(() => {
      flushWelcomeDraft()
    }, WELCOME_DRAFT_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [contentRevision, files, flushWelcomeDraft, images, modelName, reasoningConfig, speedValue, welcomeCreator, welcomeMode])

  const latestFlushWelcomeDraft = useRef(flushWelcomeDraft)
  latestFlushWelcomeDraft.current = flushWelcomeDraft
  useEffect(() => {
    return () => {
      if (!draftHydratedRef.current || skipDraftPersistRef.current) return
      latestFlushWelcomeDraft.current()
    }
  }, [])

  const switchWelcomeWorkspace = useCallback(async (nextWorkspacePath: string): Promise<void> => {
    if (nextWorkspacePath === workspacePath) return
    flushWelcomeDraft()
    await window.api.workspace.switch(nextWorkspacePath)
    useUIStore.getState().setWelcomeDraftWorkspace(nextWorkspacePath)
  }, [flushWelcomeDraft, workspacePath])

  const { saveDataUrlAsTemp, onPasteImage, attachDroppedFiles } = useComposerAttachments({ remoteWorkspace, images, setImages, setFiles, t })

  const showGoalUnavailable = useCallback((): void => {
    addToast(t('goal.toast.unsupported'), 'warning')
  }, [t])

  const welcomeThreadConfiguration = useMemo(() => buildWelcomeThreadConfiguration({
    mode: selectedProfileId ? 'agent' : welcomeMode,
    providerId,
    model: modelName,
    reasoning: reasoningConfig,
    speed: speedValue,
    approvalPolicy: welcomeApprovalPolicy,
    approvalPolicyExplicit: welcomeApprovalPolicyDirty,
    agentProfileId: selectedProfileId
  }), [modelName, providerId, reasoningConfig, selectedProfileId, speedValue, welcomeApprovalPolicy, welcomeApprovalPolicyDirty, welcomeMode])

  const startWelcomeThread = useCallback(async (firstMessage: string, displayName?: string, target = captureComposerAttachmentTarget()): Promise<ThreadSummary> => {
    const identity = {
      channelName: 'dotcraft-desktop',
      userId: 'local',
      channelContext: `workspace:${identityPath}`,
      workspacePath: identityPath
    }
    const chatFolder = startsInChatFolder(identityPath, remoteWorkspace)
      ? await chatFolderThreadStart(firstMessage, welcomeThreadConfiguration)
      : null
    const runtimeWorkspaceRoots = remoteWorkspace || chatFolder ? undefined : runtimeWorkspaceRootsFor(identityPath)
    const cwd = chatFolder?.cwd ?? runtimeWorkspaceRoots?.[0]
    const startParams = {
      identity,
      historyMode: 'server',
      config: chatFolder?.config ?? welcomeThreadConfiguration,
      ...(displayName ? { displayName } : {}),
      ...(cwd ? { cwd } : {}),
      ...(runtimeWorkspaceRoots ? { runtimeWorkspaceRoots } : {})
    }

    const thread = welcomeWorkspaceMode === 'worktree' && !chatFolder
      ? await createWelcomeWorktreeThread({
          workspacePath: identityPath,
          sourceWorkspacePath,
          local: !remoteWorkspace,
          params: {
            ...startParams,
            baseRef: welcomeBaseRef || undefined,
            branchName: welcomeWorktreeBranchName || undefined
          },
          localParams: startParams
        })
      : (await target.request('thread/start', startParams, undefined, { attachmentOwner: 'warm' }) as unknown as { thread: ThreadSummary }).thread

    if (welcomeChangelist && welcomeChangelist !== 'default') {
      try {
        await usePerforceChangelistStore.getState().setTarget(thread.id, welcomeChangelist)
      } catch {
      }
    }
    if (target.source) registerThreadConnection(thread.id, { ...target.source, threadId: thread.id, workspaceKey: normalizeWorkspaceProjectKey(target.source.connectionKey), capabilities: null })
    if (welcomeCreator) await setThreadCreator(thread.id, true)
    return thread
  }, [
    identityPath,
    sourceWorkspacePath,
    remoteWorkspace,
    welcomeBaseRef,
    welcomeChangelist,
    welcomeCreator,
    welcomeThreadConfiguration,
    welcomeWorkspaceMode,
    welcomeWorktreeBranchName
  ])

  const openOrDetachCreatedThread = useCallback((threadId: string): void => {
    handOffWelcomePanel(contextKey, threadId)
    if (useThreadStore.getState().activeThreadId == null) {
      setActiveThreadId(threadId)
      return
    }
    const pending = useUIStore.getState().consumePendingWelcomeTurnIfMatch(threadId)
    if (pending) {
      void startPendingWelcomeTurn({ threadId, pending, workspacePath: identityPath, translate: t })
    }
  }, [contextKey, identityPath, setActiveThreadId, t])

  const welcomeThreadName = useCallback((visibleText: string, imagesCount: number, filesCount: number): string => (
    getFallbackThreadName({
      visibleText,
      imagesCount,
      filesCount,
      fallbackThreadName: t('toast.imageMessage'),
      fileFallbackThreadName: t('toast.fileReferenceMessage'),
      attachmentFallbackThreadName: t('toast.attachmentMessage')
    })
  ), [t])

  const createGoalBackedThread = useCallback(async (objective: string, draft?: Parameters<typeof buildGoalObjective>[0]): Promise<boolean> => {
    if (!canUseThreadGoals) {
      showGoalUnavailable()
      return false
    }
    let trimmedObjective = objective.trim()
    if (!trimmedObjective) {
      addToast(t('goal.toast.emptyObjective'), 'warning')
      return false
    }
    if (!isConnected || sendInFlightRef.current || modelLoading) {
      return false
    }

    sendInFlightRef.current = true
    const submittedDraft = buildWelcomeDraftSnapshot()
    const submittedContexts = useComposerContextStore.getState().getContexts(contextKey)
    const requestId = crypto.randomUUID()
    const target = captureComposerAttachmentTarget()

    const preview = buildComposerInputParts({ text: trimmedObjective })
    const title = threadTitleRequest({ bodyText: preview.bodyText })
    const threadName = title?.provisionalTitle ?? welcomeThreadName(preview.visibleText, 0, 0)

    let createdThreadId: string | null = null
    try {
      setMascotBounce((n) => n + 1)
      useUIStore.getState().setPendingThreadCreation({
        requestId,
        createdAt: Date.now(),
        workspacePath: identityPath,
        text: trimmedObjective,
        inputParts: preview.inputParts,
        sentAsGoal: true,
        ...(welcomeCreator ? { creator: true } : {}),
        threadName,
        configuration: welcomeThreadConfiguration as ThreadConfigurationWire
      })
      useUIStore.getState().setActiveMainView('conversation')
      clearWelcomeComposer()
      const thread = await startWelcomeThread(trimmedObjective, title?.provisionalTitle, target)
      createdThreadId = thread.id
      useUIStore.getState().resolvePendingThreadCreation(requestId, thread.id)

      if (draft) {
        const prepared = await prepareComposerAttachments({ ...draft, threadId: thread.id, workspacePath: thread.workspacePath || identityPath, target })
        trimmedObjective = buildGoalObjective({ ...draft, ...prepared })
      }
      const goalResult = await target.request('thread/goal/set', {
        threadId: thread.id,
        objective: trimmedObjective
      })
      const goal = extractGoal(goalResult)
      const { inputParts } = buildComposerInputParts({ text: trimmedObjective })

      addThread({ ...thread, displayName: thread.displayName || threadName, ...(goal ? { goal } : {}) })
      if (goal) {
        useThreadStore.getState().setThreadGoal(goal)
      }
      useUIStore.getState().setPendingWelcomeTurn({
        threadId: thread.id,
        text: trimmedObjective,
        modelSettings: modelSettingsFromConfiguration(welcomeThreadConfiguration as ThreadConfigurationWire),
        inputParts,
        sentAsGoal: true,
        ...(title ? { title } : {})
      })
      openOrDetachCreatedThread(thread.id)
      return true
    } catch (err) {
      if (createdThreadId) await deleteUnusedWelcomeThread(createdThreadId, target)
      useUIStore.getState().setPendingThreadCreation(null)
      restoreWelcomeComposer(submittedDraft, submittedContexts)
      if (!isWorktreeCreationCancelled(err)) addToast(t('goal.toast.updateFailed', { error: describeComposerAttachmentError(locale, err) }), 'error')
      return false
    } finally {
      sendInFlightRef.current = false
    }
  }, [
    addThread,
    canUseThreadGoals,
    clearWelcomeDraft,
    isConnected,
    draftProjectKey,
    locale,
    modelLoading,
    openOrDetachCreatedThread,
    showGoalUnavailable,
    startWelcomeThread,
    welcomeCreator,
    welcomeThreadConfiguration,
    welcomeThreadName,
    t
  ])

  const executeWelcomeGoalCommand = useCallback(async (command: GoalSlashCommand): Promise<boolean> => {
    if (!canUseThreadGoals) {
      showGoalUnavailable()
      return false
    }
    if (command.kind === 'show') {
      enterGoalComposeMode()
      return true
    }
    if (command.kind === 'set') return createGoalBackedThread(command.objective)
    addToast(t('goal.toast.noCurrent'), 'warning')
    return false
  }, [canUseThreadGoals, createGoalBackedThread, enterGoalComposeMode, showGoalUnavailable, t])

  const sendFromWelcome = useCallback(async (draftOverride?: ThreadComposerDraftInput): Promise<void> => {
    if (hasPendingPastedText(contextKey)) return
    const text = draftOverride?.text ?? richRef.current?.getText() ?? ''
    const segments = draftOverride?.segments ?? richRef.current?.getSegments() ?? []
    const inputImages = draftOverride?.images ?? images
    const inputFiles = draftOverride?.files ?? files
    const inputContexts = draftOverride?.contexts ?? useComposerContextStore.getState().getContexts(contextKey)
    const trimmed = text.trim()
    const isInitCommand = trimmed.toLowerCase() === '/init'
    if (
      (!trimmed && inputImages.length === 0 && inputFiles.length === 0 && inputContexts.length === 0) ||
      sendInFlightRef.current ||
      !isConnected ||
      modelLoading
    ) {
      return
    }

    if (goalComposeMode) {
      const objective = buildGoalObjective({ text, segments, files: inputFiles, images: inputImages })
      if (!objective.trim()) {
        addToast(t('goal.toast.emptyObjective'), 'warning')
        return
      }
      const created = await createGoalBackedThread(objective, { text, segments, files: inputFiles, images: inputImages })
      if (created) setGoalComposeMode(false)
      return
    }

    if (persistentSettingEnabled && isPersistentSlashCommand(trimmed)) {
      if (modelSupportsPersistent(modelCatalog, modelName)) {
        modelControls.handleReasoningChange('persistent')
      } else {
        setPersistentPickerOpen(true)
      }
      richRef.current?.clear()
      setImages([])
      setFiles([])
      return
    }

    const creatorCommand = creatorControls.action !== null && isCreatorSlashCommand(trimmed)
    const systemCommand = parseWelcomeSystemSlashCommand(trimmed)
    if (creatorCommand || systemCommand) {
      if (creatorCommand) creatorControls.toggle()
      else if (systemCommand) setWelcomeMode(systemCommand.kind)
      richRef.current?.clear()
      setImages([])
      setFiles([])
      return
    }

    const goalCommand = parseGoalSlashCommand(trimmed)
    if (goalCommand) {
      const clearInput = await executeWelcomeGoalCommand(goalCommand)
      if (clearInput) {
        richRef.current?.clear()
        setImages([])
        setFiles([])
      }
      return
    }

    sendInFlightRef.current = true
    const capturedImages = [...inputImages]
    const capturedFiles = [...inputFiles]
    const capturedSegments = [...segments]
    const submittedDraft = buildWelcomeDraftSnapshot()
    const requestId = crypto.randomUUID()
    const target = captureComposerAttachmentTarget()

    const preview = buildComposerInputParts({
      text: trimmed,
      segments: capturedSegments,
      contexts: inputContexts,
      files: capturedFiles,
      images: capturedImages
    })
    const fallbackName = welcomeThreadName(preview.visibleText, capturedImages.length, capturedFiles.length)
    const title = threadTitleRequest({
      bodyText: preview.bodyText,
      comments: inputContexts.filter(isLineCommentContext),
      visibleText: preview.visibleText,
      referencesTitle: fallbackName
    })
    const threadName = title?.provisionalTitle ?? fallbackName

    let createdThreadId: string | null = null
    try {
      setMascotBounce((n) => n + 1)
      useUIStore.getState().setPendingThreadCreation({
        requestId,
        createdAt: Date.now(),
        workspacePath: identityPath,
        text: preview.visibleText,
        inputParts: preview.inputParts,
        ...(welcomeCreator ? { creator: true } : {}),
        threadName,
        configuration: welcomeThreadConfiguration as ThreadConfigurationWire
      })
      useUIStore.getState().setActiveMainView('conversation')
      clearWelcomeComposer()
      const thread = await startWelcomeThread(preview.visibleText, title?.provisionalTitle, target)
      createdThreadId = thread.id
      useUIStore.getState().resolvePendingThreadCreation(requestId, thread.id)
      const turnText = isInitCommand ? await expandInitCommand(thread.id, target.request) : trimmed
      const prepared = await prepareComposerAttachments({ threadId: thread.id, workspacePath: thread.workspacePath || identityPath, files: capturedFiles, images: capturedImages, contexts: inputContexts, target })
      const { inputParts } = buildComposerInputParts({ text: turnText, segments: isInitCommand ? undefined : capturedSegments, ...prepared })
      useUIStore.getState().setPendingWelcomeTurn({
        threadId: thread.id,
        text: turnText,
        modelSettings: modelSettingsFromConfiguration(welcomeThreadConfiguration as ThreadConfigurationWire),
        inputParts,
        images: prepared.images.length > 0 ? prepared.images : undefined,
        files: prepared.files.length > 0 ? prepared.files : undefined,
        ...(title ? { title } : {})
      })
      addThread({ ...thread, displayName: thread.displayName || threadName })
      openOrDetachCreatedThread(thread.id)
    } catch (err) {
      console.error('Failed to start thread from welcome composer:', err)
      if (createdThreadId) await deleteUnusedWelcomeThread(createdThreadId, target)
      useUIStore.getState().setPendingThreadCreation(null)
      restoreWelcomeComposer(submittedDraft, inputContexts)
      if (!isWorktreeCreationCancelled(err)) addToast(describeComposerAttachmentError(locale, err), 'error')
    } finally {
      sendInFlightRef.current = false
    }
  }, [
    creatorControls,
    files,
    images,
    isConnected,
    addThread,
    openOrDetachCreatedThread,
    startWelcomeThread,
    welcomeCreator,
    welcomeThreadConfiguration,
    welcomeThreadName,
    modelLoading,
    clearWelcomeDraft,
    draftProjectKey,
    executeWelcomeGoalCommand,
    goalComposeMode,
    createGoalBackedThread,
    locale,
    remoteWorkspace,
    t
  ])

  const captureWelcomeVoiceDraft = useCallback((): ThreadComposerDraftInput => ({
    text: richRef.current?.getText() ?? latestDraftTextRef.current,
    segments: richRef.current?.getSegments() ?? latestDraftSegmentsRef.current,
    images: [...images],
    files: [...files],
    contexts: useComposerContextStore.getState().getContexts(contextKey)
  }), [files, images, contextKey])

  const applyWelcomeVoiceDraft = useCallback((draft: ThreadComposerDraftInput): void => {
    richRef.current?.setContent({ text: draft.text, segments: draft.segments })
    richRef.current?.setSelectionRange({ start: draft.text.length, end: draft.text.length })
    latestDraftTextRef.current = draft.text
    latestDraftSegmentsRef.current = [...draft.segments]
    latestDraftSelectionRef.current = { start: draft.text.length, end: draft.text.length }
    setImages([...draft.images])
    setFiles([...draft.files])
    useComposerContextStore.getState().setContexts(contextKey, draft.contexts ?? [])
    setContentRevision((revision) => revision + 1)
    useComposerDraftStore.getState().clearDraft(voiceThreadId)
  }, [voiceThreadId])

  useEffect(() => draftHydrated ? registerComposerVoiceTarget(voiceThreadId, {
    capture: captureWelcomeVoiceDraft,
    apply: applyWelcomeVoiceDraft,
    submit: sendFromWelcome,
    live: voiceLive
  }) : undefined, [applyWelcomeVoiceDraft, captureWelcomeVoiceDraft, draftHydrated, sendFromWelcome, voiceThreadId, voiceLive])

  useEffect(() => () => releaseComposerVoiceSubmittersForOrigin(voiceThreadId), [voiceThreadId])

  const onSelectSystemAction = useCallback((actionId: string): void => {
    setSlashDismissed(true)
    richRef.current?.removeCommandQuery()
    if (actionId === 'init') {
      richRef.current?.setContent({ text: '/init', segments: [] })
      void sendFromWelcome()
      return
    }
    if (actionId === 'planMode') {
      toggleWelcomeMode()
      return
    }
    if (actionId === CREATOR_SYSTEM_ACTION_ID) {
      creatorControls.toggle()
      return
    }
    if (actionId === 'profile') {
      setProfilePickerOpen(true)
      return
    }
    if (actionId === PERSISTENT_SYSTEM_ACTION_ID) {
      if (!persistentSettingEnabled) return
      if (modelSupportsPersistent(modelCatalog, modelName)) {
        modelControls.handleReasoningChange('persistent')
      } else {
        setPersistentPickerOpen(true)
      }
      return
    }
    if (actionId !== 'goal') return
    if (goalComposeMode) setGoalComposeMode(false)
    else enterGoalComposeMode()
  }, [creatorControls, enterGoalComposeMode, goalComposeMode, modelCatalog, modelControls, modelName, persistentSettingEnabled, sendFromWelcome, toggleWelcomeMode])

  const onDragOver = useCallback((e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverThread(threadReferences.isThreadDrag(e))
    setDragOver(true)
  }, [remoteWorkspace, threadReferences])

  const onDragLeave = useCallback((e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
  }, [])

  useComposerFileReferenceRequest(richRef, workspacePath, busy, welcomeScopeKey(draftProjectKey), draftHydrated)
  useComposerPrefillRequest(richRef, draftHydrated)

  useComposerImageAttachmentRequest((image) => {
    void saveDataUrlAsTemp(image.dataUrl, image.fileName, image.mimeType)
    setTimeout(() => richRef.current?.focus(), 0)
  })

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

  const canSend = useMemo(() => {
    const textLen = (richRef.current?.getText() ?? '').trim().length
    return (textLen > 0 || images.length > 0 || files.length > 0 || contexts.length > 0) && pastedText.pending === 0 && isConnected && !modelLoading
  }, [contentRevision, contexts.length, pastedText.pending, files.length, images.length, isConnected, modelLoading])
  const canSendWithVoice = voiceRecording || (canSend && !voiceProcessing)
  const submitOrStopVoice = useCallback((): void => {
    if (voiceRecording) {
      void useVoiceStore.getState().stopRecording('send')
      return
    }
    void sendFromWelcome()
  }, [sendFromWelcome, voiceRecording])

  const mascotSpeed = effectiveSpeed(modelCatalog.find((model) => model.id === modelName)?.speed, speedValue) === 'standard'
    ? 'standard'
    : 'fast'

  return (
    <div
      style={{
        display: 'flex',
        flex: 1,
        flexDirection: 'column',
        position: 'relative',
        minHeight: 0,
        background: 'transparent',
        overflow: 'hidden'
      }}
    >
      <div style={welcomeHeaderActionsSlot}>
        <DetailPanelToggleButton />
      </div>
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          padding: '0 clamp(20px, 4vw, 40px)'
        }}
      >
        <ConversationColumn
          ref={welcomeContentRef}
          style={{ flex: '1 0 auto', display: 'flex', flexDirection: 'column' }}
        >
          <div className="welcome-hero">
            <div className="welcome-heading-block">
              <WelcomeHeading
                workspacePath={workspacePath}
                onSelectWorkspace={switchWelcomeWorkspace}
              />
            </div>
          </div>

          <div className="welcome-composer-dock">
            <ComposerShell
              mascotOutfit={creatorControls.mascotOutfit}
              mascotOutfitSignal={creatorControls.mascotOutfitSignal}
              before={<DesktopPluginSurface name="composer.before" context={desktopPluginSurfaceContext} />}
              adaptiveToolbar
              inputEffectsVoiceOrigin={voiceThreadId}
              desktopPluginSurfaceContext={desktopPluginSurfaceContext}
              dragOver={dragOver}
              dropLabel={t(dragOverThread ? 'composer.dropThread' : 'composer.dropImage')}
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              focused={editorFocused}
              showMascot
              mascotBounceSignal={mascotBounce}
              mascotReasoningEffort={toComposerMascotReasoningEffort(
                reasoningConfig.enabled ? reasoningConfig.effort : 'off'
              )}
              mascotSpeed={mascotSpeed}
              mascotName={resolvedProfileName}
              attachmentStrip={
                <AttachmentStrip
                  hasContextAttachments={contexts.length > 0 || pastedText.pending > 0}
                  contextAttachments={<ComposerContextAttachments threadId={contextKey} editorRef={richRef} pastedText={pastedText} />}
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
                    <ProfilePickerPopover
                      visible={profilePickerOpen}
                      activeProfileId={selectedProfileId ?? undefined}
                      onPick={(profileId) => {
                        setSelectedProfileId(profileId)
                        setProfilePickerOpen(false)
                      }}
                      onClear={() => {
                        setSelectedProfileId(null)
                        setProfilePickerOpen(false)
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
                        void modelControls.handleSelectModelWithReasoning(nextModel, 'persistent')
                      }}
                      onDismiss={() => setPersistentPickerOpen(false)}
                    />
                    <CommandSearchPopover
                      query={commandPopoverQuery}
                      visible={showCommandPopover}
                      loading={builtinCommandStatus === 'loading' || skillsLoading}
                      systemActions={systemActions}
                      skills={availableSkills}
                      onSelectSystemAction={onSelectSystemAction}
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
                      workspacePath={workspacePath}
                      onSelect={onSelectFile}
                      onComplete={(query) => { richRef.current?.completeAtQuery(query) }}
                      onDismiss={() => {
                        setMentionDismissed(true)
                      }}
                      threadMentions={threadReferences.mentions}
                      browserMentions={browserMentions}
                    />
                    <LiveTranscriptEditorFrame threadId={voiceThreadId}>
                      <RichInputArea
                        ref={richRef}
                        chrome="minimal"
                        disabled={busy}
                        suppressSubmit={showMentionPopover || showCommandPopover || showSkillPopover || persistentPickerOpen || modelLoading}
                        voiceOrigin={voiceThreadId}
                        onToggleModeShortcut={toggleWelcomeMode}
                        placeholder={
                          !isConnected
                            ? t('composer.placeholder.connecting')
                            : goalComposeMode
                              ? t('goal.objective.placeholder')
                              : !selectedProfileId && welcomeMode === 'plan'
                                ? t('composer.placeholder.plan')
                                : t(remoteWorkspace ? 'composer.placeholder.ask' : 'welcomeComposer.placeholder.ask')
                        }
                        onSubmit={() => {
                          submitOrStopVoice()
                        }}
                        onAtQuery={remoteWorkspace ? undefined : handleAtQuery}
                        onSlashQuery={handleSlashQuery}
                        onCommandQuery={handleCommandQuery}
                        onSkillQuery={handleSkillQuery}
                        onContentChange={() => {
                          if (!draftHydratedRef.current && !draftHydratingRef.current) {
                            userEditedBeforeHydrationRef.current = true
                          }
                          latestDraftTextRef.current = richRef.current?.getText() ?? latestDraftTextRef.current
                          latestDraftSegmentsRef.current =
                            richRef.current?.getSegments() ?? latestDraftSegmentsRef.current
                          setContentRevision((n) => n + 1)
                        }}
                        onSelectionChange={(range) => {
                          if (range) {
                            latestDraftSelectionRef.current = range
                          }
                        }}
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
                </div>
              }
              footerLeading={
                <ComposerToolbarLeadingSlots
                  context={desktopPluginSurfaceContext}
                  compact={compactVoiceFooter}
                  commands={(
                    <ComposerCommandTrigger
                      label={t('composer.openCommands')}
                      expanded={showCommandPopover}
                      active={showCommandQueryPopover}
                      disabled={!canUseSlashPicker || busy}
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
                  voiceStatus={<ComposerVoiceInputStatus threadId={voiceThreadId} />}
                  permissions={!compactVoiceFooter ? (
                    <WelcomeApprovalPolicyPicker
                      value={welcomeApprovalPolicy}
                      onChange={setWelcomeApprovalPolicyFromUser}
                      ready={isConnected}
                    />
                  ) : null}
                  mode={!compactVoiceFooter ? (
                    <>
                      {selectedProfileId ? (
                        <ComposerCustomProfileLabel
                          label={t('composer.mode.custom')}
                          onClear={() => setSelectedProfileId(null)}
                          title={t('composer.customPill.title', { name: resolvedProfileName ?? selectedProfileId })}
                          ariaLabel={t('composer.customPill.aria')}
                        />
                      ) : (
                        <ComposerPlanModeLabel
                          value={welcomeMode}
                          onDisable={() => {
                            setWelcomeMode('agent')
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
                  goal={!compactVoiceFooter ? (
                    canUseThreadGoals && goalComposeMode && (
                        <GoalComposePill
                          label={t('goal.system.label')}
                          title={t('goal.compose.active')}
                          ariaLabel={t('goal.compose.exit')}
                          onExit={() => setGoalComposeMode(false)}
                        />
                      )
                  ) : null}
                />
              }
              footerAction={
                <ComposerToolbarTrailingSlots
                  context={desktopPluginSurfaceContext}
                  model={!compactVoiceFooter ? (
                    <WelcomeModelPicker controls={modelControls} />
                  ) : null}
                  voice={<VoiceInputControl threadId={voiceThreadId} />}
                  submit={(
                    <ActionTooltip
                      label={t(voiceSending ? 'voice.control.processing' : 'welcome.sendAria')}
                      shortcut={canSendWithVoice ? ACTION_SHORTCUTS.send : undefined}
                      placement="top"
                    >
                      <ComposerSendButton
                        tone={canSendWithVoice || voiceSending ? 'enabled' : 'disabled'}
                        onClick={submitOrStopVoice}
                        disabled={!canSendWithVoice}
                        aria-label={t(voiceSending ? 'voice.control.processing' : 'welcome.sendAria')}
                        aria-busy={voiceSending || undefined}
                      >
                        <ComposerSubmitGlyphs glyph={voiceSending ? 'busy' : 'send'} />
                      </ComposerSendButton>
                    </ActionTooltip>
                  )}
                />
              }
              belowFooter={
                <ComposerStatusContent
                  context={desktopPluginSurfaceContext}
                  workspace={openingWorkspace ? <WelcomeFooterSkeleton /> : (
                    <ComposerWorkspaceFooter
                      workspacePath={identityPath}
                      sourceWorkspacePath={sourceWorkspacePath}
                      mode={welcomeWorkspaceMode}
                      variant="welcome"
                      remoteWorkspace={remoteWorkspace}
                      baseRef={welcomeBaseRef}
                      worktreeBranchName={welcomeWorktreeBranchName}
                      onWelcomeModeChange={changeWelcomeWorkspaceMode}
                      onBaseRefChange={setWelcomeBaseRef}
                      onWorktreeBranchNameChange={setWelcomeWorktreeBranchName}
                      onWelcomeWorkspaceChange={switchWelcomeWorkspace}
                      welcomeChangelist={welcomeChangelist}
                      onWelcomeChangelistChange={setWelcomeChangelist}
                    />
                  )}
                  subscription={openingWorkspace ? null : <ProviderUsageBadge provider={activeUsageProvider} />}
                />
              }
            />
            <DesktopPluginSurface name="composer.after" context={desktopPluginSurfaceContext} />
          </div>
        </ConversationColumn>
      </div>
    </div>
  )
}

function WelcomeFooterSkeleton(): JSX.Element {
  const t = useT()
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t('threadList.loading')}
      data-testid="welcome-footer-skeleton"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        minHeight: '28px',
        minWidth: 0,
        flexWrap: 'wrap'
      }}
    >
      <Skeleton width={104} height={18} radius={999} />
      <Skeleton width={112} height={18} radius={999} />
      <Skeleton width={168} height={18} radius={999} />
    </div>
  )
}

const welcomeHeaderActionsSlot: CSSProperties = {
  position: 'absolute',
  top: 0,
  right: 16,
  zIndex: 8,
  height: 'var(--chrome-header-height)',
  display: 'flex',
  alignItems: 'center',
  gap: 8
}

function parseWelcomeSystemSlashCommand(text: string): { kind: 'agent' | 'plan' } | null {
  const trimmed = text.trim().toLowerCase()
  if (trimmed === '/plan') return { kind: 'plan' }
  if (trimmed === '/agent') return { kind: 'agent' }
  return null
}

async function deleteUnusedWelcomeThread(threadId: string, target = captureComposerAttachmentTarget(threadId)): Promise<void> {
  try {
    await target.request('thread/delete', { threadId })
    releaseThreadConnection(threadId)
  } catch {
  }
}
