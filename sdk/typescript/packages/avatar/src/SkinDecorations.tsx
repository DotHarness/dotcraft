import type { CSSProperties, ReactNode } from 'react'
import type { SkinId } from './items.js'
import type { BodyPaint } from './MascotRig.js'
import { Glow, SoftLight, origin, useClipId } from './DecorationShapes.js'
import { isPaintSkin, paintMaterials, type PaintSkinId } from './paintMaterials.js'
import { materialBounds } from './RigMaterial.js'
import { isGrainSkin } from './GrainSkins.js'
import { isFigureSkin, type FigureSkinId } from './FigureSkins.js'
import { CostumeSkinOverlay, CostumeSkinPaintSurface, costumeSkinPaint } from './CostumeDecorations.js'
import { CyberpunkSkinPaintSurface, cyberpunkSkinPaint } from './series/CyberpunkDecorations.js'
import { ArcaneSkinOverlay, ArcaneSkinPaintSurface, arcaneSkinPaint } from './series/ArcaneDecorations.js'
import { SteampunkSkinOverlay, SteampunkSkinPaintSurface, steampunkSkinPaint } from './series/SteampunkDecorations.js'
import { InkSkinPaintSurface, inkSkinPaint } from './series/InkDecorations.js'
import { PolarSkinOverlay, PolarSkinPaintSurface, polarSkinPaint } from './series/PolarDecorations.js'
import { OrigamiSkinPaintSurface, origamiSkinPaint } from './series/OrigamiDecorations.js'

const star4 = (r: number) => `M0 ${-r}l${r * .28} ${r * .72}l${r * .72} ${r * .28}l${-r * .72} ${r * .28}l${-r * .28} ${r * .72}l${-r * .28} ${-r * .72}l${-r * .72} ${-r * .28}l${r * .72} ${-r * .28}Z`
const ray = (deg: number, spread: number) => {
  const at = (a: number) => `${(512 + 640 * Math.cos(a * Math.PI / 180)).toFixed(0)} ${(621 + 640 * Math.sin(a * Math.PI / 180)).toFixed(0)}`
  return `M512 621L${at(deg - spread / 2)}L${at(deg + spread / 2)}Z`
}

export function SkinOverlay({ id }: { id: SkinId }) {
  switch (id) {
    case 'stripes': return <g fill="#fff" opacity=".34" data-skin-overlay={id}>
      {[60, 250, 440, 630].map(x => <path key={x} d={`M${x} 834 L${x + 220} 408 h80 L${x + 80} 834Z`} />)}
    </g>
    case 'split': return <rect x="512" width="512" height="1024" fill="#fff" opacity=".34" data-skin-overlay={id} />
    case 'hoops': return <g fill="#fff" opacity=".34" data-skin-overlay={id}>{[408, 558, 708].map(y => <rect key={y} y={y} width="1024" height="56" />)}</g>
    case 'sunburst': return <g fill="#fff" opacity=".3" data-skin-overlay={id}>{Array.from({ length: 12 }, (_, index) => <path key={index} d={ray(index * 30, 15)} />)}</g>
    case 'dipped': return <rect y="600" width="1024" height="424" fill="var(--dca-part-shadow-color, #0b1020)" opacity=".4" data-skin-overlay={id} />
    case 'pinwheel': return <g fill="#fff" opacity=".3" data-skin-overlay={id}>
      <g className="dca-fx-pinwheel" style={{ transformOrigin: '512px 621px' }}>{[45, 135, 225, 315].map(deg => <path key={deg} d={ray(deg, 45)} />)}</g>
    </g>
    case 'quartered': return <path d="M512 0H1024V600H512ZM0 600H512V1024H0Z" fill="#fff" opacity=".34" data-skin-overlay={id} />
    case 'bowtie': return <path d={`${ray(0, 90)}${ray(180, 90)}`} fill="#fff" opacity=".34" data-skin-overlay={id} />
    // Each ring is 1.793x the one inside it, the end scale of dca-fx-sonar, so the loop hands every ring to the next.
    case 'sonar': return <g fill="none" stroke="#fff" opacity=".34" data-skin-overlay={id}>
      <g className="dca-fx-sonar" style={{ transformOrigin: '512px 621px' }}>
        {[[98, 28], [175.5, 51], [314.5, 91]].map(([r, width]) => <circle key={r} cx="512" cy="621" r={r} strokeWidth={width} />)}
      </g>
    </g>
    case 'tide': return <path className="dca-fx-tide" d={`M-17 630q50-100 100 0${'t100 0'.repeat(10)}V1400H-17Z`} fill="var(--dca-part-shadow-color, #0b1020)" opacity=".4" data-skin-overlay={id} />
    default: return <><CostumeSkinOverlay id={id} /><ArcaneSkinOverlay id={id} /><SteampunkSkinOverlay id={id} /><PolarSkinOverlay id={id} /></>
  }
}

