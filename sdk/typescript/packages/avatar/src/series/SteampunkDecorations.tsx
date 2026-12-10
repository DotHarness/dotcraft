import type { CSSProperties, ReactNode } from 'react'
import { FaceplateLayer, FaceplateSurface, Silhouette as S, useClipId } from '../DecorationShapes.js'
import type { BackId, FaceId, HandId, HeadId, SkinId } from '../items.js'
import type { BodyPaint } from '../MascotRig.js'
import { paintMaterials } from '../paintMaterials.js'

const BRASS = '#d9a441'
const BRASS_L = '#f3d27a'
const BRASS_D = '#a8741f'
const COPPER = '#c8693a'
const COPPER_D = '#8e4424'
const WALNUT = '#4a3226'
const WALNUT_D = '#36241a'
const LEATHER = '#5a3a22'
const IRON = '#4a4f5c'
const DIAL = '#f7ecd2'
const INK = '#3a2619'
const RED = '#d2452f'
const AMBER = '#ffb547'
const AMBER_GLASS = '#e89a3c'
const STEAM = '#e4dfd6'
const HOT = '#ff5a2a'
const f = (n: number) => n.toFixed(1)
const polar = (cx: number, cy: number, r: number, deg: number): [number, number] => {
  const a = deg * Math.PI / 180
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)]
}
const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const [x0, y0] = polar(cx, cy, r, a0)
  const [x1, y1] = polar(cx, cy, r, a1)
  return `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f(x1)} ${f(y1)}`
}
const gearPath = (cx: number, cy: number, r: number, teeth: number) => {
  const step = Math.PI * 2 / teeth
  const pts: string[] = []
  for (let i = 0; i < teeth; i++) {
    for (const [da, rr] of [[-.32, r * .76], [-.2, r], [.2, r], [.32, r * .76]] as const) {
      const a = (i + da) * step
      pts.push(`${f(cx + rr * Math.cos(a))} ${f(cy + rr * Math.sin(a))}`)
    }
  }
  return `M${pts.join('L')}Z`
}
const burst = (cx: number, cy: number, R: number, r: number, n: number, rot = 0) =>
  `M${Array.from({ length: n * 2 }, (_, i) => polar(cx, cy, i % 2 ? r : R, rot + i * 180 / n)).map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`

const mirrored = (art: ReactNode) => <>{art}<g transform="matrix(-1 0 0 1 1024 0)">{art}</g></>
const origin = (x: number, y: number) => ({ transformOrigin: `${x}px ${y}px` })

function Gear({ cx, cy, r, teeth = 8, fill = BRASS, hub = BRASS_L, spin }: { cx: number; cy: number; r: number; teeth?: number; fill?: string; hub?: string; spin?: string }) {
  return <g className={spin} style={origin(cx, cy)}>
    <path d={gearPath(cx, cy, r, teeth)} fill={fill} stroke="#fff" strokeWidth="14" strokeLinejoin="round" paintOrder="stroke fill" />
    <circle cx={cx} cy={cy} r={r * .32} fill={hub} />
  </g>
}

function Puff({ x, y, s = 1, className = '', delay, dx = 0 }: { x: number; y: number; s?: number; className?: string; delay?: string; dx?: number }) {
  const lobes = [[-17, 6, 17], [3, -7, 22], [22, 7, 15]] as const
  return <g className={`dca-fx ${className}`.trim()} style={{ ...origin(x, y), animationDelay: delay, '--dca-sp-dx': `${dx}px` } as CSSProperties}>
    {lobes.map(([lx, ly, r], i) => <circle key={`o${i}`} cx={x + lx * s} cy={y + ly * s} r={r * s + 8} fill="#fff" />)}
    {lobes.map(([lx, ly, r], i) => <circle key={i} cx={x + lx * s} cy={y + ly * s} r={r * s} fill={STEAM} />)}
  </g>
}

const SHIP_ENVELOPE = 'M316 186C316 126 410 96 528 96C650 96 724 130 742 186C724 242 650 276 528 276C410 276 316 246 316 186Z'
const SHIP_FINS = 'M396 148 330 80Q312 70 306 90L318 186ZM396 224 330 292Q312 302 306 282L318 186Z'

