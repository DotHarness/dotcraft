import type { SettingsTab } from '../../types/settings'
import { lazyWithPrefetch } from '../../utils/lazyWithPrefetch'

export const coreSettingsPanels = {
  appearance: lazyWithPrefetch(() => import('./panels/AppearancePanel')
    .then((module) => module.AppearancePanel)),
  pet: lazyWithPrefetch(() => import('./panels/pet/PetPanel')
    .then((module) => module.PetPanel)),
  voice: lazyWithPrefetch(() => import('./panels/VoicePanel')
    .then((module) => module.VoicePanel)),
  computerUse: lazyWithPrefetch(() => import('./panels/computerUse/ComputerUsePanel')
    .then((module) => module.ComputerUsePanel)),
  connections: lazyWithPrefetch(() => import('./panels/connections/ConnectionsPanel')
    .then((module) => module.ConnectionsPanel)),
  sourceControl: lazyWithPrefetch(() => import('./panels/SourceControlPanel')
    .then((module) => module.SourceControlPanel)),
  worktrees: lazyWithPrefetch(() => import('./panels/worktrees/WorktreesPanel')
    .then((module) => module.WorktreesPanel)),
  pullRequests: lazyWithPrefetch(() => import('./panels/pullRequests/PullRequestsPanel')
    .then((module) => module.PullRequestsPanel)),
  hooks: lazyWithPrefetch(() => import('./panels/HooksPanel')
    .then((module) => module.HooksPanel)),
  import: lazyWithPrefetch(() => import('./panels/ImportPanel')
    .then((module) => module.ImportPanel)),
  archivedThreads: lazyWithPrefetch(() => import('./archivedThreads/ArchivedThreadsSettingsView')
    .then((module) => module.ArchivedThreadsSettingsView))
} as const

const panelByTab: Partial<Record<SettingsTab, { prefetch: () => Promise<void> }>> = {
  appearance: coreSettingsPanels.appearance,
  pet: coreSettingsPanels.pet,
  voice: coreSettingsPanels.voice,
  computerControl: coreSettingsPanels.computerUse,
  connections: coreSettingsPanels.connections,
  sourceControl: coreSettingsPanels.sourceControl,
  worktrees: coreSettingsPanels.worktrees,
  pullRequests: coreSettingsPanels.pullRequests,
  hooks: coreSettingsPanels.hooks,
  import: coreSettingsPanels.import,
  archivedThreads: coreSettingsPanels.archivedThreads
}

export function prefetchSettingsPanel(tab: SettingsTab): void {
  void panelByTab[tab]?.prefetch().catch(() => undefined)
}
