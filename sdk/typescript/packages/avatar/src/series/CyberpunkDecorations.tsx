import { useId, type ReactNode } from 'react'
import { Detail, FaceplateLayer, FaceplateSurface, Glow, Plane, Silhouette as S } from '../DecorationShapes.js'
import type { BackId, FaceId, HandId, HeadId, SkinId } from '../items.js'
import type { BodyPaint } from '../MascotRig.js'
import { paintMaterials } from '../paintMaterials.js'

const PINK = '#ff2e88'
const CYAN = '#2ef2ff'
const VIOLET = '#8a5cff'
const ACID = '#3dff8f'
const NIGHT = '#15122b'
const INK = '#2b2463'
const TOWER = '#4a3d9e'
const CHROME = '#c9d1de'
const CHROME_D = '#7d889c'
const useUid = (prefix: string) => `cp-${prefix}-${useId().replace(/:/g, '')}`
const mirrored = (art: ReactNode) => <>{art}<g transform="matrix(-1 0 0 1 1024 0)">{art}</g></>
const star4 = (cx: number, cy: number, r: number) =>
  `M${cx} ${cy - r}Q${cx + r * .2} ${cy - r * .2} ${cx + r} ${cy}Q${cx + r * .2} ${cy + r * .2} ${cx} ${cy + r}Q${cx - r * .2} ${cy + r * .2} ${cx - r} ${cy}Q${cx - r * .2} ${cy - r * .2} ${cx} ${cy - r}Z`
const heart = (cx: number, cy: number, s: number) =>
  `M${cx} ${cy + s}C${cx - s * 1.5} ${cy + s * .2} ${cx - s * 1.3} ${cy - s} ${cx - s * .6} ${cy - s}C${cx - s * .25} ${cy - s} ${cx} ${cy - s * .7} ${cx} ${cy - s * .45}C${cx} ${cy - s * .7} ${cx + s * .25} ${cy - s} ${cx + s * .6} ${cy - s}C${cx + s * 1.3} ${cy - s} ${cx + s * 1.5} ${cy + s * .2} ${cx} ${cy + s}Z`

const slab = 'M330 384h364a16 16 0 0 1 0 32H330a16 16 0 0 1 0-32Z'
const towerL = 'M350 390V288q0-12 12-12h66q12 0 12 12v102Z'
const towerC = 'M450 390V198l26-26h56l26 26v192Z'
const towerR = 'M568 390V258l108-38v170Z'
const spire = 'M496 176v-46h16v46Z'
function Skyline() {
  return <g data-cp="skyline">
    <g className="dca-fx dca-cp-sky-holo" style={{ transformOrigin: '656px 208px' }}>
      <rect x="574" y="116" width="164" height="92" rx="20" fill={CYAN} fillOpacity=".3" stroke={CYAN} strokeWidth="12" />
      <path d={heart(656, 162, 30)} fill={PINK} stroke="#fff" strokeWidth="8" strokeLinejoin="round" paintOrder="stroke fill" />
    </g>
    <Plane d={[slab, towerL, towerC, towerR, spire]} fill="transparent" contour={20} />
    <path d={slab} fill={INK} />
    <path d={spire} fill={CHROME_D} />
    <path d={towerL} fill={TOWER} />
    <path d={towerR} fill={TOWER} />
    <path d={towerC} fill={INK} />
    <g className="dca-cp-sky-lit">
      <g fill={CYAN}>
        <rect x="364" y="298" width="62" height="22" rx="6" /><rect x="364" y="340" width="62" height="22" rx="6" />
        <path d="M582 296l80-26v24l-80 26Z" /><path d="M582 342l80-26v24l-80 26Z" />
      </g>
      <rect className="dca-cp-sign" x="486" y="210" width="36" height="140" rx="18" fill={PINK} stroke="#fff" strokeWidth="8" paintOrder="stroke fill" />
    </g>
    <circle cx="504" cy="124" r="15" fill={PINK} stroke="#fff" strokeWidth="8" paintOrder="stroke fill" />
  </g>
}