function Airship() {
  const clip = useClipId()
  return <g>
    <defs><clipPath id={clip}><path d={SHIP_ENVELOPE} /></clipPath></defs>
    <g className="dca-sp-ship-swing" style={origin(512, 392)}>
      <path d="M512 392Q498 352 528 312" stroke="#fff" strokeWidth="32" strokeLinecap="round" fill="none" />
      <path d="M512 392Q498 352 528 312" stroke={COPPER_D} strokeWidth="14" strokeLinecap="round" fill="none" />
      <S d="M462 246H598Q614 246 610 262L602 302Q598 318 582 318H478Q462 318 458 302L450 262Q446 246 462 246Z" fill={COPPER_D} stroke={16} />
      <rect x="480" y="280" width="100" height="18" rx="9" fill={AMBER} />
      <S d={SHIP_FINS} fill={COPPER_D} stroke={16} />
      <S d="M554 104V70h34v34Z" fill={BRASS} stroke={14} />
      <path d="M546 74h50l-8-20h-34Z" fill={BRASS_D} stroke="#fff" strokeWidth="12" strokeLinejoin="round" paintOrder="stroke fill" />
      <path d={SHIP_ENVELOPE} fill={COPPER} stroke="#fff" strokeWidth="20" strokeLinejoin="round" paintOrder="stroke fill" />
      <g clipPath={`url(#${clip})`}>
        <path d="M300 204C420 252 640 252 760 204V300H300Z" fill={COPPER_D} opacity=".5" />
        <path d="M440 88Q462 186 440 284M620 88Q642 186 620 284" stroke={BRASS} strokeWidth="30" fill="none" />
      </g>
      <Puff x={606} y={62} s={1.8} className="dca-sp-ship-toot" />
    </g>
    <S d="M490 378h44v12a22 22 0 0 1-44 0Z" fill={BRASS} stroke={14} />
  </g>
}

const STOVEPIPE = 'M398 150H626L608 366H690Q720 366 718 386Q714 406 684 406H340Q310 406 306 386Q304 366 334 366H416Z'
function StovepipeTopper() {
  return <g className="dca-sp-hat-pop" style={origin(512, 404)}>
    {mirrored(<Puff x={292} y={390} s={1.5} className="dca-sp-hat-puff" />)}
    <g transform="rotate(-4 512 400)">
      <S d={STOVEPIPE} fill={WALNUT} stroke={18} />
      <path d="M560 150H626L608 366H546Z" fill={WALNUT_D} />
      <path d="M340 366H684Q714 366 716 380H308Q312 366 340 366Z" fill={WALNUT_D} />
      <path d="M408 298H616L610 362H414Z" fill={BRASS} />
      <Gear cx={590} cy={318} r={62} fill={COPPER} hub={BRASS_L} spin="dca-sp-spin-slow" />
    </g>
  </g>
}

const EYE_Y = 596
function GaugeEye({ cx, angle, needle, dim = false }: { cx: number; angle: number; needle: string; dim?: boolean }) {
  return <g opacity={dim ? .55 : 1}>
    <circle cx={cx} cy={EYE_Y} r="72" fill={BRASS} />
    <circle cx={cx} cy={EYE_Y} r="56" fill={DIAL} />
    <path d={arc(cx, EYE_Y, 42, 58, 122)} stroke={RED} strokeWidth="18" fill="none" />
    <g transform={`rotate(${angle} ${cx} ${EYE_Y})`}>
      <g className={`dca-sp-needle ${needle}`} style={origin(cx, EYE_Y)}>
        <path d={`M${cx - 10} ${EYE_Y}L${cx} ${EYE_Y - 48}L${cx + 10} ${EYE_Y}Z`} fill={INK} />
      </g>
    </g>
    <circle cx={cx} cy={EYE_Y} r="13" fill={INK} />
  </g>
}

function GoggleLens({ cx, cy }: { cx: number; cy: number }) {
  const clip = useClipId()
  return <g>
    <defs><clipPath id={clip}><circle cx={cx} cy={cy} r="50" /></clipPath></defs>
    <circle cx={cx} cy={cy} r="70" fill={BRASS} stroke="#fff" strokeWidth="18" paintOrder="stroke fill" />
    <circle cx={cx} cy={cy} r="50" fill={AMBER_GLASS} />
    <g clipPath={`url(#${clip})`}>
      <g className="dca-sp-glint"><path d={`M${cx - 70} ${cy + 50}L${cx - 36} ${cy - 50}h26L${cx - 44} ${cy + 50}Z`} fill="#fff" opacity=".75" /></g>
    </g>
  </g>
}

