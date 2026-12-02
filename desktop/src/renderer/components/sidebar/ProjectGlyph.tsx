import { CircleDashed, Cloud, Folder, FolderOpen, Monitor, Server } from 'lucide-react'
import type { WorkspaceProjectSummary } from '../../../shared/workspaceProjects'
import { isRemoteProject, projectIdentity } from './projectThreads'
import { useProjectAppearance } from '../../stores/projectAppearanceStore'
import { ProjectMarkerIcon } from '../projects/ProjectMarker'
import styles from './ProjectGlyph.module.css'

export function ProjectGlyph({
  project,
  collapsed,
  cold
}: {
  project: WorkspaceProjectSummary
  collapsed: boolean
  cold: boolean
}): JSX.Element {
  const remote = isRemoteProject(project)
  const appearance = useProjectAppearance(remote ? null : projectIdentity(project))
  const ProjectIcon = remote
    ? (project.remote?.source === 'device'
      ? Monitor
      : project.remote?.source === 'servers' || project.remote?.source === 'ssh' ? Server : Cloud)
    : (collapsed ? Folder : FolderOpen)

  return (
    <span className={styles.glyph} data-cold={cold || undefined} data-marked={appearance && (appearance.color !== 'default' || appearance.marker.kind === 'emoji') ? '' : undefined}>
      {appearance
        ? <ProjectMarkerIcon appearance={appearance} open={!collapsed} />
        : <ProjectIcon size={15} strokeWidth={1.7} aria-hidden />}
      {cold ? (
        <CircleDashed size={9} strokeWidth={2.35} aria-hidden className={styles.coldBadge} />
      ) : project.state === 'error' ? (
        <span aria-hidden className={styles.statusBadge} />
      ) : null}
    </span>
  )
}
