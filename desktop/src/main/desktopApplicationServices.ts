import type { PairedComputersManager } from './pairedComputers/pairedComputersManager'
import type { DesktopOwnedChannelStore } from './threadTasks/ownedChannelStore'
import type { OwnedChannelMcpServer } from './threadTasks/ownedChannelMcpServer'
import type { DesktopOwnedThreads } from './threadTasks/ownedThreads'
import type { BrowserWindow } from 'electron'
import type { AppSettings } from './settings'
import type { DesktopLifecycleController } from './desktopLifecycle'
import type { LocalProjectList } from './localProjects'
import type { DesktopToolConfirmManager } from './desktopToolConfirm'
import type { DesktopHubClient } from './desktopHub'
import type { DesktopPullWatches } from './pullWatch/pullWatchService'
import type { ThreadPullRemovals } from './threadPulls/removals'
import type { DesktopThreadTasks } from './threadTasks/threadTaskService'
import type { AttentionClaims } from './attentionClaims'
import type { WindowAttentionNotifier } from './windowAttentionNotifier'
import type { AppUpdateService } from './appUpdate'
import type { OpenNewWindowOptions } from '../shared/workspaceProjects'
import type { DesktopWindowRuntime } from './windows/windowRuntime'

export interface DesktopApplicationServices {
  settings: AppSettings
  lifecycle: DesktopLifecycleController
  localProjects: LocalProjectList
  toolConfirm: DesktopToolConfirmManager
  tasks: DesktopThreadTasks
  pullWatches: DesktopPullWatches
  removedPulls: ThreadPullRemovals
  ownedThreads: DesktopOwnedThreads
  ownedChannels: DesktopOwnedChannelStore
  ownedChannelMcp: OwnedChannelMcpServer
  setWindowViewingOwnedChannel(windowId: number, threadId: string | null): void
  markOwnedChannelRead(threadId: string): void
  readonly pairedComputers: PairedComputersManager
  windows: Map<number, DesktopWindowRuntime>
  readonly attentionClaims: AttentionClaims
  notifyWindowAttention: WindowAttentionNotifier
  createHubClient(settings: AppSettings): DesktopHubClient
  updateSharedSettings(partial: Partial<AppSettings>, owner?: DesktopWindowRuntime): Promise<void>
  persistWindowSettings(settings: AppSettings): void
  broadcastWorkspaceProjects(): void
  restoreRecentProjects(window: DesktopWindowRuntime): Promise<void>
  refreshAppMenu(): void
  hasTray(): boolean
  openNewWindow(options?: OpenNewWindowOptions): void
  openDesktopWindow(workspacePath?: string | null, threadId?: string | null): Promise<void>
  focusedWindow(): DesktopWindowRuntime | undefined
  windowFor(owner: BrowserWindow): DesktopWindowRuntime | undefined
  getAppUpdateService(): AppUpdateService
  broadcastPinnedThreadIdsChanged(payload: { workspacePath: string; threadIds: string[] }): void
}
