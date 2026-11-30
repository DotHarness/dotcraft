import type { DesktopPluginIconProps } from '@dotcraft/plugin'

import './board-icon.css'

export function BoardIcon({
  size = 24,
  strokeWidth = 2,
  ...props
}: DesktopPluginIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path className="ora-board-icon__column" d="M8 7v7" />
      <path className="ora-board-icon__column" d="M12 7v4" />
      <path className="ora-board-icon__column" d="M16 7v9" />
    </svg>
  )
}
