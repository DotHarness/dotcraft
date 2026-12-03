import { useDetailPanelStore, type SystemDetailTab } from '../../../stores/detailPanelStore'
import { useUIStore } from '../../../stores/uiStore'
import type {
  DesktopPluginProjectActionsSnapshot,
  DesktopPluginSavedProjectAction,
  DesktopPluginSubAgent
} from '@dotcraft/plugin'
import type { WorkflowRunClient } from '../../../stores/workflowRunCache'

import { translate } from '../../../../shared/locales'
import { readDesktopPluginEnvironment } from '../../../plugins/desktopPluginEnvironment'
import {
  listDesktopPluginProjectActions,
  onDesktopPluginProjectActionsChange,
  openDesktopPluginProjectSettings,
  openDesktopPluginProjectTerminal,
  promptDesktopPluginProjectAction,
  runDesktopPluginProjectAction,
  selectDesktopPluginProjectEnvironment
} from '../../../plugins/desktopPluginProjectActions'
import { listDesktopPluginSubAgents, onDesktopPluginSubAgentsChange } from '../../../plugins/desktopPluginSubAgents'
import {
  dismissEnvironmentSetupTip,
  environmentSetupTipDismissed,
  onEnvironmentSetupTipDismissedChange
} from '../../projectActions/environmentSetupTip'
import { requestSetUpProjectDialog } from '../../projectActions/SetUpProjectDialog'
import {
  canSetUpWithAgent,
  onSetUpWithAgentAvailabilityChange,
  setUpEnvironmentWithAgent
} from '../../projectActions/setUpWithAgent'
import { useConnectionStore } from '../../../stores/connectionStore'
import { useConversationStore, type ContextUsage } from '../../../stores/conversationStore'
import { useThreadStore } from '../../../stores/threadStore'
import { desktopWorkflowRunClient } from '../../../stores/workflowRunStore'
import { showToast } from '../../../stores/toastStore'
import { openActiveThreadFile, openExternalUrl, revealToolCall } from '../../../utils/desktopNavigation'
import { openAutomationTab } from '../AutomationCard'
import { compactThreadContext } from '../../../utils/manualCompaction'
import { setThreadAutoCompactWindow } from './threadAutoCompactWindow'
import { openSkill } from '../../../utils/openSkill'
import { loadLocalImageDataUrl } from '../imagePreview/galleryImages'
import { viewerRootsFor } from '../../../utils/viewerRoots'
import type { AutoCompactWindowChoice } from './autoCompactWindow'
import {
  onThreadWorktreeEnvironmentChange,
  setThreadWorktreeEnvironment,
  threadWorktreeEnvironment,
  type ThreadWorktreeEnvironment
} from './worktreeEnvironment'

export interface SummaryContextState {
  readonly usage: ContextUsage | null
  readonly running: boolean
  readonly canCompact: boolean
  readonly window: AutoCompactWindowChoice | null
}

export interface SummaryServices {
  readonly appServer: WorkflowRunClient
  readonly subagents: {
    list(parentThreadId: string): readonly DesktopPluginSubAgent[]
    onChange(parentThreadId: string, listener: (subagents: readonly DesktopPluginSubAgent[]) => void): () => void
  }
  readonly projectActions: {
    list(workspacePath: string): Promise<DesktopPluginProjectActionsSnapshot>
    onChange(workspacePath: string, listener: (snapshot: DesktopPluginProjectActionsSnapshot) => void): () => void
    select(workspacePath: string, environmentId: string | null): Promise<void>
    run(request: { threadId: string; environmentId: string; actionId: string }): Promise<void>
    openTerminal(request: { threadId: string }): Promise<void>
    promptAddAction(request: { workspacePath: string; environmentId?: string }): Promise<DesktopPluginSavedProjectAction | null>
    openSettings(request: { workspacePath: string; environmentId?: string }): Promise<void>
  }
  readonly environmentSetup: {
    agentAvailable(threadId: string): boolean
    onAgentAvailableChange(threadId: string, listener: (available: boolean) => void): () => void
    setUpWithAgent(request: { threadId: string; workspacePath: string }): Promise<void>
    setUpManually(request: { threadId: string; workspacePath: string }): Promise<void>
    tipDismissed(): boolean
    onTipDismissedChange(listener: (dismissed: boolean) => void): () => void
    dismissTip(): void
  }
  readonly worktrees: {
    environment(threadId: string): ThreadWorktreeEnvironment | null
    onEnvironmentChange(threadId: string, listener: (environment: ThreadWorktreeEnvironment | null) => void): () => void
    setEnvironment(request: { threadId: string; environmentPath: string | null }): Promise<void>
  }
  readonly context: {
    state(threadId: string): SummaryContextState
    onChange(threadId: string, listener: (state: SummaryContextState) => void): () => void
    compact(threadId: string): Promise<void>
    setWindow(threadId: string, tokens: number | null): Promise<void>
  }
  readonly navigation: {
    openDetailPanel(tab: SystemDetailTab): void
    openFile(path: string): Promise<void>
    openExternal(url: string): Promise<void>
    openSkill(name: string): void
    openAutomation(automationId: string, label: string): void
    revealToolCall(threadId: string, callId: string): void
  }
  readonly workspaces: {
    readImageAttachment(path: string): Promise<string>
    roots(workspacePath: string, threadId: string): string[]
  }
  readonly ui: {
    showError(message: string): void
  }
}

