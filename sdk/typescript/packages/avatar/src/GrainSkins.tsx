import { useId, useSyncExternalStore, type ReactNode } from 'react'
import { paintMaterials } from './paintMaterials.js'
import { BODY_PATH } from './rigGeometry.js'

type Light = [cx: number, cy: number, r: number, color: string]
type GrainSkinId = 'afterglow' | 'blue-hour'

export const GRAIN_MARK = '#fffdf8'
const RIG_SCALE = 1.3

const grainLights: Record<GrainSkinId, Light[]> = {
  afterglow: [
    [150, 560, 380, '#1487dc'], [230, 900, 330, '#27b0f2'], [330, 370, 230, '#1a73c4'], [512, 150, 190, '#e0217c'],
    [740, 360, 300, '#e3247f'], [890, 600, 280, '#f2495c'], [800, 900, 290, '#ffc43a'], [530, 930, 170, '#c77fd0'],
  ],
  'blue-hour': [
    [150, 560, 380, '#2f5cf0'], [230, 900, 330, '#4f9bff'], [330, 370, 230, '#2f52d8'], [512, 150, 190, '#8f7bf8'],
    [740, 360, 300, '#7a62f2'], [890, 600, 280, '#a78bfa'], [800, 900, 290, '#ffc72e'], [530, 930, 170, '#7f8cff'],
  ],
}
export function isGrainSkin(id: string): id is GrainSkinId { return id in grainLights }

const grainIds = (uid: string) => ({ field: `dca-grain-field-${uid}`, figure: `dca-grain-figure-${uid}`, screen: `dca-grain-screen-${uid}`, glow: `dca-grain-glow-${uid}` })

export interface GrainFigure {
  core: string
  field: string
  figureFilter?: string
  screenFilter?: string
  glowFilter?: string
  defs: ReactNode
}

export function grainFigure(id: GrainSkinId, size: number, uid: string, compact: boolean): GrainFigure {
  const ids = grainIds(uid)
  const filter = (name: string) => compact ? undefined : `url(#${name})`
  return {
    core: paintMaterials[id].shadow,
    field: `url(#${ids.field})`,
    figureFilter: filter(ids.figure), screenFilter: filter(ids.screen), glowFilter: filter(ids.glow),
    defs: <><GrainField id={id} uid={uid} />{!compact && <GrainFilters uid={uid} pixelsPerUnit={size * RIG_SCALE / 1024} />}</>,
  }
}

function GrainField({ id, uid }: { id: GrainSkinId; uid: string }) {
  const { shadow, accent } = paintMaterials[id]
  const bounds = { x: -200, y: -200, width: 1424, height: 1424 }
  return <pattern id={grainIds(uid).field} patternUnits="userSpaceOnUse" {...bounds} viewBox="-200 -200 1424 1424">
    <rect {...bounds} fill={shadow} />
    {grainLights[id].map(([cx, cy, r, color], i) => <g key={i} className="dca-fx-grain-light" style={{ animationDelay: `${(i * .09).toFixed(2)}s` }}>
      <radialGradient id={`dca-grain-light-${uid}-${i}`}><stop offset=".3" stopColor={color} /><stop offset="1" stopColor={color} stopOpacity="0" /></radialGradient>
      <circle cx={cx} cy={cy} r={r} fill={`url(#dca-grain-light-${uid}-${i})`} />
    </g>)}
    <rect className="dca-fx dca-skin-energy" {...bounds} fill={accent} opacity="0" />
  </pattern>
}

const subscribeToResize = (notify: () => void) => { window.addEventListener('resize', notify); return () => window.removeEventListener('resize', notify) }
const useDevicePixelRatio = () => useSyncExternalStore(subscribeToResize, () => window.devicePixelRatio, () => 1)

function GrainFilters({ uid, pixelsPerUnit }: { uid: string; pixelsPerUnit: number }) {
  const ids = grainIds(uid)
  // Tied to screen pixels: a fixed frequency aliases into streaks that look like fur at small sizes.
  const density = pixelsPerUnit * useDevicePixelRatio()
  const grain = `${(density * .67).toFixed(4)} ${(density * .73).toFixed(4)}`
  return <>
    <Spray id={ids.figure} blur={15} gain={1.3} lift={-.16} seed={7} grain={grain} margin={9} speckled />
    <Spray id={ids.screen} blur={24} gain={1.15} lift={-.05} seed={11} grain={grain} margin={25} />
    <filter id={ids.glow} x="-40%" y="-40%" width="180%" height="180%" colorInterpolationFilters="sRGB">
      <feGaussianBlur in="SourceGraphic" stdDeviation="16" result="halo" />
      <feGaussianBlur in="SourceGraphic" stdDeviation="3" result="core" />
      <feMerge><feMergeNode in="halo" /><feMergeNode in="core" /></feMerge>
    </filter>
  </>
}

function Spray({ id, blur, gain, lift, seed, grain, margin, speckled = false }: { id: string; blur: number; gain: number; lift: number; seed: number; grain: string; margin: number; speckled?: boolean }) {
  return <filter id={id} x={`-${margin}%`} y={`-${margin}%`} width={`${100 + margin * 2}%`} height={`${100 + margin * 2}%`} colorInterpolationFilters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency={grain} numOctaves={3} seed={seed} result="raw" />
    <feColorMatrix in="raw" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 2 0 0 -.5" result="noise" />
    <feGaussianBlur in="SourceAlpha" stdDeviation={blur} result="soft" />
    <feComponentTransfer in="soft" result="fade"><feFuncA type="linear" slope={gain} intercept={lift} /></feComponentTransfer>
    <feComposite in="fade" in2="noise" operator="arithmetic" k2={1} k3={1} k4={-1} result="dots" />
    <feComponentTransfer in="dots" result="spray"><feFuncA type="linear" slope={2.4} /></feComponentTransfer>
    <feComponentTransfer in="soft" result="solid"><feFuncA type="linear" slope={5} intercept={-3.9} /></feComponentTransfer>
    <feMerge result="edge"><feMergeNode in="spray" /><feMergeNode in="solid" /></feMerge>
    <feMorphology in="SourceGraphic" operator="dilate" radius={30} result="wide" />
    {speckled && <>
      <feGaussianBlur in="wide" stdDeviation={8} result="paint" />
      <feColorMatrix in="raw" values="0 1.3 0 0 -.15  0 1.3 0 0 -.15  0 1.3 0 0 -.15  0 0 0 0 1" result="speckle" />
      <feBlend in="speckle" in2="paint" mode="soft-light" result="grained" />
    </>}
    <feComposite in={speckled ? 'grained' : 'wide'} in2="edge" operator="in" />
  </filter>
}

export function GrainSpecimen({ id, pixelsPerUnit }: { id: GrainSkinId; pixelsPerUnit: number }) {
  const uid = useId().replace(/:/g, '')
  const ids = grainIds(uid)
  return <g data-skin={id}>
    <defs><GrainField id={id} uid={uid} /><GrainFilters uid={uid} pixelsPerUnit={pixelsPerUnit} /></defs>
    <path d={BODY_PATH} fill={`url(#${ids.field})`} filter={`url(#${ids.figure})`} />
  </g>
}
