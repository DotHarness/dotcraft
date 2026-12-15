import type { ReactNode } from 'react'
import { antennaNeckPath, BODY_PATH } from './rigGeometry.js'

export const materialBounds = { x: 0, y: 0, width: 1024, height: 1024 } as const

export function RigMaterialClip({ id }: { id: string }) {
  return <clipPath id={id} clipPathUnits="userSpaceOnUse">
    <path d={BODY_PATH} />
    <rect className="dca-part-arm-l-b" x="188" y="514" width="90" height="171" rx="45" />
    <rect className="dca-part-arm-r-b" x="746" y="514" width="90" height="171" rx="45" />
  </clipPath>
}

export function RigMaterial({ clipId, paintId, shadowId, surface, antenna }: {
  clipId: string; paintId: string; shadowId: string; surface?: ReactNode; antenna?: number
}) {
  return <g filter={`url(#${shadowId})`}>
    {antenna !== undefined && <path d={antennaNeckPath(antenna)} fill={`url(#${paintId})`} />}
    <g className="dca-part-material" clipPath={`url(#${clipId})`}>
      <rect {...materialBounds} fill={`url(#${paintId})`} />
      {surface && <g className="dca-part-surface">{surface}</g>}
    </g>
  </g>
}