export const desktopSummaryServices: SummaryServices = {
  appServer: desktopWorkflowRunClient,
  subagents: {
    list: listDesktopPluginSubAgents,
    onChange: onDesktopPluginSubAgentsChange
  },
  projectActions: {
    list: listDesktopPluginProjectActions,
    onChange: onDesktopPluginProjectActionsChange,
    select: selectDesktopPluginProjectEnvironment,
    run: runDesktopPluginProjectAction,
    openTerminal: openDesktopPluginProjectTerminal,
    promptAddAction: (request) => promptDesktopPluginProjectAction(request, () => () => undefined),
    openSettings: openDesktopPluginProjectSettings
  },
  environmentSetup: {
    agentAvailable: canSetUpWithAgent,
    onAgentAvailableChange: onSetUpWithAgentAvailabilityChange,
    setUpWithAgent: (request) => setUpEnvironmentWithAgent({
      ...request,
      t: (key, vars) => translate(readDesktopPluginEnvironment().locale, key, vars)
    }),
    setUpManually: async (request) => {
      await requestSetUpProjectDialog(request).result
    },
    tipDismissed: environmentSetupTipDismissed,
    onTipDismissedChange: onEnvironmentSetupTipDismissedChange,
    dismissTip: dismissEnvironmentSetupTip
  },
  worktrees: {
    environment: threadWorktreeEnvironment,
    onEnvironmentChange: onThreadWorktreeEnvironmentChange,
    setEnvironment: setThreadWorktreeEnvironment
  },
  context: {
    state: contextState,
    onChange(threadId, listener) {
      let last = contextState(threadId)
      const notify = (): void => {
        const next = contextState(threadId)
        if (
          next.usage === last.usage
          && next.running === last.running
          && next.canCompact === last.canCompact
          && next.window?.tokens === last.window?.tokens
          && next.window?.autoTokens === last.window?.autoTokens
        ) return
        last = next
        listener(next)
      }
      const stops = [useConversationStore.subscribe(notify), useConnectionStore.subscribe(notify), useThreadStore.subscribe(notify)]
      return () => stops.forEach((stop) => stop())
    },
    async compact(threadId) {
      await compactThreadContext(threadId, (key, vars) => translate(readDesktopPluginEnvironment().locale, key, vars))
    },
    async setWindow(threadId, tokens) {
      try {
        await setThreadAutoCompactWindow(threadId, tokens)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        showToast({
          message: translate(readDesktopPluginEnvironment().locale, 'summary.context.windowFailed', { error: message }),
          type: 'error'
        })
      }
    }
  },
  navigation: {
    openDetailPanel: (tab) => {
      if (tab === 'changes') useUIStore.getState().showChangesForKey(null)
      else useDetailPanelStore.getState().setActiveDetailTab(tab)
    },
    openFile: openActiveThreadFile,
    openExternal: openExternalUrl,
    openSkill,
    openAutomation: openAutomationTab,
    revealToolCall
  },
  workspaces: {
    async readImageAttachment(path) {
      return loadLocalImageDataUrl(path, useThreadStore.getState().activeThreadId ?? undefined)
    },
    roots(workspacePath, threadId) {
      const { activeThread, threadList } = useThreadStore.getState()
      const thread = activeThread?.id === threadId
        ? activeThread
        : threadList.find((candidate) => candidate.id === threadId)
      const worktreeSourcePath = thread?.worktree
        ? (activeThread?.id === threadId ? activeThread.configuration?.cwd : undefined) ?? thread.worktree.sourceWorkspacePath
        : undefined
      return viewerRootsFor(
        thread?.effectiveWorkspacePath ?? workspacePath, thread?.workspacePath ?? workspacePath, worktreeSourcePath
      )
    }
  },
  ui: {
    showError: (message) => {
      showToast({ message, type: 'error' })
    }
  }
}

function contextState(threadId: string): SummaryContextState {
  const conversation = useConversationStore.getState()
  const { activeThreadId, activeThread } = useThreadStore.getState()
  if (activeThreadId !== threadId) return { usage: null, running: false, canCompact: false, window: null }
  const idle = conversation.turnStatus === 'idle' && conversation.maintenanceKind == null
  const autoTokens = conversation.contextUsage?.autoContextWindow
  return {
    usage: conversation.contextUsage,
    running: !idle,
    canCompact: idle && conversation.turns.length > 0 && useConnectionStore.getState().capabilities?.manualCompaction === true,
    window: autoTokens ? { tokens: activeThread?.configuration?.autoCompactWindow ?? null, autoTokens } : null
  }
}