function AviatorGoggles() {
  return <>
    <path d="M286 434H738" stroke="#fff" strokeWidth="52" strokeLinecap="round" />
    <path d="M286 434H738" stroke={LEATHER} strokeWidth="32" strokeLinecap="round" />
    <path d="M482 424Q512 406 542 424" stroke="#fff" strokeWidth="34" strokeLinecap="round" fill="none" />
    <path d="M482 424Q512 406 542 424" stroke={BRASS_D} strokeWidth="16" strokeLinecap="round" fill="none" />
    <GoggleLens cx={426} cy={430} />
    <GoggleLens cx={598} cy={430} />
  </>
}

const RG_BODY = 'M150 552h126a28 28 0 0 1 28 28v8a28 28 0 0 1-28 28H150Z'
function RivetGun() {
  return <g transform="translate(233 650) rotate(14) scale(1.2) translate(-233 -650)">
    <g className="dca-sp-rg-recoil" style={origin(233, 650)}>
      <S d="M206 606h48l-6 110a18 18 0 0 1-36 0Z" fill={WALNUT} stroke={16} />
      <path d="M196 612v36a20 20 0 0 0 20 20" stroke={BRASS_D} strokeWidth="12" strokeLinecap="round" fill="none" />
      <S d="M70 562h90v44H70Z" fill={COPPER} stroke={16} />
      <S d="M78 546h20v76H78ZM120 546h20v76h-20Z" fill={IRON} stroke={12} />
      <S d="M70 548 26 524V644L70 620Z" fill={IRON} stroke={16} />
      <S d="M24 562a22 22 0 0 0 0 44Z" fill="#c9ced6" stroke={12} />
      <S d={RG_BODY} fill={BRASS} stroke={18} />
      <circle cx="228" cy="510" r="44" fill={BRASS_D} stroke="#fff" strokeWidth="16" paintOrder="stroke fill" />
      <circle cx="228" cy="510" r="30" fill={DIAL} />
      <path d={arc(228, 510, 22, 40, 100)} stroke={RED} strokeWidth="10" fill="none" />
      <g className="dca-sp-rg-needle" style={origin(228, 510)}><path d="M228 510 210 494" stroke={INK} strokeWidth="9" strokeLinecap="round" /></g>
      <path className="dca-sp-rg-heat dca-fx" d={RG_BODY} fill={HOT} />
    </g>
    <g className="dca-sp-rg-flash dca-fx" style={origin(6, 584)}>
      <path d={burst(6, 584, 76, 32, 8, 22.5)} fill="#ffcf5a" stroke="#fff" strokeWidth="14" strokeLinejoin="round" paintOrder="stroke fill" />
      <path d={burst(6, 584, 38, 16, 8, 22.5)} fill="#fff4c9" />
    </g>
    <Puff x={290} y={520} s={1.5} className="dca-sp-rg-whoosh" />
  </g>
}

const SPY_PARTS = [
  ['M181 376h104v46H181Z', BRASS_D],
  ['M191 418h84v126h-84Z', LEATHER],
  ['M201 540h64v84h-64Z', BRASS],
  ['M211 620h44v58a10 10 0 0 1-10 10h-24a10 10 0 0 1-10-10Z', BRASS_D],
] as const
function Spyglass() {
  return <g transform="translate(233 645) rotate(-22) translate(-233 -645)">
    <g className="dca-sp-spy" style={origin(233, 645)}>
      {SPY_PARTS.map(([d]) => <path key={`o${d}`} d={d} fill="#fff" stroke="#fff" strokeWidth="34" strokeLinejoin="round" />)}
      {SPY_PARTS.map(([d, fill]) => <path key={d} d={d} fill={fill} />)}
      <path d="M191 470h84" stroke={BRASS} strokeWidth="24" />
    </g>
  </g>
}

