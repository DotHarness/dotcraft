import type { DesktopPluginIconProps } from '@dotcraft/plugin'
import type { ReactNode } from 'react'

import { SidebarNavIcon } from '../sidebar/SidebarNavIcon'

function SettingsNavIcon({ size = 16, children }: DesktopPluginIconProps & { children: ReactNode }): JSX.Element {
  return (
    <svg
      className="dotcraft-settings-nav-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export function GeneralIcon({ size }: DesktopPluginIconProps): JSX.Element {
  return <SidebarNavIcon name="settings" size={size} />
}

export function ImportIcon({ size }: DesktopPluginIconProps): JSX.Element {
  return (
    <SettingsNavIcon size={size}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <g className="dotcraft-settings-nav-icon__arrow">
        <path d="M12 15V3" />
        <path d="m7 10 5 5 5-5" />
      </g>
    </SettingsNavIcon>
  )
}

const PAINTS = [
  { cx: 6.5, cy: 12.5 },
  { cx: 8.5, cy: 7.5 },
  { cx: 13.5, cy: 6.5 },
  { cx: 17.5, cy: 10.5 }
]

export function AppearanceIcon({ size }: DesktopPluginIconProps): JSX.Element {
  return (
    <SettingsNavIcon size={size}>
      <path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z" />
      {PAINTS.map(({ cx, cy }) => (
        <circle key={cx} className="dotcraft-settings-nav-icon__paint" cx={cx} cy={cy} r=".5" fill="currentColor" />
      ))}
    </SettingsNavIcon>
  )
}

// Each moving segment overlaps a fixed one, so the row stays unbroken while its handle travels.
const SLIDER_ROWS = [
  { fixed: 'M3 5h4M15 5h6', moving: 'M6 5h4M14 3v4M14 5h4' },
  { fixed: 'M3 12h5M18 12h3', moving: 'M4 12h4M8 10v4M12 12h6' },
  { fixed: 'M3 19h6M17 19h4', moving: 'M8 19h4M16 17v4M16 19h4' }
]

export function PersonalizationIcon({ size }: DesktopPluginIconProps): JSX.Element {
  return (
    <SettingsNavIcon size={size}>
      <path
        className="dotcraft-settings-nav-icon__at-rest"
        d="M10 5H3M12 19H3M14 3v4M16 17v4M21 12h-9M21 19h-5M21 5h-7M8 10v4M8 12H3"
      />
      <g className="dotcraft-settings-nav-icon__in-motion">
        {SLIDER_ROWS.map(({ fixed, moving }) => (
          <g key={fixed}>
            <path d={fixed} />
            <path className="dotcraft-settings-nav-icon__handle" d={moving} />
          </g>
        ))}
      </g>
    </SettingsNavIcon>
  )
}

const TOES = [
  { cx: 3.75, cy: 11.25, rx: 1.9, ry: 2.4, tilt: -25 },
  { cx: 8.6, cy: 5.25, rx: 2, ry: 2.7, tilt: -8 },
  { cx: 15.4, cy: 5.25, rx: 2, ry: 2.7, tilt: 8 },
  { cx: 20.25, cy: 11.25, rx: 1.9, ry: 2.4, tilt: 25 }
]

export function PetIcon({ size }: DesktopPluginIconProps): JSX.Element {
  return (
    <SettingsNavIcon size={size}>
      {TOES.map(({ cx, cy, rx, ry, tilt }) => (
        <g key={cx} className="dotcraft-settings-nav-icon__toe">
          <ellipse cx={cx} cy={cy} rx={rx} ry={ry} transform={`rotate(${tilt} ${cx} ${cy})`} fill="currentColor" stroke="none" />
        </g>
      ))}
      <path d="M12 12c3.2 0 6 3.2 6 6 0 1.8-1.3 3-3 3-1.2 0-1.9-.5-3-.5s-1.8.5-3 .5c-1.7 0-3-1.2-3-3 0-2.8 2.8-6 6-6Z" />
    </SettingsNavIcon>
  )
}

export function HooksIcon({ size }: DesktopPluginIconProps): JSX.Element {
  return (
    <SettingsNavIcon size={size}>
      <g className="dotcraft-settings-nav-icon__anchor">
        <path d="M12 6v16" />
        <path d="m19 13 2-1a9 9 0 0 1-18 0l2 1" />
        <path d="M9 11h6" />
        <circle cx="12" cy="4" r="2" />
      </g>
    </SettingsNavIcon>
  )
}
