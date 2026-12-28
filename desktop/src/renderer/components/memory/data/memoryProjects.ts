import { useMemo } from 'react'
import type { useT } from '../../../contexts/LocaleContext'
import { useConnectionStore } from '../../../stores/connectionStore'
import { workspaceResourceKey, type WorkspaceResourceScope } from '../../../stores/workspaceResourceScope'
import { useWorkspaceProjectsStore } from '../../../stores/workspaceProjectsStore'
import type { WorkspaceProjectSummary } from '../../../../shared/workspaceProjects'
import { projectIdentity, projectLabel, useWorkspaceProjectChoices } from '../../conversation/workspaceProjectMenu'
import { useSettingsResourceScope } from '../../settings/useSettingsProviderResources'

export interface MemoryProject {
  key: string
  summary: WorkspaceProjectSummary
  foreground: boolean
  computer: string
  /** Projects on one computer share its personal store, so only one of them reads it. */
  readsPersonal: boolean
  dreams: boolean
  scope: WorkspaceResourceScope
}

export const THIS_COMPUTER = 'local'

interface Foreground {
  scope: WorkspaceResourceScope | null
  capabilities: Record<string, unknown> | null
}

function computerOf({ kind, remote, projectId }: WorkspaceProjectSummary): string {
  return kind === 'remote' ? `remote:${remote?.hostId ?? projectId}` : THIS_COMPUTER
}

function connectedScope(project: WorkspaceProjectSummary): WorkspaceResourceScope | null {
  const { connectionKey, connectionId, loaded, state } = project
  return loaded && state === 'secondary' && connectionKey && connectionId
    ? { projectKey: projectIdentity(project), connectionKey, connectionId }
    : null
}

export function memoryProjects(summaries: readonly WorkspaceProjectSummary[], foreground: Foreground): MemoryProject[] {
  const projects: MemoryProject[] = []
  for (const summary of summaries) {
    const isForeground = summary.state === 'foreground'
    const scope = isForeground ? foreground.scope : connectedScope(summary)
    const capabilities = isForeground ? foreground.capabilities : summary.capabilities
    if (!scope || capabilities?.memoryManagement !== true) continue
    projects.push({
      key: projectIdentity(summary),
      summary,
      foreground: isForeground,
      computer: computerOf(summary),
      readsPersonal: false,
      dreams: capabilities.dreams === true,
      scope
    })
  }
  const readers = new Map<string, MemoryProject>()
  for (const project of projects) {
    if (project.foreground || !readers.has(project.computer)) readers.set(project.computer, project)
  }
  for (const reader of readers.values()) reader.readsPersonal = true
  return projects
}

export function useMemoryProjects(): MemoryProject[] {
  const scope = useSettingsResourceScope(true)
  const capabilities = useConnectionStore((state) => state.capabilities) as Record<string, unknown> | null
  const workspacePath = useWorkspaceProjectsStore((state) => state.foregroundWorkspacePath) || scope?.projectKey || ''
  const { projects, chat } = useWorkspaceProjectChoices(workspacePath)
  return useMemo(
    () => memoryProjects(chat ? [...projects, chat] : projects, { scope, capabilities }),
    [projects, chat, scope, capabilities]
  )
}

export function connectionSignature({ scope, foreground, readsPersonal, dreams }: MemoryProject): string {
  return JSON.stringify([workspaceResourceKey(scope), foreground, readsPersonal, dreams])
}

export function memoryProjectLabel(summary: WorkspaceProjectSummary, t: ReturnType<typeof useT>): string {
  return summary.kind === 'chat' ? t('chatsRail.title') : projectLabel(summary)
}
