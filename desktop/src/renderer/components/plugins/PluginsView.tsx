import { useEffect, useMemo, useRef, useState } from 'react'
import { AtSign, FolderInput, Store } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import {
  findPluginEntry,
  operationFailureMessage,
  pluginKeyParams,
  usePluginStore,
  type MarketplaceEntry,
  type PluginEntry,
  type PluginSkillInfo
} from '../../stores/pluginStore'
import { useConfigStore } from '../../stores/configStore'
import { useConnectionStore } from '../../stores/connectionStore'
import { useConversationStore } from '../../stores/conversationStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { useSkillsStore } from '../../stores/skillsStore'
import { useUIStore } from '../../stores/uiStore'
import { ChannelsView } from '../channels/ChannelsView'
import { isChannelOnlyPlugin } from '../channels/channelPluginModel'
import { addToast } from '../../stores/toastStore'
import { useSavedScrollRestoration } from '../../utils/scrollRestoration'
import { stripYamlFrontmatter } from '../../utils/skillMarkdown'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import { projectLabel, useWorkspaceProjectChoices, workspaceSlug } from '../conversation/workspaceProjectMenu'
import { sshProjectRef, useSshProjectMachine } from '../sidebar/sshRemoteProject'
import { SkillsView, filterLocalSkills, skillCatalogGroup } from '../skills/SkillsView'
import { SkillDetailDialog } from '../skills/SkillDetailDialog'
import { stageSkillTryInChat } from '../skills/skillDraft'
import type { SplitButtonItem } from '../ui/SplitButton'
import { pluginTitle } from './PluginCatalogItem'
import { PluginInstallDialog } from './PluginInstallDialog'
import { PluginBrowseSurface, PluginSurfaceTabs } from './PluginBrowseSurface'
import { PluginDetailView } from './PluginDetailView'
import { buildMarketplaceNotices, filterVisibleDiagnostics } from './pluginDiagnostics'
import { PluginManageSurface } from './PluginManageSurface'
import { PLUGIN_CREATOR_SKILL, stagePluginTryInChat } from './pluginDraft'
import { stageSkillRequestInChat } from '../conversation/skillRequestDraft'
import { showPluginInstalledToast, showPluginUninstalledToast } from './pluginToasts'
import {
  buildCategoryOptions,
  buildSections,
  filterPlugins,
  findPluginSkill,
  marketplaceTitle,
  pluginInstallScope,
  type CategoryFilter,
  type PublisherFilter
} from './pluginCatalogModel'

export { marketplaceTitle } from './pluginCatalogModel'

type PluginMode = 'browse' | 'manage'

interface PluginSkillPreview {
  pluginId: string
  pluginKey: string
  skill: PluginSkillInfo
  content: string
  loading: boolean
  failed: boolean
}

