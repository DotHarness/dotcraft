import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import { ProjectMarkerIcon } from '../projects/ProjectMarker'
import { ConductorIcon } from './ConductorIcon'

export function SpaceMarker({ record, size = 16 }: { record: Pick<OwnedThreadRecord, 'scope'>; size?: number }): JSX.Element {
  const appearance = record.scope?.appearance
  return appearance
    ? <ProjectMarkerIcon appearance={appearance} size={size} strokeWidth={1.8} />
    : <ConductorIcon size={size} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
}
