import type { CSSProperties } from 'react'
import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import { ProjectMarkerIcon, projectColorValue } from '../projects/ProjectMarker'
import { ConductorIcon } from './ConductorIcon'

/** Tints the person's message bubbles with the space's color. */
export function spaceTintStyle(record: OwnedThreadRecord | null): CSSProperties | undefined {
  const color = record?.scope?.appearance && projectColorValue(record.scope.appearance.color)
  return color ? { '--user-message-bg': `color-mix(in oklab, ${color} 10%, transparent)` } as CSSProperties : undefined
}

export function SpaceMarker({ record, size = 16 }: { record: Pick<OwnedThreadRecord, 'scope'>; size?: number }): JSX.Element {
  const appearance = record.scope?.appearance
  return appearance
    ? <ProjectMarkerIcon appearance={appearance} size={size} strokeWidth={1.8} />
    : <ConductorIcon size={size} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
}