const mohawkSpikes = [-30, -15, 0, 15, 30].map((deg, i) => {
  const len = [168, 208, 236, 208, 168][i]!
  const a = deg * Math.PI / 180
  const bx = 512 + Math.sin(a) * 10, by = 392 - Math.cos(a) * 10
  const tx = 512 + Math.sin(a) * len, ty = 392 - Math.cos(a) * len
  const px = Math.cos(a) * 32, py = Math.sin(a) * 32
  return { d: `M${(bx - px).toFixed(1)} ${(by - py).toFixed(1)}L${tx.toFixed(1)} ${ty.toFixed(1)}L${(bx + px).toFixed(1)} ${(by + py).toFixed(1)}Z`, tx, ty, i }
})
const mohawkStrip = 'M450 376h124a20 20 0 0 1 0 40H450a20 20 0 0 1 0-40Z'
function Mohawk() {
  const fiber = useUid('fiber')
  return <g data-cp="mohawk">
    <defs><linearGradient id={fiber} x1="0" y1="392" x2="0" y2="156" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor={PINK} /><stop offset="1" stopColor={VIOLET} />
    </linearGradient></defs>
    <Plane d={[...mohawkSpikes.map(s => s.d), mohawkStrip]} fill={`url(#${fiber})`} contour={18} />
    <path d={mohawkStrip} fill={CHROME} />
    <g fill={CYAN} stroke="#fff" strokeWidth="8" paintOrder="stroke fill">
      {mohawkSpikes.map(s => <circle key={s.i} className="dca-cp-tip" style={{ animationDelay: `${-s.i * .3}s` }} cx={s.tx} cy={s.ty} r="14" />)}
    </g>
  </g>
}

function GlitchPlate() {
  return <FaceplateSurface id="glitch-visor" fill="#0c0a1c">
    <path d="M307 476h410v70q-205-34-410 0Z" fill={VIOLET} opacity=".22" />
    <g className="dca-fx dca-cp-tear">
      <rect x="307" y="588" width="410" height="34" fill={PINK} opacity=".55" />
      <rect x="307" y="664" width="410" height="24" fill={CYAN} opacity=".5" />
    </g>
  </FaceplateSurface>
}