const sheen = <g className="dca-fx dca-fx-sheen" fill="#fff">
  <path d="M120 834 L420 408 h58 L178 834Z" opacity=".38" />
  <path d="M200 834 L500 408 h22 L222 834Z" opacity=".55" />
</g>
const stars = <g fill="#fff">{[[372, 432], [556, 432], [740, 438], [758, 530], [762, 650], [400, 812], [624, 812], [268, 760]].map(([cx, cy], index) => <path key={`${cx}-${cy}`} className="dca-fx dca-fx-node" d={star4(index % 2 ? 10 : 15)} transform={`translate(${cx} ${cy})`} style={{ animationDelay: `${(index * .43) % 1.8}s` }} />)}</g>
const scanline = <g className="dca-fx dca-fx-scanline" fill="#7dff8a">
  <rect y="250" width="1024" height="110" opacity=".14" />
  <rect y="320" width="1024" height="40" opacity=".6" />
</g>
const effects: Partial<Record<PaintSkinId, ReactNode>> = { chrome: sheen, holographic: sheen, gold: sheen, candy: sheen, galaxy: stars, terminal: scanline, thermal: <ThermalSurface />, prism: <PrismSurface />, void: <VoidSurface />, 'rain-jacket': <CyberpunkSkinPaintSurface id="rain-jacket" />, 'moonsilver-mail': <ArcaneSkinPaintSurface id="moonsilver-mail" />, 'brass-plating': <SteampunkSkinPaintSurface id="brass-plating" />, porcelain: <InkSkinPaintSurface id="porcelain" />, 'ink-wash': <InkSkinPaintSurface id="ink-wash" />, glacier: <PolarSkinPaintSurface id="glacier" />, 'folded-paper': <OrigamiSkinPaintSurface id="folded-paper" />, bellows: <OrigamiSkinPaintSurface id="bellows" /> }

