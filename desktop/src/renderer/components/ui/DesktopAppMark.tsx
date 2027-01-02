import type { JSX } from 'react'
import { useDesktopAppIcon } from '../../utils/desktopAppIcon'
import { DesktopIcon } from './AppIcons'
import { IdentityMark } from './IdentityMark'

export function DesktopAppMark({ appId, size }: { appId: string; size: number }): JSX.Element {
  const icon = useDesktopAppIcon(appId)
  return <IdentityMark role="compact" size={size} src={icon} fallback={<DesktopIcon size={Math.round(size * 0.58)} />} />
}
