import type { ProviderInfoWire } from './providerInfo'
import { suppliedByModelService, type ModelServiceState } from '../../../shared/modelService'
import { describeAppServerError } from '../../utils/appServerErrorText'
import type { ModelServiceInfo } from '../../utils/modelServiceInfo'
import { removeModelService, saveModelService, type ModelServiceDraft } from './modelServiceConfigWrites'
import { useSettingsProviderResources, useSettingsResourceScope, isSettingsResourceScopeCurrent } from './useSettingsProviderResources'
import { useSettingsModelResources } from './useSettingsModelResources'
import { createProvider, deleteProvider, ProviderExistsError, providerIdExists, updateProvider } from './providerConfigWrites'
import { BrowserDownloadsSettings } from './BrowserDownloadsSettings'
import { BrowserLinkSettings } from './BrowserLinkSettings'
import { useLinkPreferencesStore } from '../../stores/linkPreferencesStore'
import { BrowserDownloadHistory } from './BrowserDownloadHistory'
import { BrowserUseDomainDialog } from './BrowserUseDomainDialog'
import { ProviderEditor, type ProviderTestResultWire } from './providers/ProviderEditor'
import { ModelServiceEditor } from './providers/ModelServiceEditor'
import { ServiceProviderGroup } from './providers/ServiceProviderGroup'
import { findProviderPreset } from './providers/providerPresets'
import { SettingsTroubleNotice } from './SettingsTroubleNotice'
import {
  applyProviderPreset,
  createProviderDraft,
  isStoredApiKey,
  providerConnectionMode,
  providerDraftFromInfo,
  providerFieldsFromDraft,
  providerUsable,
  type ProviderDraft,
  type ProviderEditorId
} from './providers/providerDraft'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type JSX, type ReactNode } from 'react'
import type { DesktopPluginSettingsSection } from '@dotcraft/plugin'
import {
  MessageCircle,
  Plus,
  Trash2
} from 'lucide-react'
import { addToast } from '../../stores/toastStore'
import { normalizeLocale, SUPPORTED_LOCALES, type AppLocale } from '../../../shared/locales'
import { useSetUiLocale, useT } from '../../contexts/LocaleContext'
import type { MessageKey } from '../../../shared/locales'
import {
  resolveRemoteWebSocketConfig,
  type ConnectionSettingsDraft,
  type RemoteConnectionValidationCode
} from '../../../shared/remoteConnection'
import { setSettingsCloseGuard, useUIStore } from '../../stores/uiStore'
import { isRemoteProjectKey } from '../../../shared/workspaceProjectKey'
import { useConnectionStore } from '../../stores/connectionStore'
import { useProvidersStore } from '../../stores/providersStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import {
  readConfigValue,
  useConfig,
  useConfigSetting,
  useConfigStore
} from '../../stores/configStore'
import { findPluginEntry, usePluginStore } from '../../stores/pluginStore'
import { useSkillsStore } from '../../stores/skillsStore'
import { usePendingRestartStore } from '../../stores/pendingRestartStore'
import {
  replaceCurrentAppNavigationLocation,
  runWithoutAppNavigationRecording
} from '../../stores/appNavigationStore'
import { useSettingsWorkspaceConfigChangeEffects } from '../../hooks/useSettingsWorkspaceConfigChangeEffects'
import { stringifyComposerDraftSegments } from '../conversation/richInputSerialization'
import type { ComposerDraftSegment } from '../../types/composerDraft'
import { IconButton } from '../ui/IconButton'
import { Button } from '../ui/Button'
import { PillSwitch } from '../ui/PillSwitch'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import { SettingsEmptyRow, SettingsGroup, SettingsRow } from './SettingsGroup'
import {
  SETTINGS_SURFACE_CLASS,
  settingsHintStyle,
  settingsLabelStyle,
  settingsMetaTextStyle,
  settingsPlaceholderStyle,
  settingsSectionLabelStyle as sectionLabelStyle
} from './settingsTypography'
import { SettingsDescriptionWithLearnMore } from './SettingsLearnMoreLink'
import { MemorySettings } from '../memory/MemorySettings'
import { PersonalizationPanelShell } from './PersonalizationPanelShell'
import { SettingsPanelShell } from './SettingsPanelShell'
import { SettingsHeaderSlotContext } from './settingsHeaderSlot'
import { WorkspaceResourceNotice } from './WorkspaceResourceNotice'
import { SettingsBreadcrumb } from './SettingsBreadcrumb'
import { PluginIcon, pluginSubtitle, pluginTitle } from '../plugins/PluginCatalogItem'
import { PluginInstallDialog } from '../plugins/PluginInstallDialog'
import controlRowStyles from './panels/computerUse/ComputerUsePanel.module.css'
import { showPluginInstalledToast } from '../plugins/pluginToasts'

import { SettingsSelect } from './ui/SettingsSelect'
import { MemorySettingsGroup } from './panels/memory/MemorySettingsGroup'
import { useDreamsSettings } from './panels/memory/useDreamsSettings'
import { ImageGenerationSettingsGroup } from './panels/imageGeneration/ImageGenerationSettingsGroup'
import { WebSearchSettingsGroup } from './panels/webSearch/WebSearchSettingsGroup'
import { AgentSettingsGroup } from './panels/agent/AgentSettingsGroup'
import { PromptSuggestionsRow } from './panels/PromptSuggestionsRow'
import { InstantInterruptRow } from './panels/instantInterrupt/InstantInterruptRow'
import { SubAgentDefaultModelField } from './panels/subAgentModels/SubAgentDefaultModelField'
import { SegmentedControl } from './ui/SegmentedControl'
import { ProviderListGroup } from './providers/ProviderListGroup'
import { ProviderSelect } from './providers/ProviderSelect'
import { SubAgentModelChoicesGroup } from './panels/subAgentModels/SubAgentModelChoicesGroup'
import { GeneralPanel } from './panels/GeneralPanel'
import { CdpDebuggingRow } from './panels/CdpDebuggingRow'
import { FollowUpBehaviorRow } from './panels/FollowUpBehaviorRow'
import { NewTaskBehaviorRow } from './panels/NewTaskBehaviorRow'
import { DefaultOpenTargetRow } from './panels/DefaultOpenTargetRow'
import { ChatsFolderRow } from './panels/ChatsFolderRow'
import { FeatureTipsRow } from './panels/FeatureTipsRow'
import { ReasoningLevelsRows } from './panels/ReasoningLevelsRows'
import { AutoInstallUpdatesRow } from './panels/AutoInstallUpdatesRow'
import { StartScreenRow } from './panels/StartScreenRow'
import { AutoFixSettingsGroup } from './panels/pullRequests/AutoFixSettingsGroup'
import { NotificationsSettingsGroup } from './panels/NotificationsSettingsGroup'
import { useComposerPreferencesStore } from '../../stores/composerPreferencesStore'
import { UsagePanel } from './panels/UsagePanel'
import { UsageView } from './usage/UsageView'
import { ProfilePanel } from './panels/ProfilePanel'
import { ProfileView } from './ProfileView'
import { McpPanel } from './panels/McpPanel'
import { McpServerEditor } from './panels/mcp/McpServerEditor'
import { isPluginManagedMcpServer, McpServerList } from './panels/mcp/McpServerList'
import { oauthPayload, useMcpDraft } from './panels/mcp/useMcpDraft'
import {
  StatusIndicator,
  statusTextStyle
} from './panels/settingsStatusStyles'
import { usePrefetchSettingsWorktrees } from './panels/worktrees/worktreeSettingsResource'
import { coreSettingsPanels } from './coreSettingsPanels'
import { coreSettingsSectionForTab, coreSettingsSectionTitle } from './coreSettingsSections'
import { settingsContentContainerStyle, settingsMainStyle } from './settingsLayout'
import { SettingsPanelSkeleton } from './SettingsSkeleton'
import { DesktopPluginSettingsPageOutlet } from '../desktopPlugins/DesktopPluginOutlets'
import { DesktopPluginSurface } from '../desktopPlugins/DesktopPluginSurface'
import {
  isDesktopPluginSettingsTab,
  useDesktopPluginRegistry
} from '../../plugins/desktopPluginRegistry'
import type { McpServerConfigWire } from '../../stores/mcpStore'
import { useMcpManagementData } from './panels/mcp/useMcpManagementData'
import type {
  BinarySource,
  BrowserUseApprovalMode,
  ConnectionMode
} from '../../../preload/api'
import type { ConfigChangedPayload } from '../../utils/configChanged'
import { isSessionImportAvailable } from '../../utils/sessionImport'
import { providerPreferenceEdit, resolveWorkspaceProviderFromConfig } from '../../utils/workspaceCoreConfig'
import {
  cloneModelPreference,
  createManualModelPreference,
  findProviderPreference,
  readProviderPreferences,
  type ModelPreference
} from '../../../shared/modelPreference'
import { useModelCatalogStore } from '../../stores/modelCatalogStore'
import {
  createCatalogDefaultPreference,
  normalizePreferenceForModel,
  PreferenceModelPicker
} from '../conversation/PreferenceModelPicker'

declare const __APP_VERSION__: string | undefined

const AppearancePanel = coreSettingsPanels.appearance
const PetPanel = coreSettingsPanels.pet
const VoicePanel = coreSettingsPanels.voice
const ComputerUsePanel = coreSettingsPanels.computerUse
const ConnectionsPanel = coreSettingsPanels.connections
const SourceControlPanel = coreSettingsPanels.sourceControl
const WorktreesPanel = coreSettingsPanels.worktrees
const HooksPanel = coreSettingsPanels.hooks
const ImportPanel = coreSettingsPanels.import
const ArchivedThreadsSettingsView = coreSettingsPanels.archivedThreads

interface SettingsViewProps {
  workspacePath?: string
  identityWorkspacePath?: string
  localImport?: boolean
  onThreadListRefreshRequested?: () => void
  workspaceConfigChange?: ConfigChangedPayload | null
  workspaceConfigChangeSeq?: number
  openChromeSettingsSeq?: number
}

interface McpTestResultWire {
  success: boolean
  errorCode?: string
  errorMessage?: string
  toolCount?: number
}

const DEFAULT_WS_HOST = '127.0.0.1'
const DEFAULT_WS_PORT = 9100

const REMOTE_URL_ERROR_KEYS: Record<RemoteConnectionValidationCode, MessageKey> = {
  'missing-url': 'settings.remoteUrlError.missing',
  'invalid-url': 'settings.remoteUrlError.invalid',
  'unsupported-protocol': 'settings.remoteUrlError.protocol'
}