const sweep = (skin: string, stops: ReactNode) => (id: string) => <linearGradient id={id} className={`dca-skin-paint dca-skin-${skin}`} x1="279" y1="766" x2="736" y2="334" gradientUnits="userSpaceOnUse">{stops}</linearGradient>
const gradients: Record<Exclude<PaintSkinId, 'plush-fleece' | 'rain-jacket' | 'moonsilver-mail' | 'brass-plating' | 'porcelain' | 'ink-wash' | 'glacier' | 'folded-paper' | 'bellows' | 'afterglow' | 'blue-hour' | FigureSkinId>, (id: string) => ReactNode> = {
  chrome: sweep('chrome', <>
    <stop offset="0" stopColor="#3c4658" /><stop offset=".36" stopColor="#9aa6b8" /><stop offset=".5" stopColor="#f4f7fb" />
    <stop offset=".54" stopColor="#6b7688" /><stop offset=".8" stopColor="#c3ccd8" /><stop offset="1" stopColor="#ffffff" />
  </>),
  holographic: sweep('holo', <>
    <stop offset="0" stopColor="#ff8ad4" /><stop offset=".25" stopColor="#ffd28a" /><stop offset=".5" stopColor="#c9ff8a" />
    <stop offset=".75" stopColor="#8ad8ff" /><stop offset="1" stopColor="#c98aff" />
  </>),
  gold: sweep('gold', <>
    <stop offset="0" stopColor="#b8862c" /><stop offset=".4" stopColor="#f6d365" /><stop offset=".52" stopColor="#fff3c4" />
    <stop offset=".64" stopColor="#d9a53a" /><stop offset="1" stopColor="#ffe9a8" />
  </>),
  lava: sweep('lava', <>
    <stop offset="0" stopColor="#4a1208" /><stop offset=".3" stopColor="#e8451f" /><stop offset=".55" stopColor="#ffb347" />
    <stop offset=".8" stopColor="#e8451f" /><stop offset="1" stopColor="#7a1f0e" />
  </>),
  galaxy: sweep('galaxy', <>
    <stop offset="0" stopColor="#1b1040" /><stop offset=".3" stopColor="#4c1d95" /><stop offset=".55" stopColor="#2563eb" />
    <stop offset=".8" stopColor="#0b3d62" /><stop offset="1" stopColor="#7c3aed" />
  </>),
  bumblebee: id => <linearGradient id={id} className="dca-skin-paint dca-skin-bumblebee" x1="279" y1="766" x2="431" y2="622" gradientUnits="userSpaceOnUse" spreadMethod="repeat">
    <stop offset="0" stopColor="#f6c343" /><stop offset=".5" stopColor="#f6c343" /><stop offset=".5" stopColor="#2b2f3a" /><stop offset="1" stopColor="#2b2f3a" />
  </linearGradient>,
  aurora: sweep('aurora', <>
    <stop offset="0" stopColor="#0a1f33" /><stop offset=".3" stopColor="#1fbf8f" /><stop offset=".55" stopColor="#5eead4" />
    <stop offset=".8" stopColor="#7c6cf0" /><stop offset="1" stopColor="#122046" />
  </>),
  terminal: sweep('terminal', <>
    <stop offset="0" stopColor="#0b0f14" /><stop offset=".55" stopColor="#111a22" /><stop offset="1" stopColor="#1b2a2a" />
  </>),
  patina: sweep('patina', <>
    <stop offset="0" stopColor="#2a8a78" /><stop offset=".38" stopColor="#58b39a" /><stop offset=".5" stopColor="#b8733f" />
    <stop offset=".78" stopColor="#d98e52" /><stop offset="1" stopColor="#f2b27a" />
  </>),
  thermal: id => <radialGradient id={id} className="dca-skin-paint dca-skin-thermal" cx="512" cy="680" r="420" gradientUnits="userSpaceOnUse">
    <stop offset="0" stopColor="#ffd23f" /><stop offset=".28" stopColor="#ff7a1f" />
    <stop offset=".52" stopColor="#c02a6b" /><stop offset=".78" stopColor="#5b1fa8" /><stop offset="1" stopColor="#1a0b5e" />
  </radialGradient>,
  candy: sweep('candy', <>
    <stop offset="0" stopColor="#2a0309" /><stop offset=".3" stopColor="#7d0a1c" /><stop offset=".55" stopColor="#c8102e" />
    <stop offset=".8" stopColor="#ff4d63" /><stop offset="1" stopColor="#a30c24" />
  </>),
  racer: id => <linearGradient id={id} className="dca-skin-paint dca-skin-racer" x1="0" y1="408" x2="0" y2="834" gradientUnits="userSpaceOnUse">
    <stop offset="0" stopColor="#7cbbe3" /><stop offset=".45" stopColor="#66a9d8" /><stop offset=".45" stopColor="#f28a1c" />
    <stop offset=".73" stopColor="#f28a1c" /><stop offset=".73" stopColor="#5a9fd0" /><stop offset="1" stopColor="#4f94c6" />
  </linearGradient>,
  prism: sweep('prism', <>
    <stop offset="0" stopColor="#4a55b4" /><stop offset=".5" stopColor="#7f9cf0" /><stop offset="1" stopColor="#a58cf0" />
  </>),
  void: id => <radialGradient id={id} className="dca-skin-paint dca-skin-void" cx="512" cy="621" r="345" gradientUnits="userSpaceOnUse">
    <stop offset="0" stopColor="#030206" /><stop offset=".6" stopColor="#08050f" />
    <stop offset=".85" stopColor="#1d0d42" /><stop offset="1" stopColor="#3b1a86" />
  </radialGradient>,
}
export function skinPaint(id: SkinId): BodyPaint | undefined {
  if (id === 'plush-fleece') return costumeSkinPaint(id)
  if (id === 'rain-jacket') return cyberpunkSkinPaint(id)
  if (id === 'moonsilver-mail') return arcaneSkinPaint(id)
  if (id === 'brass-plating') return steampunkSkinPaint(id)
  if (id === 'porcelain' || id === 'ink-wash') return inkSkinPaint(id)
  if (id === 'glacier') return polarSkinPaint(id)
  if (id === 'folded-paper' || id === 'bellows') return origamiSkinPaint(id)
  if (isGrainSkin(id) || isFigureSkin(id)) return undefined
  return isPaintSkin(id) ? { render: gradients[id], shadow: paintMaterials[id].shadow } : undefined
}
export function SkinPaintSurface({ id }: { id: SkinId }) {
  if (id === 'plush-fleece') return <CostumeSkinPaintSurface id={id} />
  if (!isPaintSkin(id)) return null
  return <g data-skin-overlay={id}>
    {effects[id]}
    <rect className="dca-fx dca-skin-energy" {...materialBounds} fill={paintMaterials[id].accent} opacity="0" />
  </g>
}
const delay = (seconds: number): CSSProperties => ({ animationDelay: `${seconds}s` })
const vars = (values: Record<string, string | number>, extra?: CSSProperties) => ({ ...values, ...extra }) as CSSProperties