type Shape = { d: string; stroke?: number }
function Rgb({ shape }: { shape: Shape }) {
  const paint = (color: string) => shape.stroke
    ? { d: shape.d, stroke: color, strokeWidth: shape.stroke, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' }
    : { d: shape.d, fill: color }
  return <>
    <g transform="translate(-12 0)"><g className="dca-cp-rgb-m"><path {...paint(PINK)} /></g></g>
    <g transform="translate(12 0)"><g className="dca-cp-rgb-c"><path {...paint(CYAN)} /></g></g>
    <g className="dca-cp-rgb-core"><path {...paint('#f4f0ff')} /></g>
  </>
}
const glitchEyes = 'M404 580h66v82h-66ZM554 580h66v82h-66Z'
function GlitchEyes() {
  return <>
    <FaceplateLayer expression="neutral" extra={<rect x="488" y="694" width="48" height="14" rx="7" fill={PINK} />}>
      <Rgb shape={{ d: glitchEyes }} />
    </FaceplateLayer>
    <FaceplateLayer expression="happy" extra={<path d="M484 690l14 14 14-14 14 14 14-14" stroke={PINK} strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" fill="none" />}>
      <Rgb shape={{ d: 'M398 646l38-46 38 46M550 646l38-46 38 46', stroke: 28 }} />
    </FaceplateLayer>
    <FaceplateLayer expression="operator" extra={<rect x="488" y="696" width="48" height="12" rx="6" fill={CYAN} />}>
      <Rgb shape={{ d: 'M396 604h80v40h-80ZM548 604h80v40h-80Z' }} />
    </FaceplateLayer>
    <FaceplateLayer expression="sleep">
      <g className="dca-fx dca-fx-breathe"><path d="M398 650h76M550 650h76" stroke={CYAN} strokeWidth="18" strokeLinecap="round" /></g>
      <path d="M640 548h36l-36 36h36" stroke={VIOLET} strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </FaceplateLayer>
  </>
}

function OpticImplant() {
  return <g data-cp="optic">
    <path d="M688 468 824 436" stroke="#fff" strokeWidth="48" strokeLinecap="round" />
    <path d="M688 468 824 436" stroke={INK} strokeWidth="28" strokeLinecap="round" />
    <circle cx="688" cy="468" r="84" fill={CHROME} stroke="#fff" strokeWidth="18" paintOrder="stroke fill" />
    <circle cx="688" cy="468" r="58" fill={NIGHT} />
    <Glow blur={10} className="dca-fx-pulse"><circle cx="688" cy="468" r="48" fill={PINK} /></Glow>
    <circle className="dca-cp-lens" cx="688" cy="468" r="40" fill={PINK} />
    <circle cx="670" cy="450" r="12" fill="#fff" />
  </g>
}

function ChromeJaw() {
  return <g data-cp="jaw">
    {mirrored(<S d="M376 780a32 32 0 1 1 0 64a32 32 0 1 1 0-64Z" fill={INK} stroke={16} />)}
    <S d="M414 766h196q12 0 10 12l-14 64q-2 10-12 10H430q-10 0-12-10l-14-64q-2-12 10-12Z" fill={CHROME} stroke={18} />
    <path d="M412 812h200l-6 30q-2 10-12 10H430q-10 0-12-10Z" fill={CHROME_D} />
    <g fill={NIGHT}><rect x="436" y="786" width="56" height="18" rx="9" /><rect x="532" y="786" width="56" height="18" rx="9" /></g>
    <rect className="dca-cp-led" x="500" y="780" width="24" height="64" rx="12" fill={CYAN} />
    {mirrored(<circle cx="376" cy="812" r="13" fill={PINK} />)}
  </g>
}

const blade = 'M-22-40C-24-140-20-232-8-310L22-336C28-246 28-140 22-40Z'
const bladeEdge = 'M14-44C19-140 19-232 16-318'
function Katana() {
  const slash = useUid('slash')
  return <g transform="translate(233 648) rotate(-7)" data-cp="katana">
    <defs>
      <linearGradient id={slash} x1="-88" y1="-300" x2="-278" y2="195" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor={CYAN} stopOpacity=".3" /><stop offset=".5" stopColor="#fff" /><stop offset="1" stopColor={PINK} /></linearGradient>
    </defs>
    <g className="dca-fx dca-cp-slash">
      <path d="M-96-300A330 330 0 0 0 -278 195A500 500 0 0 1 -96-300Z" fill={`url(#${slash})`} stroke="#fff" strokeWidth="10" strokeLinejoin="round" paintOrder="stroke fill" />
    </g>
    <path className="dca-fx dca-cp-cut-spark" d={star4(-280, 196, 52)} fill={PINK} stroke="#fff" strokeWidth="10" strokeLinejoin="round" paintOrder="stroke fill" />
    <g className="dca-cp-iai">
      <g className="dca-cp-iai-charge"><Glow blur={14} className="dca-fx-pulse"><path d={bladeEdge} stroke={PINK} strokeWidth="30" strokeLinecap="round" /></Glow></g>
      <path d={blade} fill={CHROME} stroke="#fff" strokeWidth="18" strokeLinejoin="round" paintOrder="stroke fill" />
      <path d={bladeEdge} stroke={PINK} strokeWidth="14" strokeLinecap="round" fill="none" />
      <rect x="-50" y="-48" width="100" height="28" rx="14" fill={CHROME_D} stroke="#fff" strokeWidth="14" paintOrder="stroke fill" />
      <rect x="-18" y="-22" width="36" height="118" rx="14" fill={NIGHT} stroke="#fff" strokeWidth="16" paintOrder="stroke fill" />
      <g fill={VIOLET}><rect x="-18" y="4" width="36" height="18" /><rect x="-18" y="48" width="36" height="18" /></g>
    </g>
  </g>
}

function Cyberdeck() {
  const beam = useUid('holo')
  return <g data-cp="deck">
    <defs><linearGradient id={beam} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor={CYAN} stopOpacity=".55" /><stop offset="1" stopColor={CYAN} stopOpacity=".05" /></linearGradient></defs>
    <g className="dca-cp-holo-panel">
      <path d="M200 690 142 590h112Z" fill={`url(#${beam})`} />
      <rect x="122" y="470" width="140" height="118" rx="20" fill={CYAN} fillOpacity=".28" stroke={CYAN} strokeWidth="12" />
      <g className="dca-cp-code" fill={CYAN}>
        <rect x="144" y="496" width="80" height="18" rx="9" /><rect x="144" y="526" width="56" height="18" rx="9" fill={PINK} /><rect x="144" y="556" width="96" height="18" rx="9" />
      </g>
      <g className="dca-fx dca-cp-jack-green" fill={ACID}>
        <rect x="144" y="496" width="80" height="18" rx="9" /><rect x="144" y="526" width="56" height="18" rx="9" /><rect x="144" y="556" width="96" height="18" rx="9" />
      </g>
      <g className="dca-fx dca-cp-jack-unlock" style={{ transformOrigin: '192px 529px' }}>
        <circle cx="192" cy="529" r="46" fill={ACID} stroke="#fff" strokeWidth="12" paintOrder="stroke fill" />
        <path d="M170 530l16 16 28-30" stroke="#0c2a18" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </g>
    </g>
    <g transform="translate(252 704) rotate(-6)">
      <S d="M-96-14h204a18 18 0 0 1 18 18v52a18 18 0 0 1-18 18H-96a18 18 0 0 1-18-18V4a18 18 0 0 1 18-18Z" fill={NIGHT} stroke={18} />
      <rect className="dca-cp-deck-screen" x="-98" y="-2" width="48" height="58" rx="10" fill={CYAN} />
      <rect x="-36" y="-2" width="132" height="58" rx="10" fill={INK} />
      <Detail><g fill="#4f43a6">{[-26, 6, 38, 70].map(x => <rect key={x} x={x} y="6" width="22" height="18" rx="5" />)}{[-26, 6, 38, 70].map(x => <rect key={x} x={x} y="30" width="22" height="18" rx="5" />)}</g></Detail>
    </g>
  </g>
}

const canopy = 'M676 500c0-78 56-130 124-130s124 52 124 130a41 26 0 0 0-82 0a41 26 0 0 0-84 0a41 26 0 0 0-82 0Z'
const rim = 'M676 500a41 26 0 0 1 82 0a41 26 0 0 1 84 0a41 26 0 0 1 82 0'
function NeonUmbrella() {
  return <g transform="translate(236 640) rotate(-3) scale(.9) translate(-800 -708)" data-cp="umbrella">
    <path d="M800 400V772a26 26 0 0 1-52 0" stroke="#fff" strokeWidth="48" strokeLinecap="round" fill="none" />
    <path d="M800 400V772a26 26 0 0 1-52 0" stroke={CHROME_D} strokeWidth="26" strokeLinecap="round" fill="none" />
    <path d={canopy} fill="#bfeaff" stroke="#fff" strokeWidth="20" strokeLinejoin="round" paintOrder="stroke fill" />
    <path d="M800 372c-30 30-42 78-42 128M800 372c30 30 42 78 42 128" stroke="#8fd6f5" strokeWidth="14" fill="none" />
    <Glow blur={10} className="dca-fx-pulse"><path d={rim} stroke={PINK} strokeWidth="22" fill="none" /></Glow>
    <path d={rim} stroke={PINK} strokeWidth="18" strokeLinecap="round" fill="none" />
    <circle cx="800" cy="362" r="16" fill={PINK} stroke="#fff" strokeWidth="10" paintOrder="stroke fill" />
  </g>
}

const wingPts = { a: [268, 520], b: [222, 218], c: [132, 326], d: [128, 456], e: [152, 590], f: [246, 640] } as const
const poly = (...keys: (keyof typeof wingPts)[]) => `M${keys.map(k => wingPts[k].join(' ')).join('L')}Z`
function HoloWing() {
  return <g className="dca-cp-wing-flap" style={{ transformOrigin: '268px 520px' }}>
    <g className="dca-cp-wing-rez" style={{ transformOrigin: '268px 520px' }}>
      <path d={poly('a', 'b', 'c', 'd', 'e', 'f')} stroke="#fff" strokeWidth="34" strokeLinejoin="round" fill="#fff" />
      <path d={poly('a', 'b', 'c', 'd')} fill={CYAN} fillOpacity=".55" />
      <path d={poly('a', 'd', 'e', 'f')} fill={VIOLET} fillOpacity=".55" />
      <path d={`${poly('a', 'b', 'c', 'd', 'e', 'f')}M268 520L128 456`} stroke={CYAN} strokeWidth="12" strokeLinejoin="round" fill="none" />
    </g>
  </g>
}

function PowerCell() {
  return <g data-cp="power-cell">
    <S d="M704 236h120a26 26 0 0 1 26 26v190H678V262a26 26 0 0 1 26-26Z" fill={NIGHT} stroke={20} />
    <S d="M744 204h64a12 12 0 0 1 12 12v22h-88v-22a12 12 0 0 1 12-12Z" fill={CHROME} stroke={16} />
    {[0, 1, 2].map(i => <rect key={i} className="dca-cp-cell" style={{ animationDelay: `${i * .5}s` }} x="700" y={386 - i * 56} width="128" height="44" rx="12" fill={i === 2 ? PINK : CYAN} />)}
  </g>
}

function RainJacketSurface() {
  return <>
    <path d="M200 408h624v56H200Z" fill="#0f0c22" />
    <g className="dca-cp-piping"><path d="M200 460h624" stroke={PINK} strokeWidth="16" /><path d="M200 808h624" stroke={CYAN} strokeWidth="16" /></g>
    <path className="dca-fx dca-cp-jacket-sheen" d="M150 834 420 408h110L260 834Z" fill="#fff" opacity="0" />
  </>
}

export function CyberpunkHeadDecoration({ id }: { id: HeadId }) {
  switch (id) {
    case 'neon-skyline': return <Skyline />
    case 'fiber-mohawk': return <Mohawk />
    default: return null
  }
}

export function CyberpunkFaceDecoration({ id }: { id: FaceId }) {
  switch (id) {
    case 'optic-implant': return <OpticImplant />
    case 'chrome-jaw': return <ChromeJaw />
    default: return null
  }
}

export function CyberpunkFaceplatePlate({ id }: { id: FaceId }) {
  return id === 'glitch-visor' ? <GlitchPlate /> : null
}

export function CyberpunkFaceplateEyes({ id }: { id: FaceId }) {
  return id === 'glitch-visor' ? <GlitchEyes /> : null
}

export function CyberpunkHandDecoration({ id }: { id: HandId }) {
  switch (id) {
    case 'mono-katana': return <Katana />
    case 'cyberdeck': return <Cyberdeck />
    case 'neon-umbrella': return <NeonUmbrella />
    default: return null
  }
}

export function CyberpunkBackDecoration({ id }: { id: BackId }) {
  switch (id) {
    case 'holo-wings': return mirrored(<HoloWing />)
    case 'power-cell': return <PowerCell />
    default: return null
  }
}

export function cyberpunkSkinPaint(id: SkinId): BodyPaint | undefined {
  if (id !== 'rain-jacket') return undefined
  return {
    shadow: paintMaterials['rain-jacket'].shadow,
    render: paintId => <linearGradient id={paintId} x1="279" y1="766" x2="736" y2="334" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#141030" /><stop offset=".55" stopColor="#2a2160" /><stop offset="1" stopColor="#4a3a96" />
    </linearGradient>,
  }
}

export function CyberpunkSkinPaintSurface({ id }: { id: SkinId }) {
  return id === 'rain-jacket' ? <RainJacketSurface /> : null
}