function toContractMcpServer(server: McpServerConfigWire) {
  return {
    ...server,
    oauth: oauthPayload(server.oauth),
    origin: server.origin ? { ...server.origin } : server.origin
  }
}

function mcpWriteScope(server: McpServerConfigWire | undefined): 'user' | 'workspace' {
  return server?.origin?.kind === 'workspace' ? 'workspace' : 'user'
}

function cardStyle(): CSSProperties {
  return {
    border: '1px solid var(--border-default)',
    borderRadius: '10px',
    background: 'var(--bg-secondary)',
    padding: '14px 16px'
  }
}

function normalizeBrowserUseDomainInput(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed || /[\u0000-\u001f]/.test(trimmed)) return null
  const candidate = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`
  try {
    const domain = new URL(candidate).hostname.trim().toLowerCase().replace(/\.+$/, '')
    return domain || null
  } catch {
    return null
  }
}

function CoreSettingsSectionFrame({
  section,
  title,
  children
}: {
  section: DesktopPluginSettingsSection | null
  title: string
  children: ReactNode
}): JSX.Element {
  if (!section) return <>{children}</>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <DesktopPluginSurface
        key={section}
        name={`settings.${section}`}
        context={{ section, title }}
      >
        {children}
      </DesktopPluginSurface>
    </div>
  )
}

export function SettingsView({
  workspacePath,
  identityWorkspacePath,
  localImport = false,
  onThreadListRefreshRequested,
  workspaceConfigChange = null,
  workspaceConfigChangeSeq = 0,
  openChromeSettingsSeq = 0
}: SettingsViewProps): JSX.Element {
  usePrefetchSettingsWorktrees(workspacePath)
  const t = useT()
  const confirm = useConfirmDialog()
  const isMac = window.api.platform === 'darwin'
  const setUiLocale = useSetUiLocale()
  const setActiveMainView = useUIStore((s) => s.setActiveMainView)
  const browserDownloadHistoryOpen = useUIStore(state => state.browserDownloadHistoryOpen)
  const activeSettingsTab = useUIStore((s) => s.activeSettingsTab)
  const setActiveSettingsTab = useUIStore((s) => s.setActiveSettingsTab)
  const showThinkingContent = useUIStore((s) => s.showThinkingContent)
  const setShowThinkingContent = useUIStore((s) => s.setShowThinkingContent)
  const capabilities = useConnectionStore((s) => s.capabilities)
  const connectionKey = useConnectionStore((s) => s.connectionKey)
  const setExpectedRestart = useConnectionStore((s) => s.setExpectedRestart)
  const foregroundProjectId = useWorkspaceProjectsStore((s) => s.foregroundProjectId)
  const liveRemoteSession = isRemoteProjectKey(foregroundProjectId) || isRemoteProjectKey(connectionKey ?? '')
  const plugins = usePluginStore((s) => s.plugins)
  const activeDesktopPluginSettingsPage = useDesktopPluginRegistry((state) =>
    state.settingsPages.find((entry) => entry.settingsKey === activeSettingsTab) ?? null)
  const fetchPlugins = usePluginStore((s) => s.fetchPlugins)
  const installPlugin = usePluginStore((s) => s.installPlugin)
  const fetchSkills = useSkillsStore((s) => s.fetchSkills)
  const [binarySource, setBinarySource] = useState<BinarySource>('bundled')
  const [binaryPath, setBinaryPath] = useState('')
  const [resolvedBinaryPath, setResolvedBinaryPath] = useState<string | null>(null)
  const [resolvingBinary, setResolvingBinary] = useState(false)
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('local')
  const [wsHost, setWsHost] = useState(DEFAULT_WS_HOST)
  const [wsPort, setWsPort] = useState(String(DEFAULT_WS_PORT))
  const [remoteUrl, setRemoteUrl] = useState('')
  const [remoteToken, setRemoteToken] = useState('')
  const [sshManagedSession, setSshManagedSession] = useState(false)
  const [locale, setLocale] = useState<AppLocale>(normalizeLocale(undefined))
  const [showInMenuBar, setShowInMenuBar] = useState(isMac)
  const [version, setVersion] = useState('')
  const [saving, setSaving] = useState(false)
  const [restartingAppServer, setRestartingAppServer] = useState(false)
  const [browserUseApprovalMode, setBrowserUseApprovalMode] = useState<BrowserUseApprovalMode>('alwaysAsk')
  const [browserUseBlockedDomains, setBrowserUseBlockedDomains] = useState<string[]>([])
  const [browserUseAllowedDomains, setBrowserUseAllowedDomains] = useState<string[]>([])
  const [browserUseDomainDraft, setBrowserUseDomainDraft] = useState('')
  const [browserUseDomainTarget, setBrowserUseDomainTarget] = useState<'blocked' | 'allowed' | null>(null)
  const [browserUseDomainError, setBrowserUseDomainError] = useState('')
  const [clearingBrowserCookies, setClearingBrowserCookies] = useState(false)
  const [browserUseInstallOpen, setBrowserUseInstallOpen] = useState(false)
  const [browserUseInstalling, setBrowserUseInstalling] = useState(false)
  const [baselineConnection, setBaselineConnection] = useState<{
    binarySource: BinarySource
    binaryPath: string
    connectionMode: ConnectionMode
    wsHost: string
    wsPort: string
    remoteUrl: string
    remoteToken: string
  } | null>(null)
  const [providerDraft, setProviderDraft] = useState<ProviderDraft>(() => createProviderDraft())
  const [providerEditorId, setProviderEditorId] = useState<ProviderEditorId>(null)
  const [editedService, setEditedService] = useState<ModelServiceInfo | null>(null)
  const providerEditorIdRef = useRef(providerEditorId)
  providerEditorIdRef.current = providerEditorId
  const [selectedProviderId, setSelectedProviderId] = useState('')
  const [llmSegment, setLlmSegment] = useState<'models' | 'providers'>('models')
  const selectedProviderIdRef = useRef('')
  const [workspacePreference, setWorkspacePreference] = useState<ModelPreference>(
    () => createManualModelPreference('')
  )
  const [providerTestResult, setProviderTestResult] = useState<ProviderTestResultWire | null>(null)
  const [testingProvider, setTestingProvider] = useState(false)
  const [savingProvider, setSavingProvider] = useState(false)
  const [deletingProvider, setDeletingProvider] = useState(false)
  const [workspaceManualModelDraft, setWorkspaceManualModelDraft] = useState('')
  const [applyingWorkspaceProvider, setApplyingWorkspaceProvider] = useState(false)
  const [applyingWorkspaceModel, setApplyingWorkspaceModel] = useState(false)
  const [skillsRestartPending, setSkillsRestartPending] = useState(false)
  const [resettingMemory, setResettingMemory] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const workspaceConfig = useConfig()
  const configConfirmed = useConfigStore((state) => state.confirmed)
  const configProviderPreferences = useMemo(
    () => readProviderPreferences(readConfigValue(workspaceConfig, 'ProviderPreferences')),
    [workspaceConfig]
  )
  const configProviderId = resolveWorkspaceProviderFromConfig(workspaceConfig ?? {})
  const configLlmKey = workspaceConfig == null
    ? null
    : JSON.stringify([configProviderId, findProviderPreference(configProviderPreferences, configProviderId)])
  const configLlm = useMemo(
    () => configLlmKey == null ? null : JSON.parse(configLlmKey) as [string, ModelPreference | null],
    [configLlmKey]
  )
  const memory = useConfigSetting('Memory.Enabled', (error) =>
    t('settings.personalization.memory.saveFailed', { error }))
  const memoryPersonal = useConfigSetting('Memory.Personal', (error) =>
    t('settings.personalization.memory.saveFailed', { error }))
  const includeSharedSkills = readConfigValue(workspaceConfig, 'Skills.IncludeSharedSkills') === true
  const memoryEnabled = memory.value === true

  const mcpEditor = useMcpDraft()
  const { editingServerName, mcpDraft, buildDraftPayload } = mcpEditor
  const [testingMcp, setTestingMcp] = useState(false)
  const [savingMcp, setSavingMcp] = useState(false)
  const [deletingMcp, setDeletingMcp] = useState(false)
  const [togglingServerName, setTogglingServerName] = useState<string | null>(null)
  const [authenticatingMcpName, setAuthenticatingMcpName] = useState<string | null>(null)
  const [reloadingMcp, setReloadingMcp] = useState(false)
  const [mcpTestResult, setMcpTestResult] = useState<McpTestResultWire | null>(null)

  const mcpEnabled = capabilities?.mcpManagement === true
  const {
    mcpStatuses, mcpStartupStats, mcpServers, mcpLoading, mcpError, reloadMcpServers
  } = useMcpManagementData(mcpEnabled && activeSettingsTab === 'mcp')
  const mcpOriginsEnabled = capabilities?.mcpServerOrigins === true
  const hooksEnabled = capabilities?.hooksManagement === true
  const sourceControlEnabled = capabilities?.sourceControlManagement === true
  const pluginManagementEnabled = capabilities?.pluginManagement === true
  const providerManagementEnabled = capabilities?.providerManagement === true
  const modelCatalogManagementEnabled = capabilities?.modelCatalogManagement === true
  const memoryManagementEnabled = capabilities?.memoryManagement === true
  const dreamsCapabilityEnabled = capabilities?.dreams === true
  const sessionImportEnabled = localImport || isSessionImportAvailable(capabilities)
  const configManagementEnabled = capabilities?.workspaceConfigManagement === true
  const resourceScope = useSettingsResourceScope(configManagementEnabled)
  const { providers, modelService, providersLoading, providersReady, providerError, providerBackends, reloadProviders } =
    useSettingsProviderResources(providerManagementEnabled)
  const personalizationAvailable = configManagementEnabled || memoryManagementEnabled || dreamsCapabilityEnabled
  const dreams = useDreamsSettings()
  const browserUsePlugin = findPluginEntry(plugins, 'browser') ?? null
  const browserUsePluginReady = !pluginManagementEnabled || browserUsePlugin?.installed === true
  const selectedProvider = providers.find((provider) => provider.id === selectedProviderId) ?? null
  const serviceEditorOpen = providerEditorId === '__service__'
  const providerEditorProvider =
    providerEditorId != null && providerEditorId !== '__new__' && !serviceEditorOpen
      ? providers.find((provider) => provider.id === providerEditorId) ?? null
      : null
  const providerEditorIsNew = providerEditorId === '__new__'
  const providerEditingEnabled = providerManagementEnabled && configManagementEnabled
  const connectedService = modelService?.id ? modelService : null
  const localProviders = connectedService
    ? providers.filter((provider) => provider.managedBy !== 'modelService')
    : providers
  const serviceProviders = connectedService
    ? providers.filter((provider) => provider.managedBy === 'modelService')
    : []
  const selectedProviderMissing =
    selectedProviderId.trim() !== '' &&
    providerManagementEnabled && providersReady &&
    selectedProvider == null
  const { providerModelCatalog, providerModelLoading, providerModelError,
    fetchWorkspaceProviderModelOptions, reloadProviderPreferences } = useSettingsModelResources(
    selectedProviderId, modelCatalogManagementEnabled && workspaceConfig != null &&
      (!providerManagementEnabled || providersReady), selectedProviderMissing
  )
  const sshManagedConnection = connectionMode === 'remote' && sshManagedSession
  const manualRemoteConnection = connectionMode === 'remote' && !sshManagedConnection
  const localConnectionSettingsEnabled = connectionMode !== 'remote'
  const connectionDirty =
    baselineConnection != null &&
    (connectionMode !== baselineConnection.connectionMode ||
      (localConnectionSettingsEnabled &&
        (binarySource !== baselineConnection.binarySource ||
          binaryPath.trim() !== baselineConnection.binaryPath.trim() ||
          wsHost.trim() !== baselineConnection.wsHost.trim() ||
          wsPort.trim() !== baselineConnection.wsPort.trim())) ||
      (manualRemoteConnection &&
        (remoteUrl.trim() !== baselineConnection.remoteUrl.trim() ||
          remoteToken.trim() !== baselineConnection.remoteToken.trim())))
  const remoteConnectionValidation = useMemo(
    () => manualRemoteConnection
      ? resolveRemoteWebSocketConfig({ url: remoteUrl, token: remoteToken })
      : null,
    [manualRemoteConnection, remoteToken, remoteUrl]
  )
  useEffect(() => {
    if (!configLlm) return
    const [providerId, preference] = configLlm
    selectedProviderIdRef.current = providerId
    setSelectedProviderId(providerId)
    const resolvedPreference = preference ?? createManualModelPreference('')
    setWorkspacePreference(resolvedPreference)
    setWorkspaceManualModelDraft(resolvedPreference.model)
  }, [configLlm])

  useEffect(() => {
    if (
      !configConfirmed
      || resourceScope == null
      || providerModelLoading
      || applyingWorkspaceModel
      || !selectedProviderId.trim()
      || selectedProviderId !== configProviderId
      || findProviderPreference(configProviderPreferences, selectedProviderId)?.model.trim()
      || workspacePreference.model.trim()
      || providerModelCatalog.length === 0
    ) {
      return
    }

    const nextPreference = createCatalogDefaultPreference(
      providerModelCatalog[0],
      providerModelCatalog[0].id
    )
    const previousPreference = cloneModelPreference(workspacePreference)
    setWorkspacePreference(nextPreference)
    setWorkspaceManualModelDraft(nextPreference.model)
    void persistWorkspacePreference(nextPreference, previousPreference)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    configConfirmed,
    configProviderId,
    configProviderPreferences,
    resourceScope,
    applyingWorkspaceModel,
    providerModelCatalog,
    providerModelLoading,
    selectedProviderId,
    workspacePreference.model
  ])

  function startCreateProvider(): void {
    providerEditorIdRef.current = '__new__'
    setProviderEditorId('__new__')
    setProviderDraft(createProviderDraft(providers))
    setProviderTestResult(null)
  }

  function openServiceEditor(saved: ModelServiceInfo | null): void {
    setEditedService(saved)
    setProviderEditorId('__service__')
  }

  async function handleModelServiceSave(draft: ModelServiceDraft): Promise<ModelServiceState> {
    if (!resourceScope) throw new Error(t('settings.llm.unsupported'))
    try {
      const state = await saveModelService(resourceScope, editedService, draft)
      if (state === 'connected' && providerEditorIdRef.current === '__service__') {
        setLlmSegment('providers')
        closeProviderEditor()
      }
      return state
    } finally {
      await reloadProviders()
    }
  }

  async function handleModelServiceDisconnect(service: ModelServiceInfo): Promise<void> {
    if (!resourceScope) return
    if (suppliedByModelService(service.id, selectedProviderId) && !(await confirm({
      title: t('settings.llm.service.disconnectTitle', { name: service.name }),
      message: t('settings.llm.service.disconnectMessage'),
      confirmLabel: t('settings.llm.service.disconnect'),
      cancelLabel: t('common.cancel'),
      danger: true
    }))) return
    try {
      await removeModelService(resourceScope)
      await reloadProviders()
    } catch (error) {
      addToast(t('settings.llm.service.disconnectFailed', { error: describeAppServerError(locale, error) }), 'error')
    }
  }

  function startEditProvider(provider: ProviderInfoWire): void {
    providerEditorIdRef.current = provider.id
    setProviderEditorId(provider.id)
    setProviderDraft(providerDraftFromInfo(provider))
    setProviderTestResult(null)
  }

  function closeProviderEditor(): void {
    providerEditorIdRef.current = null
    setProviderEditorId(null)
    setProviderTestResult(null)
  }

  function resolveDefaultProviderNotice(): ComponentProps<typeof SettingsTroubleNotice> | null {
    const chooseAnother = llmSegment === 'models'
      ? undefined
      : { label: t('settings.llm.service.chooseAnother'), run: () => setLlmSegment('models') }
    if (connectedService && connectedService.state !== 'connected' &&
        suppliedByModelService(connectedService.id, selectedProviderId)) {
      return connectedService.state === 'unauthorized'
        ? {
            message: t('settings.llm.service.defaultRefused', { name: connectedService.name }),
            action: providerEditingEnabled
              ? { label: t('settings.llm.service.updateCredential'), run: () => openServiceEditor(connectedService) }
              : undefined
          }
        : { message: t('settings.llm.service.defaultUnavailable', { name: connectedService.name }), action: chooseAnother }
    }
    return selectedProviderMissing ? { message: t('settings.llm.service.defaultMissing'), action: chooseAnother } : null
  }

  async function handleWorkspaceProviderChange(providerId: string): Promise<void> {
    const normalized = providerId.trim()
    if (!resourceScope || !isSettingsResourceScopeCurrent(resourceScope) ||
        !normalized || normalized === selectedProviderId || applyingWorkspaceProvider) return

    const previousProviderId = selectedProviderId
    const previousPreference = cloneModelPreference(workspacePreference)
    setApplyingWorkspaceProvider(true)
    try {
      const listedModels = await fetchWorkspaceProviderModelOptions(normalized)
      if (!isSettingsResourceScopeCurrent(resourceScope)) return
      const rememberedPreference = findProviderPreference(configProviderPreferences, normalized)
      const listedRemembered = rememberedPreference == null
        ? undefined
        : listedModels?.find((model) => model.id === rememberedPreference.model)
      const nextPreference = rememberedPreference
        ? normalizePreferenceForModel(rememberedPreference, listedModels ?? [])
        : listedModels && listedModels.length > 0
          ? createCatalogDefaultPreference(listedModels[0], listedModels[0].id)
          : createManualModelPreference('')
      if (listedModels && listedModels.length > 0 && rememberedPreference && !listedRemembered) {
        Object.assign(nextPreference, createCatalogDefaultPreference(listedModels[0], listedModels[0].id))
      }

      await useConfigStore.getState().write([
        { keyPath: 'ProviderId', value: normalized },
        ...(nextPreference.model ? [providerPreferenceEdit(normalized, nextPreference)] : [])
      ])
      if (!isSettingsResourceScopeCurrent(resourceScope)) return
      selectedProviderIdRef.current = normalized
      setSelectedProviderId(normalized)
      setWorkspacePreference(nextPreference)
      setWorkspaceManualModelDraft(nextPreference.model)
    } catch (err) {
      if (!isSettingsResourceScopeCurrent(resourceScope)) return
      selectedProviderIdRef.current = previousProviderId
      setSelectedProviderId(previousProviderId)
      setWorkspacePreference(previousPreference)
      setWorkspaceManualModelDraft(previousPreference.model)
      addToast(t('settings.llm.toast.saveProviderSelectionFailed', {
        error: err instanceof Error ? err.message : String(err)
      }), 'error')
    } finally {
      if (isSettingsResourceScopeCurrent(resourceScope)) setApplyingWorkspaceProvider(false)
    }
  }

  async function persistWorkspacePreference(
    nextPreference: ModelPreference,
    previousPreference: ModelPreference
  ): Promise<void> {
    if (!resourceScope || !isSettingsResourceScopeCurrent(resourceScope)) return
    setApplyingWorkspaceModel(true)
    try {
      const activeProviderId = selectedProviderId.trim()
      if (!activeProviderId || !nextPreference.model.trim()) return
      const normalized = cloneModelPreference(nextPreference)
      normalized.model = normalized.model.trim()
      await useConfigStore.getState().write([providerPreferenceEdit(activeProviderId, normalized)])
      if (!isSettingsResourceScopeCurrent(resourceScope)) return
      setWorkspacePreference(normalized)
      setWorkspaceManualModelDraft(normalized.model)
    } catch (err) {
      if (!isSettingsResourceScopeCurrent(resourceScope)) return
      setWorkspacePreference(previousPreference)
      setWorkspaceManualModelDraft(previousPreference.model)
      addToast(t('settings.llm.toast.saveModelFailed', {
        error: err instanceof Error ? err.message : String(err)
      }), 'error')
    } finally {
      if (isSettingsResourceScopeCurrent(resourceScope)) setApplyingWorkspaceModel(false)
    }
  }

  async function handleWorkspacePreferenceChange(nextPreference: ModelPreference): Promise<void> {
    if (applyingWorkspaceModel) return
    const previousPreference = cloneModelPreference(workspacePreference)
    const normalized = normalizePreferenceForModel(nextPreference, providerModelCatalog)
    setWorkspacePreference(normalized)
    setWorkspaceManualModelDraft(normalized.model)
    await persistWorkspacePreference(normalized, previousPreference)
  }

  async function handleWorkspaceManualModelCommit(): Promise<void> {
    const normalized = workspaceManualModelDraft.trim()
    const persistedPreference = findProviderPreference(configProviderPreferences, selectedProviderId)
    if (normalized === (persistedPreference?.model ?? '') || applyingWorkspaceModel) {
      setWorkspaceManualModelDraft(persistedPreference?.model ?? '')
      return
    }

    if (!normalized) return
    const previousPreference = persistedPreference
      ? cloneModelPreference(persistedPreference)
      : createManualModelPreference('')
    const nextPreference = { ...cloneModelPreference(workspacePreference), model: normalized }
    setWorkspacePreference(nextPreference)
    await persistWorkspacePreference(nextPreference, previousPreference)
  }

  async function handleProviderTest(): Promise<void> {
    setTestingProvider(true)
    setProviderTestResult(null)
    try {
      const editing = providerEditorProvider
      const apiKeyUnchanged = editing?.hasApiKey === true && isStoredApiKey(providerDraft)
      let payload: Record<string, unknown>
      if (providerConnectionMode(providerDraft, providerBackends ?? []) !== 'apiKey') {
        payload = { providerId: editing?.id ?? providerDraft.id.trim() }
      } else if (editing && apiKeyUnchanged) {
        payload = { providerId: editing.id }
      } else {
        payload = {
          protocol: providerDraft.protocol,
          backendId: providerDraft.backendId,
          backendSettings: providerDraft.backendSettings,
          apiKey: isStoredApiKey(providerDraft) ? null : providerDraft.apiKey.trim(),
          endPoint: providerDraft.endPoint.trim() || null,
          networkTimeoutSeconds: providerDraft.networkTimeoutSeconds.trim()
            ? Number(providerDraft.networkTimeoutSeconds.trim())
            : null
        }
      }
      payload = { ...payload, protocol: providerDraft.protocol, backendId: providerDraft.backendId,
        backendSettings: providerDraft.backendSettings, endPoint: providerDraft.endPoint.trim() || null }
      const result = await window.api.appServer.sendRequest('provider/test', payload, 25_000) as ProviderTestResultWire
      setProviderTestResult(result)
    } catch (err) {
      setProviderTestResult({
        success: false,
        protocol: providerDraft.protocol,
        models: [],
        errorMessage: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setTestingProvider(false)
    }
  }

  async function persistProviderDraft(): Promise<{ id: string; created: boolean } | null> {
    const id = providerDraft.id.trim()
    if (!id) {
      addToast(t('settings.llm.toast.providerIdRequired'), 'warning')
      return null
    }
    const editing = providerEditorProvider
    if (editing == null && providerIdExists(providers, id)) {
      addToast(t('settings.llm.toast.providerIdExists', { providerId: id }), 'warning')
      return null
    }
    try {
      const fields = providerFieldsFromDraft(providerDraft, editing)
      if (editing != null) await updateProvider(editing, fields)
      else await createProvider(id, fields)
      return { id: editing?.id ?? id, created: editing == null }
    } catch (err) {
      if (err instanceof ProviderExistsError) {
        addToast(t('settings.llm.toast.providerIdExists', { providerId: err.providerId }), 'warning')
      } else {
        addToast(t('settings.llm.toast.saveProviderFailed', {
          error: err instanceof Error ? err.message : String(err)
        }), 'error')
      }
      return null
    }
  }

  async function handleProviderSave(): Promise<void> {
    setSavingProvider(true)
    try {
      const saved = await persistProviderDraft()
      if (!saved) return
      addToast(t(saved.created ? 'settings.llm.toast.providerCreated' : 'settings.llm.toast.providerUpdated'), 'success')
      if (saved.created && providerConnectionMode(providerDraft, providerBackends ?? []) !== 'signIn') {
        const previous = providers.find((p) => p.id === selectedProviderId)
        const shouldActivate = !selectedProviderId || !previous || !providerUsable(previous)
        if (shouldActivate && selectedProviderId !== saved.id) {
          await handleWorkspaceProviderChange(saved.id)
        }
      }
      await reloadProviders()
      closeProviderEditor()
    } finally {
      setSavingProvider(false)
    }
  }

  async function prepareProviderSignIn(): Promise<string | null> {
    const editor = providerEditorIdRef.current
    setSavingProvider(true)
    try {
      const saved = await persistProviderDraft()
      if (!saved || providerEditorIdRef.current !== editor) return null
      providerEditorIdRef.current = saved.id
      setProviderEditorId(saved.id)
      await reloadProviders()
      return saved.id
    } finally {
      setSavingProvider(false)
    }
  }

  async function refreshAfterProviderSignIn(providerId: string): Promise<void> {
    if (!resourceScope || !isSettingsResourceScopeCurrent(resourceScope)) return
    useProvidersStore.getState().invalidateUsage(providerId, { clear: true })
    const refreshed = await reloadProviders()
    if (!refreshed || !isSettingsResourceScopeCurrent(resourceScope)) return
    void useProvidersStore.getState().refreshUsage(providerId, { force: true })
    useModelCatalogStore.getState().handleConfigChanged(['providers'])
    if (selectedProviderIdRef.current === providerId) void reloadProviderPreferences(providerId)
  }

  async function handleProviderSignedIn(providerId: string): Promise<void> {
    const selected = selectedProviderIdRef.current
    const previous = providers.find((provider) => provider.id === selected)
    const shouldActivate = !selected || selected === providerId || !previous || !providerUsable(previous)
    if (shouldActivate && selected !== providerId) await handleWorkspaceProviderChange(providerId)
    const name = providers.find((provider) => provider.id === providerId)?.displayName ?? providerId
    if (selectedProviderIdRef.current === providerId) {
      addToast(t('settings.llm.toast.signInActivated', { name }), 'success')
    } else if (!shouldActivate) {
      addToast(t('settings.llm.toast.signInActivateSkipped'), 'info')
    }
    await refreshAfterProviderSignIn(providerId)
  }

  async function handleProviderSignedOut(providerId: string): Promise<void> {
    await refreshAfterProviderSignIn(providerId)
  }

  async function handleProviderDelete(provider: ProviderInfoWire): Promise<void> {
    if (provider.id.toLowerCase() === selectedProviderId.trim().toLowerCase()) {
      addToast(t('settings.llm.toast.providerInUse'), 'warning')
      return
    }
    setDeletingProvider(true)
    try {
      await deleteProvider(provider.id)
      addToast(t('settings.llm.toast.providerDeleted'), 'success')
      await reloadProviders()
      if (providerEditorId === provider.id) closeProviderEditor()
    } catch (err) {
      addToast(t('settings.llm.toast.deleteProviderFailed', {
        error: err instanceof Error ? err.message : String(err)
      }), 'error')
    } finally {
      setDeletingProvider(false)
    }
  }

  const handleResetMemory = useCallback(
    async (): Promise<void> => {
      if (resettingMemory) return

      const confirmed = await confirm({
        title: t('settings.personalization.memory.deleteConfirmTitle'),
        message: t('settings.personalization.memory.deleteConfirmMessage'),
        confirmLabel: t('settings.personalization.memory.deleteButton'),
        cancelLabel: t('common.cancel'),
        danger: true
      })
      if (!confirmed) return

      setResettingMemory(true)
      try {
          await window.api.appServer.sendRequest('memory/reset', {}, 20_000)
        addToast(t('settings.personalization.memory.deleteSuccess'), 'success')
      } catch {
        addToast(t('settings.personalization.memory.deleteFailed'), 'error')
      } finally {
        setResettingMemory(false)
      }
    },
    [confirm, resettingMemory, t]
  )

  const handleShowThinkingContentToggle = useCallback(
    async (checked: boolean): Promise<void> => {
      const previous = showThinkingContent
      setShowThinkingContent(checked)
      try {
        await window.api.settings.set({ showThinkingContent: checked })
      } catch (err) {
        setShowThinkingContent(previous)
        addToast(
          t('settings.saveFailed', {
            error: err instanceof Error ? err.message : String(err)
          }),
          'error'
        )
      }
    },
    [setShowThinkingContent, showThinkingContent, t]
  )

  const handleShowInMenuBarToggle = useCallback(
    async (checked: boolean): Promise<void> => {
      const previous = showInMenuBar
      setShowInMenuBar(checked)
      try {
        await window.api.settings.set({ showInMenuBar: checked })
      } catch (err) {
        setShowInMenuBar(previous)
        addToast(
          t('settings.saveFailed', {
            error: err instanceof Error ? err.message : String(err)
          }),
          'error'
        )
      }
    },
    [showInMenuBar, t]
  )

  useSettingsWorkspaceConfigChangeEffects({
    change: workspaceConfigChange,
    changeSeq: workspaceConfigChangeSeq
  })

  useEffect(() => {
    const unavailable = (activeSettingsTab === 'mcp' && !mcpEnabled)
      || (activeSettingsTab === 'sourceControl' && !sourceControlEnabled)
      || (activeSettingsTab === 'hooks' && !hooksEnabled)
      || (activeSettingsTab === 'import' && !sessionImportEnabled)
      || (activeSettingsTab === 'personalization' && !personalizationAvailable)
      || (isDesktopPluginSettingsTab(activeSettingsTab) && !activeDesktopPluginSettingsPage)
    if (!unavailable) return
    runWithoutAppNavigationRecording(() => setActiveSettingsTab('general'))
    replaceCurrentAppNavigationLocation()
  }, [activeDesktopPluginSettingsPage, activeSettingsTab, hooksEnabled, mcpEnabled, personalizationAvailable, sourceControlEnabled, sessionImportEnabled])

  useEffect(() => {
    if (activeSettingsTab === 'browserUse' && pluginManagementEnabled) {
      void fetchPlugins()
    }
  }, [activeSettingsTab, fetchPlugins, pluginManagementEnabled])

  useEffect(() => {
    if (openChromeSettingsSeq <= 0) return
    setActiveSettingsTab('computerControl')
  }, [openChromeSettingsSeq])

  useEffect(() => {
    inputRef.current?.focus()
    window.api.settings
      .get()
      .then(async (s) => {
        const loadedMode = s.connectionMode === 'remote' ? 'remote' : 'local'
        setBinarySource((s.binarySource ?? 'bundled') as BinarySource)
        setBinaryPath(s.appServerBinaryPath ?? '')
        setConnectionMode(loadedMode)
        setWsHost(s.webSocket?.host ?? DEFAULT_WS_HOST)
        setWsPort(String(s.webSocket?.port ?? DEFAULT_WS_PORT))
        setRemoteUrl(s.remote?.url ?? '')
        setRemoteToken(s.remote?.token ?? '')
        setSshManagedSession(
          Boolean(s.activeRemoteStack?.hostId && s.activeRemoteStack.stackId) ||
            Boolean(s.activeRemoteProject?.machineId && s.activeRemoteProject.projectId)
        )
        setLocale(normalizeLocale(s.locale))
        setShowInMenuBar(isMac ? s.showInMenuBar !== false : false)
        setShowThinkingContent(s.showThinkingContent === true)
        useComposerPreferencesStore.getState().hydrate(s)
        useLinkPreferencesStore.getState().hydrate(s)
        setBrowserUseApprovalMode((s.browserUse?.approvalMode ?? 'alwaysAsk') as BrowserUseApprovalMode)
        setBrowserUseBlockedDomains([...(s.browserUse?.blockedDomains ?? [])])
        setBrowserUseAllowedDomains([...(s.browserUse?.allowedDomains ?? [])])
        setBaselineConnection({
          binarySource: (s.binarySource ?? 'bundled') as BinarySource,
          binaryPath: s.appServerBinaryPath ?? '',
          connectionMode: loadedMode,
          wsHost: s.webSocket?.host ?? DEFAULT_WS_HOST,
          wsPort: String(s.webSocket?.port ?? DEFAULT_WS_PORT),
          remoteUrl: s.remote?.url ?? '',
          remoteToken: s.remote?.token ?? ''
        })
      })
      .catch(() => {})
    setVersion(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.1.0')
  }, [isMac])


  useEffect(() => {
    let cancelled = false
    setResolvingBinary(true)
    window.api.appServer
      .getResolvedBinary({
        binarySource,
        binaryPath
      })
      .then((result) => {
        if (!cancelled) {
          setResolvedBinaryPath(result.path)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedBinaryPath(null)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setResolvingBinary(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [binaryPath, binarySource])

  const mergedMcpServers = useMemo(() => {
    return [...mcpServers].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  }, [mcpServers])

  function restoreConnectionBaseline(): void {
    if (!baselineConnection) return
    setBinarySource(baselineConnection.binarySource)
    setBinaryPath(baselineConnection.binaryPath)
    setConnectionMode(baselineConnection.connectionMode)
    setWsHost(baselineConnection.wsHost)
    setWsPort(baselineConnection.wsPort)
    setRemoteUrl(baselineConnection.remoteUrl)
    setRemoteToken(baselineConnection.remoteToken)
  }

  function allowCloseSettings(): boolean {
    if (!connectionDirty) return true
    if (!window.confirm(t('settings.pendingChanges.leaveConfirm'))) return false
    restoreConnectionBaseline()
    return true
  }
  const allowCloseSettingsRef = useRef(allowCloseSettings)
  allowCloseSettingsRef.current = allowCloseSettings

  useEffect(() => setSettingsCloseGuard(() => allowCloseSettingsRef.current()), [])

  function startMcpDraft(server?: McpServerConfigWire): void {
    if (server && isPluginManagedMcpServer(server, mcpOriginsEnabled)) return
    mcpEditor.startMcpDraft(server)
    setMcpTestResult(null)
  }

  function cancelMcpEdit(): void {
    mcpEditor.cancelMcpEdit()
    setMcpTestResult(null)
  }

  async function handleMcpTest(): Promise<void> {
    const payload = buildDraftPayload()
    setTestingMcp(true)
    setMcpTestResult(null)
    try {
      const result = (await window.api.appServer.sendRequest('mcp/test', {
        scope: mcpWriteScope(mcpServers.find(server => server.name === editingServerName)),
        server: toContractMcpServer(payload)
      })) as McpTestResultWire
      setMcpTestResult(result)
      addToast(
        result.success
          ? `MCP connection test succeeded${typeof result.toolCount === 'number' ? ` (${result.toolCount} tools)` : ''}`
          : `MCP connection test failed${result.errorMessage ? `: ${result.errorMessage}` : ''}`,
        result.success ? 'success' : 'error'
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setMcpTestResult({ success: false, errorMessage: message })
      addToast(`MCP connection test failed: ${message}`, 'error')
    } finally {
      setTestingMcp(false)
    }
  }

  async function handleMcpSave(): Promise<void> {
    const payload = buildDraftPayload()
    setSavingMcp(true)
    try {
      await window.api.appServer.sendRequest('mcp/upsert', {
        scope: mcpWriteScope(mcpServers.find(server => server.name === editingServerName)),
        server: toContractMcpServer(payload)
      })
      addToast(t('settings.savedToast'), 'success')
      cancelMcpEdit()
    } catch (err) {
      addToast(`Failed to save MCP server: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setSavingMcp(false)
    }
  }

  async function handleMcpQuickToggle(server: McpServerConfigWire, nextEnabled: boolean): Promise<void> {
    if (isPluginManagedMcpServer(server, mcpOriginsEnabled)) return
    setTogglingServerName(server.name)
    try {
      await window.api.appServer.sendRequest('mcp/upsert', {
        scope: mcpWriteScope(server),
        server: { ...toContractMcpServer(server), enabled: nextEnabled }
      })
    } catch (err) {
      addToast(
        `Failed to ${nextEnabled ? 'enable' : 'disable'} MCP server: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      )
    } finally {
      setTogglingServerName((current) => (current === server.name ? null : current))
    }
  }

  async function handleMcpDelete(): Promise<void> {
    const name = (editingServerName !== '__new__' ? editingServerName?.trim() : mcpDraft.name.trim()) ?? ''
    if (!name) return
    setDeletingMcp(true)
    try {
      await window.api.appServer.sendRequest('mcp/remove', { name, scope: mcpWriteScope(mcpServers.find(server => server.name === name)) })
      addToast(t('settings.savedToast'), 'success')
      cancelMcpEdit()
    } catch (err) {
      addToast(`Failed to remove MCP server: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setDeletingMcp(false)
    }
  }

  async function handleViewPluginMcp(server: McpServerConfigWire): Promise<void> {
    const pluginId = server.origin?.pluginId?.trim()
    if (!pluginId) return

    try {
      await usePluginStore.getState().selectPlugin(pluginId)
      setActiveMainView('skills')
    } catch (err) {
      addToast(`Failed to open plugin: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  async function handleMcpReload(): Promise<void> {
    if (reloadingMcp) return
    setReloadingMcp(true)
    try {
      await reloadMcpServers()
      addToast(t('settings.mcp.reloaded'), 'success')
    } catch (err) {
      addToast(
        t('settings.mcp.reloadFailed', { error: err instanceof Error ? err.message : String(err) }),
        'error'
      )
    } finally {
      setReloadingMcp(false)
    }
  }

  async function handleMcpOAuthLogin(server: McpServerConfigWire): Promise<void> {
    setAuthenticatingMcpName(server.name)
    try {
      const result = (await window.api.appServer.sendRequest('mcpServer/oauth/login', {
        name: server.name
      })) as { authorizationUrl?: string }
      if (!result.authorizationUrl) throw new Error('The MCP server did not return an authorization URL.')
      await window.api.shell.openExternal(result.authorizationUrl)
      addToast(t('settings.mcp.oauthOpened'), 'info')
    } catch (err) {
      addToast(
        t('settings.mcp.oauthFailed', { error: err instanceof Error ? err.message : String(err) }),
        'error'
      )
    } finally {
      setAuthenticatingMcpName((current) => current === server.name ? null : current)
    }
  }

  async function handleLocaleChange(next: AppLocale): Promise<void> {
    const normalized = normalizeLocale(next)
    const prev = locale
    setLocale(normalized)
    try {
      await window.api.settings.set({ locale: normalized })
      setUiLocale(normalized)
    } catch (err) {
      setLocale(prev)
      addToast(
        t('settings.saveFailed', {
          error: err instanceof Error ? err.message : String(err)
        }),
        'error'
      )
    }
  }

  async function persistBrowserUseSettings(next: {
    approvalMode?: BrowserUseApprovalMode
    blockedDomains?: string[]
    allowedDomains?: string[]
  }): Promise<void> {
    const browserUse = {
      approvalMode: next.approvalMode ?? browserUseApprovalMode,
      blockedDomains: next.blockedDomains ?? browserUseBlockedDomains,
      allowedDomains: next.allowedDomains ?? browserUseAllowedDomains
    }
    await window.api.settings.set({ browserUse })
  }

  async function handleBrowserUseApprovalModeChange(next: BrowserUseApprovalMode): Promise<void> {
    const previous = browserUseApprovalMode
    setBrowserUseApprovalMode(next)
    try {
      await persistBrowserUseSettings({ approvalMode: next })
    } catch (err) {
      setBrowserUseApprovalMode(previous)
      addToast(t('settings.saveFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }

  function openBrowserUseDomainDialog(target: 'blocked' | 'allowed'): void {
    setBrowserUseDomainTarget(target)
    setBrowserUseDomainDraft('')
    setBrowserUseDomainError('')
  }

  async function handleAddBrowserUseDomain(): Promise<void> {
    if (!browserUseDomainTarget) return
    const domain = normalizeBrowserUseDomainInput(browserUseDomainDraft)
    if (!domain) {
      setBrowserUseDomainError(t('settings.browserUse.domainInvalid'))
      return
    }
    const blocked = browserUseDomainTarget === 'blocked'
      ? Array.from(new Set([...browserUseBlockedDomains, domain]))
      : browserUseBlockedDomains.filter((item) => item !== domain)
    const allowed = browserUseDomainTarget === 'allowed'
      ? Array.from(new Set([...browserUseAllowedDomains, domain]))
      : browserUseAllowedDomains.filter((item) => item !== domain)
    setBrowserUseBlockedDomains(blocked)
    setBrowserUseAllowedDomains(allowed)
    setBrowserUseDomainTarget(null)
    setBrowserUseDomainDraft('')
    setBrowserUseDomainError('')
    try {
      await persistBrowserUseSettings({ blockedDomains: blocked, allowedDomains: allowed })
    } catch (err) {
      addToast(t('settings.saveFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }

  async function handleRemoveBrowserUseDomain(target: 'blocked' | 'allowed', domain: string): Promise<void> {
    const blocked = target === 'blocked'
      ? browserUseBlockedDomains.filter((item) => item !== domain)
      : browserUseBlockedDomains
    const allowed = target === 'allowed'
      ? browserUseAllowedDomains.filter((item) => item !== domain)
      : browserUseAllowedDomains
    setBrowserUseBlockedDomains(blocked)
    setBrowserUseAllowedDomains(allowed)
    try {
      await persistBrowserUseSettings({ blockedDomains: blocked, allowedDomains: allowed })
    } catch (err) {
      addToast(t('settings.saveFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }

  async function handleClearBrowserUseCookies(): Promise<void> {
    setClearingBrowserCookies(true)
    try {
      await window.api.workspace.viewer.browserUse.clearCookies()
      addToast(t('settings.browserUse.cookiesCleared'), 'success')
    } catch (err) {
      addToast(t('settings.browserUse.cookiesClearFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    } finally {
      setClearingBrowserCookies(false)
    }
  }

  async function handleInstallBrowserUsePlugin(): Promise<void> {
    if (!browserUsePlugin) return
    setBrowserUseInstalling(true)
    try {
      await installPlugin(browserUsePlugin.id)
      await fetchPlugins()
      await fetchSkills()
      setBrowserUseInstallOpen(false)
      showPluginInstalledToast(browserUsePlugin, {
        message: t('plugins.installSuccess', { name: pluginTitle(browserUsePlugin) })
      })
    } catch {
      addToast(t('plugins.installFailed'), 'error')
    } finally {
      setBrowserUseInstalling(false)
    }
  }

  function handleOpenBrowserUsePlugin(): void {
    if (!browserUsePlugin) return
    void usePluginStore.getState().selectPlugin(browserUsePlugin.id)
    const ui = useUIStore.getState()
    ui.setPluginCatalogSurface('plugins')
    ui.setActiveMainView('skills')
  }

  function handleTryBrowserUseInChat(): void {
    const prompt = browserUsePlugin?.interface?.defaultPrompt || ''
    // The segments are the content, so the default prompt needs one of its own —
    // see the note on RichInputArea's setContent.
    const segments: ComposerDraftSegment[] = [{ type: 'skill', skillName: 'browser' }]
    if (prompt) segments.push({ type: 'text', value: ` ${prompt}` })
    const text = stringifyComposerDraftSegments(segments)
    useUIStore.getState().stageWelcomeDraft({
      text,
      segments,
      selectionStart: text.length,
      selectionEnd: text.length,
      images: [],
      files: []
    })
  }

  function normalizePortOrDefault(raw: string, defaultPort: number): number {
    const parsed = Number.parseInt(raw.trim(), 10)
    return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : defaultPort
  }

  function buildConnectionSettingsDraft(): ConnectionSettingsDraft {
    const normalizedPort = normalizePortOrDefault(wsPort, DEFAULT_WS_PORT)
    return {
      binarySource,
      appServerBinaryPath: binaryPath.trim() || undefined,
      connectionMode,
      webSocket: {
        host: wsHost.trim() || DEFAULT_WS_HOST,
        port: normalizedPort
      },
      remote: {
        url: remoteUrl.trim() || undefined,
        token: remoteToken.trim() || undefined
      }
    }
  }

  async function applyConnectionSettings(): Promise<void> {
    const normalizedPort = normalizePortOrDefault(wsPort, DEFAULT_WS_PORT)
    await window.api.appServer.applyConnectionSettings(buildConnectionSettingsDraft())
    setBaselineConnection({
      binarySource,
      binaryPath,
      connectionMode,
      wsHost,
      wsPort: String(normalizedPort),
      remoteUrl,
      remoteToken
    })
    if (connectionMode !== 'remote') {
      setSshManagedSession(false)
    }
  }

  async function handlePickBinary(): Promise<void> {
    try {
      const picked = await window.api.appServer.pickBinary()
      if (picked) {
        setBinaryPath(picked)
      }
    } catch (err) {
      addToast(
        t('settings.pickBinaryFailed', {
          error: err instanceof Error ? err.message : String(err)
        }),
        'error'
      )
    }
  }

  async function handleApplyAndRestartAll(): Promise<void> {
    const targetIsRemote = connectionDirty
      ? connectionMode === 'remote'
      : connectionMode === 'remote' || liveRemoteSession
    let needsAppServerRestart = skillsRestartPending && !targetIsRemote
    let appServerRestartAttempted = false
    let connectionApplied = false
    setSaving(true)
    setRestartingAppServer(connectionDirty || needsAppServerRestart)
    try {
      if (connectionDirty) {
        connectionApplied = true
        appServerRestartAttempted = !targetIsRemote
        if (!targetIsRemote) {
          setExpectedRestart(true)
        }
        await applyConnectionSettings()
        needsAppServerRestart = false
      }

      if (needsAppServerRestart) {
        appServerRestartAttempted = true
        setExpectedRestart(true)
        await window.api.appServer.restartManaged()
        setSkillsRestartPending(false)
        addToast(t('settings.restartAppServerSuccess'), 'success')
      } else if (connectionApplied) {
        if (targetIsRemote && skillsRestartPending) {
          setSkillsRestartPending(false)
          addToast(t('settings.personalization.skillsRestartBannerRemote'), 'warning')
        } else {
          setSkillsRestartPending(false)
        }
        addToast(
          t(targetIsRemote ? 'settings.connection.applyConnectSuccess' : 'settings.restartAppServerSuccess'),
          'success'
        )
      } else if (targetIsRemote && skillsRestartPending) {
        setSkillsRestartPending(false)
        addToast(t('settings.personalization.skillsRestartBannerRemote'), 'warning')
      }
      usePendingRestartStore.getState().clear()
    } catch (err) {
      if (appServerRestartAttempted) {
        setExpectedRestart(false)
      }
      addToast(
        t(appServerRestartAttempted ? 'settings.restartAppServerFailed' : 'settings.saveFailed', {
          error: err instanceof Error ? err.message : String(err)
        }),
        'error'
      )
    } finally {
      setRestartingAppServer(false)
      setSaving(false)
    }
  }

  const pendingRestartSignature = useMemo(() => {
    const parts: string[] = []
    if (connectionDirty) {
      parts.push([
        'connection',
        binarySource,
        binaryPath.trim(),
        connectionMode,
        wsHost.trim(),
        wsPort.trim(),
        remoteUrl.trim(),
        remoteToken.trim()
      ].join(':'))
    }
    if (skillsRestartPending) {
      parts.push(`sharedSkills:${includeSharedSkills}`)
    }
    return parts.join('|')
  }, [
    binaryPath,
    binarySource,
    connectionDirty,
    connectionMode,
    includeSharedSkills,
    remoteToken,
    remoteUrl,
    skillsRestartPending,
    wsHost,
    wsPort
  ])

  const pendingRestartLabels = useMemo(() => {
    if (connectionDirty && connectionMode === 'remote') {
      return {
        messageKey: 'settings.pendingReconnect.message',
        applyKey: 'settings.pendingReconnect.apply',
        applyingKey: 'settings.action.connecting'
      }
    }
    return undefined
  }, [connectionDirty, connectionMode])

  useEffect(() => {
    if (pendingRestartSignature) {
      usePendingRestartStore.getState().setPending(
        pendingRestartSignature,
        handleApplyAndRestartAll,
        pendingRestartLabels
      )
    } else {
      usePendingRestartStore.getState().clear()
    }
  })

  useEffect(() => {
    return () => {
      usePendingRestartStore.getState().clear()
    }
  }, [])

  const defaultModelProps = {
    mainProviderId: selectedProviderId,
    mainPreference: workspacePreference,
    providers,
    disabled: applyingWorkspaceProvider || providerModelLoading,
    onEditProvider: providerEditingEnabled ? startEditProvider : undefined
  }
  const defaultProviderNotice = resolveDefaultProviderNotice()
  const providerRowsProps = {
    providerBackends,
    selectedProviderId,
    workspacePreference,
    providerPreferences: configProviderPreferences,
    applying: applyingWorkspaceProvider,
    onUse: (providerId: string) => void handleWorkspaceProviderChange(providerId)
  }
  const activeCoreSection = coreSettingsSectionForTab(activeSettingsTab)
  const activeCoreSectionTitle = activeCoreSection ? coreSettingsSectionTitle(activeCoreSection, t) : ''
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null)

  return (
    <div
      aria-label={t('settings.title')}
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0
      }}
    >
      <div className="dotcraft-settings-page__header dc-scrollbar-stable">
        <div
          ref={setHeaderSlot}
          className={`${SETTINGS_SURFACE_CLASS} dotcraft-settings-page__header-slot`}
          style={settingsContentContainerStyle()}
        />
      </div>
      <main className="dc-scrollbar-stable" style={settingsMainStyle()}>
        <div className={SETTINGS_SURFACE_CLASS} style={settingsContentContainerStyle()}>
          <WorkspaceResourceNotice providerError={providerError} onRetryProviders={() => { void reloadProviders() }} />
          {headerSlot && (
          <SettingsHeaderSlotContext.Provider value={headerSlot}>
          <CoreSettingsSectionFrame section={activeCoreSection} title={activeCoreSectionTitle}>
          <Suspense fallback={<SettingsPanelSkeleton />}>
            {activeSettingsTab === 'profile' && (
              <ProfilePanel>
                <ProfileView />
              </ProfilePanel>
            )}

            {activeSettingsTab === 'appearance' && <AppearancePanel />}

            {activeSettingsTab === 'pet' && <PetPanel />}

            {activeSettingsTab === 'voice' && <VoicePanel />}

            {activeSettingsTab === 'general' && (
              <GeneralPanel>
              <SettingsPanelShell
                title={t('settings.tab.general')}
                description={t('settings.general.description')}
              >
                <SettingsGroup
                  title={t('settings.group.application')}
                  headerAction={
                    <span style={settingsMetaTextStyle()}>
                      {t('settings.version')} {version}
                    </span>
                  }
                >
                  <SettingsRow
                    label={t('settings.language')}
                    control={
                      <SettingsSelect
                        id="settings-language"
                        ariaLabel={t('settings.language')}
                        value={locale}
                        onValueChange={(nextLocale) => {
                          void handleLocaleChange(nextLocale as AppLocale)
                        }}
                        options={SUPPORTED_LOCALES.map((item) => ({
                          value: item.value,
                          label: item.nativeName
                        }))}
                      />
                    }
                  />

                  <StartScreenRow />

                  <DefaultOpenTargetRow />

                  <ChatsFolderRow />

                  <SettingsRow
                    label={t('settings.personalization.showThinkingContent')}
                    description={t('settings.personalization.showThinkingContentHint')}
                    control={
                      <PillSwitch
                        checked={showThinkingContent}
                        aria-label={t('settings.personalization.showThinkingContent')}
                        onChange={(checked) => {
                          void handleShowThinkingContentToggle(checked)
                        }}
                      />
                    }
                  />

                  <FeatureTipsRow />

                  <AutoInstallUpdatesRow />

                  {isMac && (
                    <SettingsRow
                      label={t('settings.general.showInMenuBar')}
                      description={t('settings.general.showInMenuBarHint')}
                      control={
                        <PillSwitch
                          checked={showInMenuBar}
                          aria-label={t('settings.general.showInMenuBar')}
                          onChange={(checked) => {
                            void handleShowInMenuBarToggle(checked)
                          }}
                        />
                      }
                    />
                  )}
                </SettingsGroup>

                <NotificationsSettingsGroup />

                <SettingsGroup title={t('settings.group.composer')}>
                  <FollowUpBehaviorRow />
                  <NewTaskBehaviorRow />
                  <InstantInterruptRow />
                  <ReasoningLevelsRows />
                  {configManagementEnabled && <PromptSuggestionsRow />}
                </SettingsGroup>

                <AgentSettingsGroup
                  configManagementEnabled={configManagementEnabled}
                  onSharedSkillsChanged={() => setSkillsRestartPending(true)}
                />

                <AutoFixSettingsGroup />

                <SettingsGroup title={t('settings.group.developer')}>
                  <CdpDebuggingRow />
                </SettingsGroup>
              </SettingsPanelShell>
              </GeneralPanel>
            )}

            {activeSettingsTab === 'llmService' && (
              <GeneralPanel>
              <SettingsPanelShell
                  title={t('settings.llm.title')}
                  description={
                    providerEditorId === null ? (
                      <SettingsDescriptionWithLearnMore topic="modelProviders" aboutKey="settings.llm.title">
                        {t(modelService && !connectedService ? 'settings.llm.managedByService' : 'settings.llm.description')}
                      </SettingsDescriptionWithLearnMore>
                    ) : undefined
                  }
                  breadcrumb={
                    providerEditorId === null ? undefined : (
                      <SettingsBreadcrumb
                        parentLabel={t('settings.llm.title')}
                        currentLabel={t(serviceEditorOpen && editedService
                          ? 'settings.llm.service.editTitle'
                          : providerEditorIsNew || serviceEditorOpen ? 'settings.llm.newTitle' : 'settings.llm.editTitle')}
                        onBack={closeProviderEditor}
                      />
                    )
                  }
                >

                {!providerManagementEnabled && (
                  <SettingsGroup>
                    <SettingsEmptyRow>{t('settings.llm.unsupported')}</SettingsEmptyRow>
                  </SettingsGroup>
                )}

                {providerManagementEnabled && providerEditorId === null && (
                  <div>
                    <SegmentedControl
                      ariaLabel={t('settings.llm.title')}
                      value={llmSegment}
                      options={[
                        { value: 'models', label: t('settings.llm.segments.models') },
                        { value: 'providers', label: t('settings.llm.segments.providers') }
                      ]}
                      onChange={setLlmSegment}
                    />
                  </div>
                )}

                {providerManagementEnabled && providerEditorId === null && defaultProviderNotice && (
                  <SettingsTroubleNotice {...defaultProviderNotice} />
                )}

                {providerManagementEnabled && providerEditorId === null && llmSegment === 'models' && (
                  <>
                    <SettingsGroup
                      title={t('settings.llm.workspaceTitle')}
                      flush
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                        <div style={{ minWidth: 0 }}>
                          <label htmlFor="settings-provider-model" style={sectionLabelStyle()}>
                            {t('settings.llm.workspaceModel')}
                          </label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                            <ProviderSelect
                              id="settings-workspace-provider"
                              value={selectedProviderId}
                              providers={providers}
                              disabled={!resourceScope || workspaceConfig == null || applyingWorkspaceProvider || providersLoading}
                              ariaLabel={t('settings.llm.workspaceProvider')}
                              style={{ width: 200, flexShrink: 0 }}
                              onValueChange={(providerId) => {
                                if (providerId !== selectedProviderId) void handleWorkspaceProviderChange(providerId)
                              }}
                            />
                            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                              <PreferenceModelPicker
                                preference={workspacePreference}
                                models={providerModelCatalog}
                                loading={providerModelLoading}
                                disabled={!resourceScope || workspaceConfig == null || applyingWorkspaceModel || applyingWorkspaceProvider}
                                errorMessage={providerModelError || null}
                                manualFallback={!providerModelLoading && providerModelCatalog.length === 0}
                                onRetry={() => void reloadProviderPreferences(selectedProviderId)}
                                onChange={(next) => {
                                  if (providerModelCatalog.length === 0) {
                                    setWorkspacePreference(next)
                                    setWorkspaceManualModelDraft(next.model)
                                  } else {
                                    void handleWorkspacePreferenceChange(next)
                                  }
                                }}
                                onManualCommit={() => void handleWorkspaceManualModelCommit()}
                                inputId="settings-provider-model"
                                inputAriaLabel={t('settings.llm.workspaceModel')}
                                placeholder={t('settings.llm.workspaceModelPlaceholder')}
                              />
                            </div>
                          </div>
                        </div>
                        {providerModelError && !defaultProviderNotice && (
                          <div style={{ ...settingsHintStyle(false), color: 'var(--warning)' }}>
                            {providerModelError}
                          </div>
                        )}
                        {configManagementEnabled && selectedProviderId && (
                          <SubAgentDefaultModelField {...defaultModelProps} />
                        )}
                      </div>
                    </SettingsGroup>

                    {configManagementEnabled && (
                      <SubAgentModelChoicesGroup providers={providers} mainProviderId={selectedProviderId} />
                    )}

                    <ImageGenerationSettingsGroup
                      providers={providers}
                      providersLoading={providersLoading}
                      workspaceProviderId={selectedProviderId}
                      onEditProvider={providerEditingEnabled ? startEditProvider : undefined}
                      onAddProvider={providerEditingEnabled ? startCreateProvider : undefined}
                    />

                    <WebSearchSettingsGroup providers={providers} providersLoading={providersLoading} />

                  </>
                )}

                {providerManagementEnabled && providerEditorId === null && llmSegment === 'providers' && (
                  <>
                    <ProviderListGroup
                      {...providerRowsProps}
                      providers={localProviders}
                      providersLoading={providersLoading}
                      editingEnabled={providerEditingEnabled}
                      onEdit={startEditProvider}
                      onAdd={startCreateProvider}
                    />
                    {connectedService && (
                      <ServiceProviderGroup
                        {...providerRowsProps}
                        service={connectedService}
                        providers={serviceProviders}
                        editingEnabled={providerEditingEnabled}
                        onEditConnection={() => openServiceEditor(connectedService)}
                        onDisconnect={() => void handleModelServiceDisconnect(connectedService)}
                      />
                    )}
                  </>
                )}

                {serviceEditorOpen && (
                  <ModelServiceEditor
                    saved={editedService}
                    backends={providerBackends}
                    onSelectPreset={(preset, presets) => {
                      setProviderEditorId('__new__')
                      setProviderDraft((draft) => applyProviderPreset(draft, preset, {
                        previous: findProviderPreset(presets, draft.preset),
                        providers
                      }))
                    }}
                    onSave={handleModelServiceSave}
                  />
                )}

                {providerManagementEnabled && providerEditorId !== null && !serviceEditorOpen && (
                  <ProviderEditor
                    draft={providerDraft}
                    setDraft={setProviderDraft}
                    isNew={providerEditorIsNew}
                    savedProvider={providerEditorProvider}
                    providers={providers}
                    backends={providerBackends}
                    managementEnabled={providerManagementEnabled}
                    testing={testingProvider}
                    testResult={providerTestResult}
                    saving={savingProvider}
                    deleting={deletingProvider}
                    onSelectModelService={modelService ? undefined : () => openServiceEditor(null)}
                    onTest={() => void handleProviderTest()}
                    onSave={() => void handleProviderSave()}
                    onDelete={(provider) => void handleProviderDelete(provider)}
                    prepareSignIn={prepareProviderSignIn}
                    onSignedIn={handleProviderSignedIn}
                    onSignedOut={handleProviderSignedOut}
                  />
                )}
              </SettingsPanelShell>
              </GeneralPanel>
            )}

            {activeSettingsTab === 'personalization' && (
              <GeneralPanel>
              <MemorySettings
                memoryAvailable={memoryManagementEnabled}
                dreamsAvailable={dreamsCapabilityEnabled}
                configAvailable={configManagementEnabled}
                memoryEnabled={memoryEnabled}
                dreams={dreams}
                workspacePath={identityWorkspacePath || workspacePath || ''}
              >
              <PersonalizationPanelShell>
                {personalizationAvailable && (
                  <MemorySettingsGroup
                    memoryToggle={configManagementEnabled
                      ? {
                          enabled: memoryEnabled,
                          applying: memory.pending,
                          onToggle: (checked) => {
                            void memory.set(checked)
                          }
                        }
                      : null}
                    personalToggle={configManagementEnabled
                      ? {
                          enabled: memoryPersonal.value === true,
                          applying: memoryPersonal.pending,
                          onToggle: (checked) => {
                            void memoryPersonal.set(checked)
                          }
                        }
                      : null}
                    dreams={dreamsCapabilityEnabled ? dreams : null}
                    deleteMemories={memoryManagementEnabled
                      ? {
                          deleting: resettingMemory,
                          onDelete: () => {
                            void handleResetMemory()
                          }
                        }
                      : null}
                  />
                )}
              </PersonalizationPanelShell>
              </MemorySettings>
              </GeneralPanel>
            )}


            {activeSettingsTab === 'connections' && (
              <ConnectionsPanel
                workspace={{
                  connectionMode,
                  onConnectionModeChange: setConnectionMode,
                  sshManagedConnection,
                  manualRemoteConnection,
                  remoteUrl,
                  onRemoteUrlChange: setRemoteUrl,
                  remoteUrlErrorKey:
                    remoteConnectionValidation && !remoteConnectionValidation.ok
                      ? REMOTE_URL_ERROR_KEYS[remoteConnectionValidation.code]
                      : null,
                  remoteToken,
                  onRemoteTokenChange: setRemoteToken,
                  binarySource,
                  onBinarySourceChange: setBinarySource,
                  binaryPath,
                  onBinaryPathChange: setBinaryPath,
                  binaryPathInputRef: inputRef,
                  onPickBinary: () => void handlePickBinary(),
                  resolvingBinary,
                  resolvedBinaryPath,
                  connectionDirty,
                  onRevert: restoreConnectionBaseline,
                  revertDisabled: restartingAppServer || saving
                }}
              />
            )}

            {activeSettingsTab === 'browserUse' && browserDownloadHistoryOpen && <GeneralPanel><BrowserDownloadHistory /></GeneralPanel>}
            {activeSettingsTab === 'browserUse' && !browserDownloadHistoryOpen && (
              <GeneralPanel>
              <SettingsPanelShell
                  title={t('settings.browserUse.pageTitle')}
                  description={t('settings.browserUse.pageDescription')}
                >
                {pluginManagementEnabled && browserUsePlugin && (
                  <SettingsGroup title={t('settings.browserUse.plugin')}>
                    <SettingsRow>
                      <div className={controlRowStyles.controlRow}>
                        <button type="button" className={controlRowStyles.controlOpen} onClick={handleOpenBrowserUsePlugin}>
                          <PluginIcon plugin={browserUsePlugin} role="list" size={38} />
                          <div className={controlRowStyles.controlText}>
                            <strong style={settingsLabelStyle()}>{pluginTitle(browserUsePlugin)}</strong>
                            <span className={controlRowStyles.controlDetail} style={settingsHintStyle()}>
                              {pluginSubtitle(browserUsePlugin)}
                            </span>
                          </div>
                        </button>
                        <div className={controlRowStyles.controlActions}>
                          {!browserUsePlugin.installed ? (
                            <Button onClick={() => setBrowserUseInstallOpen(true)}>{t('plugins.install')}</Button>
                          ) : browserUsePlugin.enabled ? (
                            <Button iconLeft={<MessageCircle size={14} aria-hidden />} onClick={handleTryBrowserUseInChat}>
                              {t('plugins.tryInChat')}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </SettingsRow>
                  </SettingsGroup>
                )}

                <BrowserLinkSettings />
                <BrowserDownloadsSettings />
                <SettingsGroup title={t('settings.browserUse.browsingData')}>
                  <SettingsRow
                    label={t('settings.browserUse.cookies')}
                    description={t('settings.browserUse.cookiesHint')}
                    control={
                      <Button
                        onClick={() => void handleClearBrowserUseCookies()}
                        disabled={clearingBrowserCookies}
                      >
                        {clearingBrowserCookies ? t('settings.saving') : t('settings.browserUse.clearCookies')}
                      </Button>
                    }
                  />
                </SettingsGroup>

                {browserUsePluginReady && (
                  <>
                    <SettingsGroup title={t('settings.browserUse.permissions')}>
                      <SettingsRow
                        label={t('settings.browserUse.approval')}
                        description={t('settings.browserUse.approvalHint')}
                        control={
                          <SettingsSelect
                            value={browserUseApprovalMode}
                            ariaLabel={t('settings.browserUse.approval')}
                            onValueChange={(mode) => void handleBrowserUseApprovalModeChange(mode as BrowserUseApprovalMode)}
                            options={[
                              { value: 'alwaysAsk', label: t('settings.browserUse.approval.alwaysAsk') },
                              { value: 'askUnknown', label: t('settings.browserUse.approval.askUnknown') },
                              { value: 'neverAsk', label: t('settings.browserUse.approval.neverAsk') }
                            ]}
                          />
                        }
                      />
                    </SettingsGroup>

                    <SettingsGroup
                      title={t('settings.browserUse.blockedDomains')}
                      description={t('settings.browserUse.blockedDomainsHint')}
                      headerAction={
                        <Button iconLeft={<Plus size={15} />} onClick={() => openBrowserUseDomainDialog('blocked')}>
                          {t('settings.browserUse.add')}
                        </Button>
                      }
                    >
                      {browserUseBlockedDomains.length === 0 ? (
                        <SettingsEmptyRow>{t('settings.browserUse.noBlockedDomains')}</SettingsEmptyRow>
                      ) : browserUseBlockedDomains.map((domain) => (
                        <SettingsRow
                          key={domain}
                          label={domain}
                          control={
                            <IconButton
                              icon={<Trash2 size={14} aria-hidden />}
                              label={t('settings.browserUse.remove')}
                              tooltipLabel={t('settings.browserUse.remove')}
                              tooltipPlacement="top"
                              onClick={() => void handleRemoveBrowserUseDomain('blocked', domain)}
                            />
                          }
                        />
                      ))}
                    </SettingsGroup>

                    <SettingsGroup
                      title={t('settings.browserUse.allowedDomains')}
                      description={t('settings.browserUse.allowedDomainsHint')}
                      headerAction={
                        <Button iconLeft={<Plus size={15} />} onClick={() => openBrowserUseDomainDialog('allowed')}>
                          {t('settings.browserUse.add')}
                        </Button>
                      }
                    >
                      {browserUseAllowedDomains.length === 0 ? (
                        <SettingsEmptyRow>{t('settings.browserUse.noAllowedDomains')}</SettingsEmptyRow>
                      ) : browserUseAllowedDomains.map((domain) => (
                        <SettingsRow
                          key={domain}
                          label={domain}
                          control={
                            <IconButton
                              icon={<Trash2 size={14} aria-hidden />}
                              label={t('settings.browserUse.remove')}
                              tooltipLabel={t('settings.browserUse.remove')}
                              tooltipPlacement="top"
                              onClick={() => void handleRemoveBrowserUseDomain('allowed', domain)}
                            />
                          }
                        />
                      ))}
                    </SettingsGroup>
                  </>
                )}
              </SettingsPanelShell>
              {browserUsePlugin && browserUseInstallOpen && (
                <PluginInstallDialog
                  plugin={browserUsePlugin}
                  installing={browserUseInstalling}
                  onClose={() => setBrowserUseInstallOpen(false)}
                  onInstall={() => void handleInstallBrowserUsePlugin()}
                />
              )}
              </GeneralPanel>
            )}

            {activeSettingsTab === 'computerControl' && (
              <ComputerUsePanel />
            )}

            {activeSettingsTab === 'usage' && (
              <UsagePanel>
                <UsageView />
              </UsagePanel>
            )}

            {activeSettingsTab === 'sourceControl' && (
              <SourceControlPanel workspacePath={workspacePath} />
            )}

            {activeSettingsTab === 'worktrees' && <WorktreesPanel workspacePath={workspacePath} />}

            {activeSettingsTab === 'hooks' && <HooksPanel />}

            {activeSettingsTab === 'mcp' && (
              <McpPanel>
              <SettingsPanelShell
                title={t('settings.mcp.title')}
                description={
                  <SettingsDescriptionWithLearnMore topic="mcp" aboutKey="settings.mcp.title">
                    {mcpEnabled && editingServerName !== null
                      ? t('settings.mcp.editIntro')
                      : t('settings.mcp.description')}
                  </SettingsDescriptionWithLearnMore>
                }
                breadcrumb={
                  mcpEnabled && editingServerName !== null ? (
                    <SettingsBreadcrumb
                      parentLabel={t('settings.mcp.title')}
                      currentLabel={editingServerName === '__new__'
                        ? t('settings.mcp.addTitle')
                        : t('settings.mcp.editTitle')}
                      onBack={cancelMcpEdit}
                    />
                  ) : undefined
                }
                action={
                  !mcpEnabled
                    ? undefined
                    : editingServerName === null ? (
                      <Button
                        variant="primary"
                        onClick={() => startMcpDraft()}
                        iconLeft={<Plus size={14} aria-hidden="true" />}
                      >
                        {t('settings.mcp.addServer')}
                      </Button>
                    ) : undefined
                }
              >
                {!mcpEnabled && (
                  <SettingsGroup>
                    <SettingsEmptyRow>{t('settings.mcp.unsupported')}</SettingsEmptyRow>
                  </SettingsGroup>
                )}

                {mcpEnabled && editingServerName === null && (
                  <McpServerList
                    servers={mergedMcpServers}
                    statuses={mcpStatuses}
                    startupStats={mcpStartupStats}
                    loading={mcpLoading}
                    error={mcpError}
                    reloading={reloadingMcp}
                    originsEnabled={mcpOriginsEnabled}
                    togglingServerName={togglingServerName}
                    authenticatingServerName={authenticatingMcpName}
                    onEdit={startMcpDraft}
                    onToggle={(server, enabled) => void handleMcpQuickToggle(server, enabled)}
                    onAuthenticate={(server) => void handleMcpOAuthLogin(server)}
                    onViewPlugin={(server) => void handleViewPluginMcp(server)}
                    onReload={() => void handleMcpReload()}
                  />
                )}

                {mcpEnabled && editingServerName !== null && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                    <McpServerEditor editor={mcpEditor} />

                    {mcpTestResult && (
                      <div style={cardStyle()}>
                        <div style={{ ...statusTextStyle(), fontSize: '13px', fontWeight: 600 }}>
                          <StatusIndicator tone={mcpTestResult.success ? 'success' : 'error'} />
                          {mcpTestResult.success ? t('settings.mcp.testSuccess') : t('settings.mcp.testFailed')}
                        </div>
                        {typeof mcpTestResult.toolCount === 'number' && (
                          <div style={{ ...settingsPlaceholderStyle(), marginTop: '4px' }}>
                            {t('settings.mcp.toolsDiscovered', { count: mcpTestResult.toolCount })}
                          </div>
                        )}
                        {mcpTestResult.errorMessage && (
                          <div style={{ ...settingsPlaceholderStyle(), marginTop: '4px' }}>
                            {mcpTestResult.errorMessage}
                          </div>
                        )}
                      </div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                      <div>
                        {editingServerName !== '__new__' && (
                          <Button
                            variant="danger"
                            onClick={() => {
                              void handleMcpDelete()
                            }}
                            disabled={deletingMcp || savingMcp}
                          >
                            {deletingMcp ? t('settings.mcp.deleting') : t('settings.mcp.delete')}
                          </Button>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <Button
                          onClick={() => {
                            void handleMcpTest()
                          }}
                          disabled={testingMcp || savingMcp}
                        >
                          {testingMcp ? t('settings.mcp.testing') : t('settings.mcp.test')}
                        </Button>
                        <Button
                          variant="primary"
                          onClick={() => {
                            void handleMcpSave()
                          }}
                          disabled={savingMcp || deletingMcp}
                        >
                          {savingMcp ? t('settings.mcp.saving') : t('settings.mcp.save')}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </SettingsPanelShell>
              </McpPanel>
            )}

            {activeSettingsTab === 'import' && sessionImportEnabled && (
              <ImportPanel local={localImport} workspacePath={identityWorkspacePath || workspacePath} />
            )}

            {activeSettingsTab === 'archivedThreads' && (
              <ArchivedThreadsSettingsView
                onThreadListRefreshRequested={onThreadListRefreshRequested}
              />
            )}
          </Suspense>
          </CoreSettingsSectionFrame>
          {activeDesktopPluginSettingsPage && (
            <DesktopPluginSettingsPageOutlet contribution={activeDesktopPluginSettingsPage} />
          )}
          </SettingsHeaderSlotContext.Provider>
          )}
        </div>
      </main>
      {browserUseDomainTarget && (
        <BrowserUseDomainDialog
          target={browserUseDomainTarget}
          value={browserUseDomainDraft}
          error={browserUseDomainError}
          onChange={(value) => {
            setBrowserUseDomainDraft(value)
            setBrowserUseDomainError('')
          }}
          onCancel={() => setBrowserUseDomainTarget(null)}
          onSubmit={() => void handleAddBrowserUseDomain()}
        />
      )}
    </div>
  )
}