const isotherm = (r: number) => `M${512 - r} 621c0-${r * .62} ${r * .44}-${r * .98} ${r}-${r}s${r} ${r * .4} ${r} ${r}-${r * .5} ${r * .94}-${r} ${r * .96}-${r}-${r * .4}-${r}-${r * .96}Z`

function ThermalSurface() {
  return <>
    <Glow blur={34}>
      <ellipse className="dca-fx-heat-blob" cx="330" cy="740" rx="110" ry="90" fill="#ffb020" opacity=".75" style={vars({ '--dca-fx-dx': '60px', '--dca-fx-dy': '-40px' })} />
      <ellipse className="dca-fx-heat-blob" cx="720" cy="470" rx="120" ry="80" fill="#ff5a1f" opacity=".7" style={vars({ '--dca-fx-dx': '-70px', '--dca-fx-dy': '50px' }, delay(-3))} />
      <ellipse className="dca-fx-heat-blob" cx="220" cy="560" rx="70" ry="110" fill="#ffd23f" opacity=".6" style={vars({ '--dca-fx-dx': '20px', '--dca-fx-dy': '60px' }, delay(-5))} />
    </Glow>
    <g className="dca-fx-iso" fill="none" stroke="#fff" strokeWidth="5" style={origin(512, 621)}>
      {[160, 230, 300, 370].map((r, k) => <path key={r} d={isotherm(r)} opacity={.26 - k * .04} />)}
    </g>
    <g className="dca-fx dca-fx-heat-surge">
      <rect x="0" y="0" width="1024" height="140" fill="#fff3b0" opacity=".55" />
      <rect x="0" y="40" width="1024" height="40" fill="#ffffff" opacity=".7" />
    </g>
    <g className="dca-fx dca-fx-heat-hud" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" style={origin(728, 438)}>
      <path d="M708 422v-10h10M738 412h10v10M748 454v10h-10M718 464h-10v-10" />
      <circle cx="728" cy="438" r="5" fill="#fff" />
    </g>
  </>
}