function PocketWatch() {
  const cx = 233
  const cy = 806
  return <g className="dca-sp-watch-swing" style={origin(233, 646)}>
    <path d="M233 646V700" stroke="#fff" strokeWidth="32" strokeLinecap="round" />
    <path d="M233 646V700" stroke={BRASS} strokeWidth="14" strokeLinecap="round" />
    <circle cx="233" cy="708" r="17" fill="none" stroke="#fff" strokeWidth="30" />
    <circle cx="233" cy="708" r="17" fill="none" stroke={BRASS_D} strokeWidth="12" />
    <circle cx={cx} cy={cy} r="86" fill={BRASS} stroke="#fff" strokeWidth="18" paintOrder="stroke fill" />
    <circle cx={cx} cy={cy} r="68" fill={DIAL} />
    <path d={`M${cx} ${cy}L${cx - 22} ${cy - 34}M${cx} ${cy}L${cx + 44} ${cy - 14}`} stroke={INK} strokeWidth="15" strokeLinecap="round" />
    <circle cx={cx} cy={cy} r="10" fill={RED} />
  </g>
}

const BP_STACK = 'M238 446V214h84v232Z'
const BP_DOME = 'M296 446Q296 268 512 268Q728 268 728 446Z'
function BoilerStack() {
  return <>
    <S d={BP_STACK} fill={COPPER} stroke={18} />
    <path d="M238 296h84v28h-84Z" fill={BRASS} />
    <S d="M220 184h120l-14 38h-92Z" fill={IRON} stroke={16} />
    <path className="dca-sp-bp-hot dca-fx" d={BP_STACK} fill={HOT} />
  </>
}

function BoilerPackBack() {
  return <g>
    <Puff x={280} y={172} s={.8} className="dca-sp-rise" dx={-16} />
    <Puff x={744} y={172} s={.8} className="dca-sp-rise" delay="-1.6s" dx={16} />
    {mirrored(<BoilerStack />)}
    <S d={BP_DOME} fill={COPPER} stroke={20} />
    <path d="M326 390Q348 318 512 314Q676 318 698 390" stroke={BRASS} strokeWidth="26" fill="none" />
    <path className="dca-sp-bp-hot dca-fx" d={BP_DOME} fill={HOT} />
    {mirrored(<Puff x={272} y={136} s={2.2} className="dca-sp-bp-cloud" dx={-30} />)}
  </g>
}

function BoilerPackFront() {
  return <g fill={LEATHER} stroke="#fff" strokeWidth="12" paintOrder="stroke fill">
    <rect x="316" y="396" width="36" height="78" rx="12" />
    <rect x="672" y="396" width="36" height="78" rx="12" />
  </g>
}

const WING_HUB = [206, 430] as const
const WING_SPARS = [[64, 226], [18, 360], [46, 506]] as const
const WING_CANVAS = 'M206 430L64 226Q34 262 36 296Q8 322 18 360Q-6 392 12 420Q4 462 46 506Q96 520 150 500Z'
function OrnithopterWing() {
  const [hx, hy] = WING_HUB
  return <g transform={`translate(${hx} ${hy}) scale(1.22) translate(${-hx} ${-hy})`}><g className="dca-sp-orn-flap" style={origin(hx, hy)}>
    <path d={WING_CANVAS} fill="#efe0c0" stroke="#fff" strokeWidth="20" strokeLinejoin="round" paintOrder="stroke fill" />
    <path d={`M${hx} ${hy}L64 226Q34 262 36 296Q8 322 18 360Z`} fill="#dcc28e" />
    {WING_SPARS.map(([x, y]) => <path key={`${x}-${y}`} d={`M${hx} ${hy}L${x} ${y}`} stroke={BRASS_D} strokeWidth="20" strokeLinecap="round" />)}
    <Gear cx={hx} cy={hy} r={42} fill={BRASS} hub={COPPER} />
  </g></g>
}

const PLATE_RIVETS = [[276, 440], [748, 440], [276, 802], [748, 802]] as const

export function SteampunkHeadDecoration({ id }: { id: HeadId }) {
  switch (id) {
    case 'airship': return <Airship />
    case 'stovepipe-topper': return <StovepipeTopper />
    default: return null
  }
}

export function SteampunkFaceDecoration({ id }: { id: FaceId }) {
  return id === 'aviator-goggles' ? <AviatorGoggles /> : null
}

