import { useEffect, type JSX } from 'react'
import { AppWindow, Folder, FolderOpen } from 'lucide-react'
import {
  resolveEffectiveOpenTarget,
  type OpenTargetInfo,
  type OpenTargetLocation
} from '../../shared/openTargets'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { EditorGenericIcon, ExplorerIcon, TerminalIcon } from '../components/ui/AppIcons'
import type { ContextMenuEntry } from '../components/ui/ContextMenu'
import { useOpenTargetsStore, type OpenTargetsStatus } from '../stores/openTargetsStore'
import { addToast } from '../stores/toastStore'

type Translate = (key: string, vars?: Record<string, string | number>) => string

export const OPEN_TARGET_ICON_SIZE = 16

export function openTargetLabel(target: OpenTargetInfo, t: Translate): string {
  return target.labelKey ? t(target.labelKey) : target.label
}

export function renderOpenTargetIcon(target: OpenTargetInfo, size = OPEN_TARGET_ICON_SIZE): JSX.Element {
  if (target.iconDataUrl) {
    return (
      <img
        src={target.iconDataUrl}
        alt=""
        width={size}
        height={size}
        style={{ display: 'block', objectFit: 'contain', borderRadius: 2 }}
        draggable={false}
      />
    )
  }
  if (target.iconKey === 'fileManager') return <ExplorerIcon size={size} />
  if (target.iconKey === 'terminal') return <TerminalIcon size={size} />
  return <EditorGenericIcon size={size} />
}

export async function openPathInTarget(
  targetId: string,
  path: string,
  t: Translate,
  location?: OpenTargetLocation | null
): Promise<void> {
  try {
    await window.api.shell.openInTarget({
      targetId,
      path,
      ...(location ? { line: location.line, column: location.column } : {})
    })
  } catch {
    addToast(t('conversation.reference.openFailed'), 'warning')
  }
}

export interface OpenTargetsView {
  status: OpenTargetsStatus
  targets: OpenTargetInfo[]
  effective: OpenTargetInfo | undefined
  refresh: () => Promise<void>
}

export function useOpenTargets(projectRoot: string | null | undefined, enabled = true): OpenTargetsView {
  const status = useOpenTargetsStore((s) => s.status)
  const allTargets = useOpenTargetsStore((s) => s.targets)
  const preferences = useOpenTargetsStore((s) => s.preferences)
  const refresh = useOpenTargetsStore((s) => s.refresh)

  useEffect(() => {
    if (enabled) void refresh()
  }, [enabled, refresh])

  return {
    status,
    targets: allTargets.filter((target) => !target.hidden),
    effective: resolveEffectiveOpenTarget(allTargets, preferences, projectRoot),
    refresh
  }
}

export function openTargetStatusLabel(status: OpenTargetsStatus, t: Translate): string | null {
  if (status === 'ready') return null
  return status === 'error' ? t('openTargets.loadFailed') : t('openTargets.loading')
}

export function dedupeFolderPaths(paths: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const candidate of paths) {
    const trimmed = candidate?.trim()
    if (!trimmed) continue
    const key = normalizeWorkspaceProjectKey(trimmed)
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

export function resolveProjectOpenFolders({
  effectiveWorkspacePath,
  projectWorkspacePath,
  projects
}: {
  effectiveWorkspacePath: string
  projectWorkspacePath?: string | null
  projects: readonly WorkspaceProjectSummary[]
}): string[] {
  const lookupKey = normalizeWorkspaceProjectKey(projectWorkspacePath?.trim() || effectiveWorkspacePath)
  const project = lookupKey
    ? projects.find((candidate) => {
        if (candidate.kind === 'remote') return false
        return normalizeWorkspaceProjectKey(candidate.path) === lookupKey
          || normalizeWorkspaceProjectKey(candidate.primaryFolder ?? '') === lookupKey
      })
    : undefined
  if (project?.secondaryFolders && project.secondaryFolders.length > 0) {
    return dedupeFolderPaths([
      effectiveWorkspacePath || project.primaryFolder || project.path,
      ...project.secondaryFolders
    ])
  }
  return dedupeFolderPaths([effectiveWorkspacePath])
}

export function folderDisplayLabels(folders: readonly string[]): string[] {
  const splitPaths = folders.map((folder) => {
    const cleaned = folder.replace(/[\\/]+$/, '')
    const parts = cleaned.split(/[\\/]+/).filter(Boolean)
    return parts.length > 0 ? parts : [folder]
  })
  const depths = splitPaths.map(() => 1)
  const labelAt = (index: number): string => {
    const parts = splitPaths[index]
    const depth = Math.min(depths[index], parts.length)
    return parts.slice(-depth).join('/')
  }
  for (let pass = 0; pass < 8; pass += 1) {
    const groups = new Map<string, number[]>()
    for (let i = 0; i < folders.length; i += 1) {
      const label = labelAt(i)
      const list = groups.get(label)
      if (list) list.push(i)
      else groups.set(label, [i])
    }
    let changed = false
    for (const indices of groups.values()) {
      if (indices.length < 2) continue
      for (const index of indices) {
        if (depths[index] < splitPaths[index].length) {
          depths[index] += 1
          changed = true
        }
      }
    }
    if (!changed) break
  }
  return folders.map((_, index) => labelAt(index))
}

function buildFolderTargetRows(
  view: OpenTargetsView,
  folderPath: string,
  t: Translate,
  onPicked?: () => void
): ContextMenuEntry[] {
  const statusLabel = openTargetStatusLabel(view.status, t)
  if (statusLabel) {
    return [{ label: statusLabel, disabled: true, onClick: () => {} }]
  }
  if (view.targets.length === 0) {
    return [{ label: t('openTargets.noneFound'), disabled: true, onClick: () => {} }]
  }
  return view.targets.map((target): ContextMenuEntry => ({
    label: openTargetLabel(target, t),
    icon: renderOpenTargetIcon(target),
    onClick: () => {
      onPicked?.()
      useOpenTargetsStore.getState().remember(target.id, folderPath)
      void openPathInTarget(target.id, folderPath, t)
    }
  }))
}

export function buildOpenInSubmenu({
  view,
  projectRoot,
  projectRoots,
  onOpenInNewWindow,
  t,
  onPicked
}: {
  view: OpenTargetsView
  projectRoot: string
  projectRoots?: readonly string[]
  onOpenInNewWindow?: () => void
  t: Translate
  onPicked?: () => void
}): ContextMenuEntry {
  const folders = dedupeFolderPaths(projectRoots && projectRoots.length > 0 ? projectRoots : [projectRoot])
  const rows: ContextMenuEntry[] = []

  if (onOpenInNewWindow) {
    rows.push({
      label: t('openTargets.newWindow'),
      icon: <AppWindow size={14} aria-hidden />,
      onClick: () => {
        onPicked?.()
        onOpenInNewWindow()
      }
    })
    if (folders.length > 0) {
      rows.push({ type: 'separator' })
    }
  }

  if (folders.length === 1) {
    rows.push(...buildFolderTargetRows(view, folders[0], t, onPicked))
  } else if (folders.length > 1) {
    const labels = folderDisplayLabels(folders)
    folders.forEach((folderPath, index) => {
      rows.push({
        label: labels[index],
        icon: <Folder size={14} aria-hidden />,
        title: folderPath,
        onClick: () => {},
        submenu: buildFolderTargetRows(view, folderPath, t, onPicked)
      })
    })
  }

  return {
    label: t('openTargets.openIn'),
    icon: <FolderOpen size={14} aria-hidden />,
    onClick: () => {},
    submenu: rows
  }
}