export function PluginsView(): JSX.Element {
  const t = useT()
  const confirm = useConfirmDialog()
  const connectionStatus = useConnectionStore((s) => s.status)
  const capabilities = useConnectionStore((s) => s.capabilities)
  const connecting = connectionStatus === 'connecting'
  const pluginManagementCapability = capabilities?.pluginManagement === true
  const pluginManagement = pluginManagementCapability || connecting
  const pluginMarketplaces = capabilities?.pluginMarketplaces === true
  const remoteWorkspaceActive = useConversationStore((s) => s.remoteWorkspaceActive)
  const foregroundWorkspacePath = useWorkspaceProjectsStore((s) => s.foregroundWorkspacePath)
  const { selectedProject, foregroundIsChat } = useWorkspaceProjectChoices(foregroundWorkspacePath)
  const workspaceName = foregroundIsChat
    ? t('chatsRail.title')
    : selectedProject ? projectLabel(selectedProject) : workspaceSlug(foregroundWorkspacePath)
  const sshMachine = useSshProjectMachine(selectedProject ? sshProjectRef(selectedProject) : null)
  const machineName = remoteWorkspaceActive
    ? sshMachine?.name ?? selectedProject?.remote?.serverName ?? null
    : null
  const {
    plugins,
    marketplaces,
    diagnostics,
    loading,
    catalogStatus,
    error,
    fetchPlugins,
    selectedPlugin,
    detailLoading,
    selectPlugin,
    clearSelection,
    installPlugin,
    installLocalPlugin,
    removePlugin,
    togglePluginEnabled,
    setPluginTrusted,
    removeMarketplace,
    refreshMarketplace
  } = usePluginStore()
  const {
    skills,
    loading: skillsLoading,
    error: skillsError,
    selectedSkillName,
    skillContent,
    contentLoading: skillContentLoading,
    selectSkill,
    clearSelection: clearSkillSelection,
    fetchSkills,
    toggleSkillEnabled
  } = useSkillsStore()
  const surface = useUIStore((s) => s.pluginCatalogSurface)
  const catalogActive = useUIStore((s) => s.activeMainView === 'skills')
  const connectionEpoch = useConnectionStore((s) => s.connectionEpoch)
  const setSurface = useUIStore((s) => s.setPluginCatalogSurface)
  const [mode, setMode] = useState<PluginMode>('browse')
  const [browseQuery, setBrowseQuery] = useState('')
  const [managePluginQuery, setManagePluginQuery] = useState('')
  const [skillManageQuery, setSkillManageQuery] = useState('')
  const [publisherFilter, setPublisherFilter] = useState<PublisherFilter>('all')
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all')
  const [installTarget, setInstallTarget] = useState<PluginEntry | null>(null)
  const [announceInstall, setAnnounceInstall] = useState(false)
  const [installingId, setInstallingId] = useState<string | null>(null)
  const [togglingPluginIds, setTogglingPluginIds] = useState<ReadonlySet<string>>(() => new Set())
  const [enablingPluginId, setEnablingPluginId] = useState<string | null>(null)
  const [enablingLspId, setEnablingLspId] = useState<string | null>(null)
  const [addMarketplaceOpen, setAddMarketplaceOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [pluginSkillPreview, setPluginSkillPreview] = useState<PluginSkillPreview | null>(null)
  const { scrollRef: browseScrollRef, resetScroll: resetBrowseScroll } = useSavedScrollRestoration('plugins:browse')
  const { scrollRef: manageScrollRef, resetScroll: resetManageScroll } = useSavedScrollRestoration('plugins:manage')
  const prevConnectionEpochRef = useRef(connectionEpoch)

  useEffect(() => {
    if (prevConnectionEpochRef.current === connectionEpoch) return
    prevConnectionEpochRef.current = connectionEpoch
    resetBrowseScroll()
    resetManageScroll()
  }, [connectionEpoch, resetBrowseScroll, resetManageScroll])

  useEffect(() => {
    if (pluginManagementCapability) void fetchPlugins()
  }, [fetchPlugins, pluginManagementCapability])

  useEffect(() => {
    if (mode === 'manage') void fetchSkills()
  }, [fetchSkills, mode])

  const previewPluginKey = pluginSkillPreview?.pluginKey
  const previewSkillName = pluginSkillPreview?.skill.name
  useEffect(() => {
    if (!previewPluginKey || !previewSkillName) return
    const skill = plugins.find((plugin) => plugin.key === previewPluginKey)?.skills
      .find((entry) => entry.name === previewSkillName)
    if (!skill) {
      setPluginSkillPreview(null)
      return
    }
    setPluginSkillPreview((current) => current ? { ...current, skill, loading: true, failed: false } : current)
    void window.api.appServer.sendRequest('plugin/skill/read', {
      ...pluginKeyParams(previewPluginKey),
      name: previewSkillName
    }).then((result) => {
      setPluginSkillPreview((current) => current?.pluginKey === previewPluginKey && current.skill.name === previewSkillName
        ? { ...current, content: result.content, loading: false }
        : current)
    }).catch(() => {
      setPluginSkillPreview((current) => current?.pluginKey === previewPluginKey && current.skill.name === previewSkillName
        ? { ...current, loading: false, failed: true }
        : current)
    })
  }, [plugins, previewPluginKey, previewSkillName])

  // Removing the last marketplace leaves the marketplace mode with nothing to show,
  // so the listing returns to the unfiltered view rather than looking empty.
  useEffect(() => {
    if (publisherFilter === 'marketplaces' && marketplaces.length === 0) setPublisherFilter('all')
  }, [marketplaces.length, publisherFilter])

  const browserPlugin = findPluginEntry(plugins, 'browser')
  const catalogPlugins = useMemo(() => plugins.filter((plugin) => !isChannelOnlyPlugin(plugin)), [plugins])
  const browsePlugins = useMemo(
    () => filterPlugins(catalogPlugins, browseQuery, publisherFilter, categoryFilter),
    [catalogPlugins, browseQuery, publisherFilter, categoryFilter]
  )
  const managePlugins = useMemo(
    () => filterPlugins(catalogPlugins, managePluginQuery, 'all', 'all'),
    [managePluginQuery, catalogPlugins]
  )
  const manageSkills = useMemo(
    () => filterLocalSkills(skills, skillManageQuery, 'all'),
    [skills, skillManageQuery]
  )
  const visibleDiagnostics = useMemo(() => filterVisibleDiagnostics(diagnostics), [diagnostics])
  const marketplaceNotices = useMemo(() => buildMarketplaceNotices(visibleDiagnostics, t), [visibleDiagnostics, t])
  const initialPluginLoading = (loading || connecting || (pluginManagementCapability && catalogStatus === 'pending')) && plugins.length === 0
  const selectedSkill = selectedSkillName
    ? skills.find((skill) => skill.name === selectedSkillName) ?? null
    : null
  const selectedSkillBody = skillContent != null ? stripYamlFrontmatter(skillContent) : ''
  const categoryOptions = useMemo(() => buildCategoryOptions(catalogPlugins, t), [catalogPlugins, t])
  const sections = useMemo(
    () => buildSections(browsePlugins, categoryFilter, publisherFilter, t, marketplaces, marketplaceNotices, workspaceName),
    [browsePlugins, categoryFilter, marketplaceNotices, marketplaces, publisherFilter, t, workspaceName]
  )
  // The dialog owns installed/app state for its own session and takes the live trust state from
  // the store, so completing the trust step advances the dialog without reopening it.
  const installDialogTrust = installTarget
    ? plugins.find((entry) => entry.key === installTarget.key)?.dotnetRuntime
    : undefined
  const installDialogPlugin = installTarget
    ? (installDialogTrust ? { ...installTarget, dotnetRuntime: installDialogTrust } : installTarget)
    : null
  const installDialog = installDialogPlugin ? (
    <PluginInstallDialog
      plugin={installDialogPlugin}
      installing={installingId === installDialogPlugin.key}
      onClose={closeInstallDialog}
      onSetupComplete={() => {
        if (announceInstall) announceInstalled(installDialogPlugin)
        closeInstallDialog()
      }}
      onInstall={async () => {
        try {
          setInstallingId(installDialogPlugin.key)
          // Copying the bundle is not authority: an in-process plugin may still owe the trust step.
          const keepOpenForSetup = installDialogPlugin.dotnet != null
          await installPlugin(installDialogPlugin.key)
          await fetchSkills()
          await fetchPlugins()
          await selectPlugin(installDialogPlugin.key)
          if (keepOpenForSetup) {
            setAnnounceInstall(true)
            setInstallTarget({ ...installDialogPlugin, installed: true, enabled: true, installable: false })
          } else {
            setInstallTarget(null)
            announceInstalled(installDialogPlugin)
          }
        } catch {
          addToast(t('plugins.installFailed'), 'error')
        } finally {
          setInstallingId(null)
        }
      }}
      onTrust={async () => {
        await setPluginTrusted(installDialogPlugin.id, true)
        await fetchPlugins()
        if (!installDialogPlugin.enabled) await togglePluginEnabled(installDialogPlugin.id, true)
      }}
    />
  ) : null

  function closeInstallDialog(): void {
    setInstallTarget(null)
    setAnnounceInstall(false)
  }

  function announceInstalled(plugin: PluginEntry): void {
    showPluginInstalledToast(plugin, {
      message: t('plugins.installSuccess', { name: pluginTitle(plugin) }),
      tryLabel: t('plugins.tryNow')
    })
  }

  async function handleCreatePlugin(): Promise<void> {
    await stageSkillRequestInChat(PLUGIN_CREATOR_SKILL, t('plugins.create.prompt'))
  }

  async function handleOpenSkill(plugin: PluginEntry, name: string): Promise<void> {
    const canReadRuntime = plugin.installed && plugin.enabled && capabilities?.skillsManagement === true
    if (canReadRuntime && (skillsLoading || useSkillsStore.getState().skills.length === 0)) await fetchSkills()
    const effectiveSkill = canReadRuntime
      ? findPluginSkill(useSkillsStore.getState().skills, plugin.id, name)
      : undefined
    if (!effectiveSkill) {
      const skill = plugin.skills.find((candidate) => candidate.name === name)
      if (!skill) return

      clearSkillSelection()
      setPluginSkillPreview({
        pluginId: plugin.id,
        pluginKey: plugin.key,
        skill,
        content: '',
        loading: true,
        failed: false
      })
      return
    }

    setPluginSkillPreview(null)
    await selectSkill(effectiveSkill.name)
  }

  async function handleRefreshMarketplace(marketplace?: MarketplaceEntry): Promise<void> {
    if (refreshing) return
    setRefreshing(true)
    try {
      if (!pluginMarketplaces) {
        await fetchPlugins()
        return
      }
      const errors = await refreshMarketplace(marketplace?.name)
      for (const failure of errors) addToast(failure.message, 'error')
      const catalogError = usePluginStore.getState().error
      if (catalogError) addToast(catalogError, 'error')
      else if (errors.length === 0) addToast(t('plugins.marketplace.refreshSuccess'), 'success')
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('plugins.marketplace.refreshFailed'), 'error')
    } finally {
      setRefreshing(false)
    }
  }

  async function handleRemoveMarketplace(marketplace: MarketplaceEntry): Promise<void> {
    const name = marketplaceTitle(marketplace)
    const ok = await confirm({
      title: t('plugins.marketplace.removeConfirm.title', { name }),
      message: t('plugins.marketplace.removeConfirm.message', { name }),
      confirmLabel: t('plugins.marketplace.remove'),
      cancelLabel: t('common.cancel'),
      danger: true
    })
    if (!ok) return

    try {
      await removeMarketplace(marketplace.name)
      addToast(t('plugins.marketplace.removeSuccess'), 'success')
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('plugins.marketplace.removeFailed'), 'error')
    }
  }

  // The backend validates the folder before copying anything and returns the reason on
  // failure, which the toast surfaces.
  async function handleInstallFromDisk(): Promise<void> {
    let path: string | null
    try {
      path = await window.api.workspace.pickFolder({ title: t('plugins.installLocal.pickTitle') })
    } catch {
      return
    }
    if (!path || useConnectionStore.getState().connectionEpoch !== connectionEpoch) return
    try {
      const installed = await installLocalPlugin(path)
      if (useConnectionStore.getState().connectionEpoch !== connectionEpoch) return
      await fetchSkills()
      await fetchPlugins()
      if (installed && isChannelOnlyPlugin(installed)) {
        openChannel(installed)
        addToast(t('plugins.installSuccess', { name: pluginTitle(installed) }), 'success')
        return
      }
      if (installed) await selectPlugin(installed.key)
      // Only now is it known whether the folder carried in-process code, and the trust step
      // it owes is the same one a catalog install completes.
      if (installed?.dotnet) {
        setAnnounceInstall(true)
        setInstallTarget(installed)
      } else if (installed) {
        announceInstalled(installed)
      }
    } catch (err) {
      const detail = err instanceof Error ? extractInstallErrorDetail(err.message) : ''
      addToast(detail || t('plugins.installLocal.failed'), 'error')
    }
  }

  async function handleToggleEnabled(plugin: PluginEntry, enabled: boolean): Promise<void> {
    // Enabling an in-process plugin that has not been trusted asks for the authority first,
    // in the same setup dialog the install flow uses.
    if (enabled && plugin.dotnet && plugin.dotnetRuntime?.trustStatus !== 'trusted') {
      setInstallTarget(plugin)
      return
    }
    if (togglingPluginIds.has(plugin.id)) return
    setTogglingPluginIds((current) => new Set(current).add(plugin.id))
    try {
      const result = await togglePluginEnabled(plugin.id, enabled)
      if (result.outcome === 'notApplied') {
        addToast(operationFailureMessage(result) ?? t('plugins.updateFailed'), 'error')
        return
      }
      await fetchSkills()
    } catch {
      addToast(t('plugins.updateFailed'), 'error')
    } finally {
      setTogglingPluginIds((current) => {
        const next = new Set(current)
        next.delete(plugin.id)
        return next
      })
    }
  }

  async function handleInstallFromDetail(plugin: PluginEntry): Promise<void> {
    if (installingId === plugin.key) return
    try {
      setInstallingId(plugin.key)
      const result = await installPlugin(plugin.key)
      if (result.outcome === 'notApplied') {
        addToast(operationFailureMessage(result) ?? t('plugins.installFailed'), 'error')
        return
      }
      await fetchSkills()
      const installed = usePluginStore.getState().plugins.find((entry) => entry.key === plugin.key)
      if (!installed?.installed) {
        addToast(t('plugins.installFailed'), 'error')
        return
      }
      const needsSetup = installed.dotnet != null
      if (needsSetup) {
        setAnnounceInstall(true)
        setInstallTarget(installed)
      } else {
        announceInstalled(installed)
      }
    } catch {
      addToast(t('plugins.installFailed'), 'error')
    } finally {
      setInstallingId((current) => current === plugin.key ? null : current)
    }
  }

  async function handleEnablePlugin(plugin: PluginEntry): Promise<void> {
    if (plugin.dotnet && plugin.dotnetRuntime?.trustStatus !== 'trusted') {
      setInstallTarget(plugin)
      return
    }
    try {
      setEnablingPluginId(plugin.id)
      const result = await togglePluginEnabled(plugin.id, true)
      if (result.outcome === 'notApplied') {
        addToast(operationFailureMessage(result) ?? t('plugins.updateFailed'), 'error')
        return
      }
      await fetchSkills()
    } catch {
      addToast(t('plugins.updateFailed'), 'error')
    } finally {
      setEnablingPluginId((current) => current === plugin.id ? null : current)
    }
  }

  // Every way of getting a plugin lives in one menu. The first entry
  // is also the principal action, so a single available entry degrades to a plain button.
  const createActions: SplitButtonItem[] = [
    {
      key: 'create-plugin',
      label: t('plugins.create.plugin'),
      icon: <AtSign size={14} aria-hidden />,
      onClick: () => void handleCreatePlugin()
    },
    ...(pluginMarketplaces
      ? [{
          key: 'add-marketplace',
          label: t('plugins.marketplace.add.menu'),
          icon: <Store size={14} aria-hidden />,
          onClick: () => setAddMarketplaceOpen(true)
        }]
      : []),
    ...(!remoteWorkspaceActive
      ? [{
          key: 'install-local',
          label: t('plugins.installLocal.menu'),
          icon: <FolderInput size={14} aria-hidden />,
          onClick: () => void handleInstallFromDisk()
        }]
      : [])
  ]

  function openChannel(plugin: PluginEntry): void {
    setMode('browse')
    useUIStore.getState().setSelectedChannelKey(`channel:${plugin.key}`)
    setSurface('channels')
  }

  if (surface === 'channels') {
    return <ChannelsView
      key={connectionEpoch}
      active={catalogActive}
      navigation={<PluginSurfaceTabs value={surface} onChange={(next) => {
        setMode('browse')
        setSurface(next)
      }} />}
    />
  }

  if (surface === 'skills' && mode !== 'manage') {
    return (
      <SkillsView
        topNavigation={<PluginSurfaceTabs value={surface} onChange={setSurface} />}
        onManage={() => setMode('manage')}
      />
    )
  }

  if (selectedPlugin) {
    return (
      <>
        <PluginDetailView
          plugin={selectedPlugin}
          loading={detailLoading}
          serverName={machineName}
          onBack={() => clearSelection()}
          onManage={() => {
            setManagePluginQuery(pluginTitle(selectedPlugin))
            setMode('manage')
            clearSelection()
          }}
          onInstall={() => void handleInstallFromDetail(selectedPlugin)}
          installing={installingId === selectedPlugin.key}
          onRemove={async () => {
            const pluginName = pluginTitle(selectedPlugin)
            const ok = await confirm({
              title: t('plugins.uninstallConfirm.title', { name: pluginName }),
              message: pluginInstallScope(selectedPlugin) === 'workspace'
                ? t('plugins.uninstallConfirm.workspaceMessage', { name: pluginName, workspace: workspaceName })
                : machineName
                  ? t('plugins.uninstallConfirm.machineMessage', { name: pluginName, machine: machineName })
                  : t('plugins.uninstallConfirm.message', { name: pluginName }),
              confirmLabel: t('plugins.uninstall'),
              cancelLabel: t('common.cancel'),
              danger: true
            })
            if (!ok) return

            try {
              const result = await removePlugin(selectedPlugin.id)
              await fetchPlugins()
              await fetchSkills()
              if (result.outcome === 'notApplied') {
                addToast(operationFailureMessage(result) ?? t('plugins.uninstallFailed'), 'error')
              } else {
                showPluginUninstalledToast(
                  selectedPlugin,
                  t('plugins.uninstallSuccess', { name: pluginTitle(selectedPlugin) })
                )
              }
            } catch {
              addToast(t('plugins.uninstallFailed'), 'error')
            }
          }}
          enabling={enablingPluginId === selectedPlugin.id}
          onEnable={() => void handleEnablePlugin(selectedPlugin)}
          enablingLsp={enablingLspId === selectedPlugin.id}
          onEnableLsp={async () => {
            try {
              setEnablingLspId(selectedPlugin.id)
              await useConfigStore.getState().write([{ keyPath: 'Tools.Lsp.Enabled', value: true }])
              await fetchPlugins()
              await selectPlugin(selectedPlugin.key)
              addToast(t('plugins.lsp.enableSuccess'), 'success')
            } catch {
              addToast(t('plugins.lsp.enableFailed'), 'error')
            } finally {
              setEnablingLspId(null)
            }
          }}
          onTryInChat={() => stagePluginTryInChat(selectedPlugin)}
          onOpenSkill={(name) => void handleOpenSkill(selectedPlugin, name)}
          onOpenChannel={selectedPlugin.channel ? () => openChannel(selectedPlugin) : undefined}
        />
        {selectedSkill && (
          <SkillDetailDialog
            skill={selectedSkill}
            markdownBody={selectedSkillBody}
            loading={skillContentLoading}
            onClose={() => clearSkillSelection()}
            onTryInChat={() => {
              clearSkillSelection()
              stageSkillTryInChat(selectedSkill)
            }}
          />
        )}
        {pluginSkillPreview && (
          <SkillDetailDialog
            skill={{
              name: pluginSkillPreview.skill.name,
              displayName: pluginSkillPreview.skill.displayName,
              description: pluginSkillPreview.skill.description,
              shortDescription: pluginSkillPreview.skill.shortDescription,
              iconSmallDataUrl: pluginSkillPreview.skill.iconSmallDataUrl,
              iconLargeDataUrl: pluginSkillPreview.skill.iconLargeDataUrl,
              source: 'plugin',
              pluginId: pluginSkillPreview.pluginId,
              enabled: false,
              path: ''
            }}
            markdownBody={stripYamlFrontmatter(pluginSkillPreview.content)}
            loading={pluginSkillPreview.loading}
            error={pluginSkillPreview.failed}
            previewOnly
            onClose={() => setPluginSkillPreview(null)}
          />
        )}
        {installDialog}
      </>
    )
  }

  if (mode === 'manage') {
    return (
      <>
        <PluginManageSurface
          surface={surface}
          pluginManagement={pluginManagement}
          serverName={machineName}
          loading={initialPluginLoading}
          error={error}
          diagnostics={visibleDiagnostics}
          plugins={managePlugins}
          pendingPluginIds={togglingPluginIds}
          pluginCount={catalogPlugins.length}
          pluginQuery={managePluginQuery}
          skills={manageSkills}
          skillsLoading={skillsLoading}
          skillsError={skillsError}
          skillsCount={skills.filter((skill) => skillCatalogGroup(skill) !== null).length}
          skillQuery={skillManageQuery}
          onBack={() => setMode('browse')}
          onSurfaceChange={setSurface}
          onPluginQueryChange={(next) => {
            setManagePluginQuery(next)
            resetManageScroll()
          }}
          onSkillQueryChange={setSkillManageQuery}
          scrollContainerRef={manageScrollRef}
          onOpenPlugin={(plugin) => void selectPlugin(plugin.key)}
          onInstallPlugin={setInstallTarget}
          onTogglePlugin={(plugin, enabled) => void handleToggleEnabled(plugin, enabled)}
          onToggleSkill={async (skill, enabled) => {
            try {
              await toggleSkillEnabled(skill.name, enabled)
            } catch {
              addToast(t('skills.updateFailed'), 'error')
            }
          }}
        />
        {installDialog}
      </>
    )
  }

  return (
    <PluginBrowseSurface
      surface={surface}
      pluginManagement={pluginManagement}
      pluginMarketplaces={pluginMarketplaces}
      remoteWorkspaceActive={remoteWorkspaceActive}
      offersBrowserExtension={!remoteWorkspaceActive && browserPlugin?.installed === true && browserPlugin.enabled}
      loading={initialPluginLoading}
      refreshing={refreshing}
      error={error}
      diagnostics={visibleDiagnostics}
      plugins={browsePlugins}
      query={browseQuery}
      publisherFilter={publisherFilter}
      categoryFilter={categoryFilter}
      categoryOptions={categoryOptions}
      marketplaces={marketplaces}
      sections={sections}
      createActions={createActions}
      addMarketplaceOpen={addMarketplaceOpen}
      installDialog={installDialog}
      onSurfaceChange={setSurface}
      onRefresh={() => void handleRefreshMarketplace()}
      onManage={() => { setManagePluginQuery(''); resetManageScroll(); setMode('manage') }}
      onQueryChange={(next) => {
        setBrowseQuery(next)
        resetBrowseScroll()
      }}
      onPublisherFilterChange={(next) => {
        setPublisherFilter(next)
        resetBrowseScroll()
      }}
      onCategoryFilterChange={(next) => {
        setCategoryFilter(next)
        resetBrowseScroll()
      }}
      scrollContainerRef={browseScrollRef}
      onOpenPlugin={(plugin) => void selectPlugin(plugin.key)}
      onTryPlugin={stagePluginTryInChat}
      onInstallPlugin={setInstallTarget}
      onRefreshMarketplace={(marketplace) => void handleRefreshMarketplace(marketplace)}
      onRemoveMarketplace={(marketplace) => void handleRemoveMarketplace(marketplace)}
      onCloseAddMarketplace={() => setAddMarketplaceOpen(false)}
      onMarketplaceAdded={(marketplace, alreadyAdded) => {
        setAddMarketplaceOpen(false)
        addToast(
          alreadyAdded
            ? t('plugins.marketplace.add.alreadyAdded', { name: marketplaceTitle(marketplace) })
            : t('plugins.marketplace.add.success', { name: marketplaceTitle(marketplace) }),
          'success'
        )
      }}
    />
  )
}

// AppServer surfaces validation failures as `Invalid params: <reason>`. Strip the
// generic JSON-RPC prefix so the toast shows just the actionable reason; fall back to
// the full message when the prefix is absent.
function extractInstallErrorDetail(message: string): string {
  const trimmed = message.trim()
  const prefix = 'Invalid params: '
  return (trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed).trim()
}