export function SteampunkFaceplatePlate({ id }: { id: FaceId }) {
  return id === 'gauge-visor' ? <FaceplateSurface id="gauge-visor" fill="#2a1d15" /> : null
}

export function SteampunkFaceplateEyes({ id }: { id: FaceId }) {
  if (id !== 'gauge-visor') return null
  return <>
    <FaceplateLayer expression="neutral" extra={<rect x="480" y="694" width="64" height="20" rx="10" fill={BRASS} />}>
      <GaugeEye cx={420} angle={-24} needle="dca-sp-needle-idle" />
      <GaugeEye cx={604} angle={-24} needle="dca-sp-needle-idle dca-sp-needle-lag" />
    </FaceplateLayer>
    <FaceplateLayer expression="happy" extra={<path d="M478 694q34 30 68 0" stroke={BRASS} strokeWidth="18" strokeLinecap="round" fill="none" />}>
      <GaugeEye cx={420} angle={50} needle="dca-sp-needle-happy" />
      <GaugeEye cx={604} angle={50} needle="dca-sp-needle-happy dca-sp-needle-lag" />
    </FaceplateLayer>
    <FaceplateLayer expression="operator" extra={<path d="M486 704h52" stroke={BRASS} strokeWidth="16" strokeLinecap="round" />}>
      <GaugeEye cx={420} angle={0} needle="dca-sp-needle-lock" />
      <GaugeEye cx={604} angle={0} needle="dca-sp-needle-lock" />
    </FaceplateLayer>
    <FaceplateLayer expression="sleep" extra={<path d="M494 704q18 10 36 0" stroke={BRASS} strokeWidth="14" strokeLinecap="round" fill="none" opacity=".6" />}>
      <GaugeEye cx={420} angle={-120} needle="dca-sp-needle-sleep" dim />
      <GaugeEye cx={604} angle={-120} needle="dca-sp-needle-sleep" dim />
    </FaceplateLayer>
  </>
}

export function SteampunkHandDecoration({ id }: { id: HandId }) {
  switch (id) {
    case 'rivet-gun': return <RivetGun />
    case 'pocket-watch': return <PocketWatch />
    case 'spyglass': return <Spyglass />
    default: return null
  }
}

export function SteampunkBackDecoration({ id }: { id: BackId }) {
  switch (id) {
    case 'boiler-pack': return <BoilerPackBack />
    case 'ornithopter': return mirrored(<OrnithopterWing />)
    default: return null
  }
}

export function SteampunkBackFrontDecoration({ id }: { id: BackId }) {
  return id === 'boiler-pack' ? <BoilerPackFront /> : null
}

export function steampunkSkinPaint(id: SkinId): BodyPaint | undefined {
  if (id !== 'brass-plating') return undefined
  return {
    shadow: paintMaterials['brass-plating'].shadow,
    render: paintId => <linearGradient id={paintId} x1="243" y1="408" x2="781" y2="834" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#8a5a1e" /><stop offset=".34" stopColor="#c8912f" /><stop offset=".5" stopColor="#f3d27a" />
      <stop offset=".62" stopColor="#b8822c" /><stop offset="1" stopColor="#e2b358" />
    </linearGradient>,
  }
}

export function SteampunkSkinPaintSurface({ id }: { id: SkinId }) {
  if (id !== 'brass-plating') return null
  return <>
    <g fill={BRASS_L} stroke="#7a4e1c" strokeWidth="6">
      {PLATE_RIVETS.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="15" />)}
    </g>
    <g className="dca-fx dca-fx-sheen" fill="#fff"><path d="M120 834 420 408h60L180 834Z" opacity=".3" /></g>
  </>
}

export function SteampunkSkinOverlay({ id }: { id: SkinId }) {
  if (id !== 'waistcoat') return null
  return <g data-skin-overlay={id}>
    <path d="M243 408H781V834H243Z" fill="#5b4030" />
    <path d="M330 408H694L512 478Z" fill="#f4ecdc" />
    <g fill={BRASS} stroke="#7a5212" strokeWidth="5">
      <circle cx="448" cy="802" r="17" /><circle cx="512" cy="802" r="17" /><circle cx="576" cy="802" r="17" />
    </g>
  </g>
}