const orbitLights: [number, string, number, number][] = [[64, '#7a2fe0', 200, .8], [32, '#ff5a3a', 180, .8], [0, '#ffb04a', 190, 1], [-4, '#fff1d0', 96, 1]]

function VoidSurface() {
  const burst = useClipId()
  return <>
    <defs><radialGradient id={burst}><stop offset=".45" stopColor="#ffe3ae" /><stop offset=".68" stopColor="#ff9a3d" /><stop offset=".86" stopColor="#a03cff" stopOpacity=".9" /><stop offset="1" stopColor="#7a2fe0" stopOpacity="0" /></radialGradient></defs>
    <g transform="translate(512 621) scale(1 .8) translate(-512 -621)"><g className="dca-fx-void-light" style={origin(512, 621)}><g className="dca-fx-void-spin" style={origin(512, 621)}>
      {orbitLights.map(([lag, color, r, opacity]) => <g key={color} transform={`rotate(${-34 - lag} 512 621)`} opacity={opacity}><SoftLight cx={772} cy={621} r={r} color={color} /></g>)}
    </g></g></g>
    <circle className="dca-fx dca-fx-void-burst" cx="512" cy="621" r="460" fill={`url(#${burst})`} style={origin(512, 621)} />
  </>
}

const facets: [string, string][] = [
  ['M160 380H400L300 500 160 540Z', '#5f7fe0'], ['M400 380H560L470 480 300 500Z', '#86a8f2'], ['M560 380H700L640 484 470 480Z', '#6a6fd8'], ['M700 380H880V520L720 500 640 484Z', '#a58cf0'],
  ['M160 540 300 500 290 622 160 640Z', '#7f9cf0'], ['M160 640 290 622 300 740 160 730Z', '#4a55b4'], ['M880 520 720 500 734 610 880 620Z', '#7a62cc'], ['M880 620 734 610 720 745 880 740Z', '#b3a2f7'],
  ['M160 730 300 740 410 860H160Z', '#7280dc'], ['M300 740 480 764 560 860H410Z', '#4d58b8'], ['M480 764 640 760 680 860H560Z', '#8f9ff0'], ['M640 760 720 745 880 740V860H680Z', '#6355b8'],
]
const spectrum = ['#ff4f6a', '#ff9a3a', '#ffe04f', '#4fdc84', '#45b4ff', '#a066ff']
const prismRay = (i: number) => {
  const at = (k: number) => { const a = (-42 + k * 14) * Math.PI / 180; return `${(250 + 900 * Math.cos(a)).toFixed(0)} ${(621 + 900 * Math.sin(a)).toFixed(0)}` }
  return `M250 621L${at(i)}L${at(i + 1)}Z`
}
const glintOrder = [1, 2, 3, 4, 0, 11, 5, 6, 10, 9, 8, 7]

function PrismSurface() {
  return <>
    {facets.map(([d, fill], i) => <g key={d}>
      <path d={d} fill={fill} stroke="#d5dcff" strokeWidth="5" strokeLinejoin="round" />
      <path className="dca-fx dca-fx-prism-glint" d={d} fill="#f4f6ff" style={{ animationDelay: `${(glintOrder[i] * .3).toFixed(1)}s` }} />
    </g>)}
    <g className="dca-fx dca-fx-prism-fan">{spectrum.map((fill, i) => <path key={fill} className="dca-fx-prism-ray" d={prismRay(i)} fill={fill} style={{ animationDelay: `${(i * .05).toFixed(2)}s` }} />)}</g>
    <g className="dca-fx dca-fx-prism-beam"><path d="M150 588H330V654H150Z" fill="#dfe6ff" opacity=".7" /><path d="M150 604H330V638H150Z" fill="#fff" /></g>
  </>
}
