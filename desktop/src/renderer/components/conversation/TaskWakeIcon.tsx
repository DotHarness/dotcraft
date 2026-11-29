import { Cog } from 'lucide-react'
import type { DesktopPluginBackgroundTaskPresenter } from '@dotcraft/plugin'
import { customBackgroundTaskKind } from '../../utils/visibleUserMessage'
import { useDesktopPluginBackgroundTaskPresenterId } from '../../plugins/desktopPluginBackgroundTasks'
import { DesktopPluginContributionBoundary } from '../desktopPlugins/DesktopPluginContributionBoundary'
import { taskWakeIcon } from './taskWakeDisplay'
import type { TaskWakeKind } from './turnActivityModel'

interface TaskWakeIconProps {
  kind: TaskWakeKind
  presenter?: DesktopPluginBackgroundTaskPresenter
  size: number
  strokeWidth: number
}

export function TaskWakeIcon({ kind, presenter, size, strokeWidth }: TaskWakeIconProps): JSX.Element {
  const Icon = taskWakeIcon(kind, presenter)
  const customKind = customBackgroundTaskKind(kind)
  const registrationId = useDesktopPluginBackgroundTaskPresenterId(customKind)
  const fallback = <Cog size={size} strokeWidth={strokeWidth} aria-hidden />
  if (!customKind || !presenter?.icon) {
    return <Icon size={size} strokeWidth={strokeWidth} aria-hidden />
  }
  return (
    <DesktopPluginContributionBoundary
      key={registrationId ?? customKind}
      identity={`backgroundTask/${customKind}`}
      fallback={fallback}
    >
      <Icon size={size} strokeWidth={strokeWidth} aria-hidden />
    </DesktopPluginContributionBoundary>
  )
}
