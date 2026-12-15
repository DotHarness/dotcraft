import { useId } from 'react'
import { Detail, FaceplateLayer, FaceplateSurface, Glow, Silhouette as S } from '../DecorationShapes.js'
import { BODY_PATH } from '../rigGeometry.js'
import type { BackId, FaceId, HandId, HeadId, SkinId } from '../items.js'
import type { BodyPaint } from '../MascotRig.js'
import { paintMaterials } from '../paintMaterials.js'

const pt = (x: number, y: number) => `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`

const star4 = (cx: number, cy: number, r: number, k = .3) =>
  `M${cx} ${cy - r}Q${cx + r * k} ${cy - r * k} ${cx + r} ${cy}Q${cx + r * k} ${cy + r * k} ${cx} ${cy + r}Q${cx - r * k} ${cy + r * k} ${cx - r} ${cy}Q${cx - r * k} ${cy - r * k} ${cx} ${cy - r}Z`

function burst(cx: number, cy: number, r: number, inner: number, points: number, turn = 0) {
  return `M${Array.from({ length: points * 2 }, (_, i) => {
    const a = ((i * 180) / points + turn) * Math.PI / 180, d = i % 2 ? inner : r
    return pt(cx + d * Math.sin(a), cy - d * Math.cos(a))
  }).join('L')}Z`
}

const leafD = (cx: number, cy: number, len: number, w: number, deg: number) => {
  const r = deg * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r)
  const p = (x: number, y: number) => pt(cx + x * cos - y * sin, cy + x * sin + y * cos)
  return `M${p(0, 0)}C${p(w, -len * .3)} ${p(w * .7, -len * .8)} ${p(0, -len)}C${p(-w * .7, -len * .8)} ${p(-w, -len * .3)} ${p(0, 0)}Z`
}

const gid = (raw: string) => `ar-${raw.replace(/:/g, '')}`
const outline = { stroke: '#fff', strokeLinejoin: 'round', paintOrder: 'stroke fill' } as const

const SILVER = '#dfe6f0'
const SILVER_D = '#a6b2c6'
const CIRCLET = '#b7c4dc'
const CIRCLET_D = '#7a89a8'
const MOONSTONE = '#9ec0f5'
const STAR = '#fff6d8'
const GOLD = '#f2c14e'
const EMBER = '#ffb547'
const CRIMSON = '#b8423a'
const ASH = '#d9c79e'
const CRIMSON_D = '#7d2630'

const circletBand = 'M318 410C370 378 440 364 512 364s142 14 194 46l-10 40C646 422 580 410 512 410s-134 12-184 40Z'

const starlitCirclet = <>
  <S d={leafD(416, 404, 132, 48, -26)} fill={CIRCLET} />
  <S d={leafD(608, 404, 132, 48, 26)} fill={CIRCLET} />
  <S d={circletBand} fill={CIRCLET} />
  <path d="M328 450c50-28 116-40 184-40s134 12 184 40l4-16C650 404 584 392 512 392s-140 12-188 42Z" fill={CIRCLET_D} />
  <g className="dca-ar-star-core" style={{ transformOrigin: '512px 262px' }}>
    <Glow blur={22} className="dca-fx-pulse"><circle cx="512" cy="262" r="70" fill="#cfe2ff" /></Glow>
    <path className="dca-fx dca-ar-star-rays" d={burst(512, 262, 176, 64, 8, 22.5)} fill={STAR} {...outline} strokeWidth="16" style={{ transformOrigin: '512px 262px' }} />
    <S d={star4(512, 262, 98)} fill={MOONSTONE} />
    <path d={star4(498, 248, 34)} fill="#fff" />
  </g>
</>

const wandererHat = <>
  <S d="M262 404c40-30 130-44 250-44s210 14 250 44c14 12 4 26-22 26-60-8-140-4-228 4-88-8-168-12-228-4-26 0-36-14-22-26Z" fill="#8d939e" />
  <g className="dca-ar-hat-sway" style={{ transformOrigin: '520px 384px' }}>
    <S d="M418 392C430 320 452 240 486 182c18-30 44-56 82-62 40-6 78 16 98 52-30-16-60-18-80-2-22 18-30 52-36 96-6 44-8 92-2 126Z" fill="#8d939e" />
    <path d="M532 392c-6-40-4-88 4-130 8-42 24-74 50-92 22-14 52-10 80 2-20-36-58-58-98-52-12 2-22 6-30 12 16 24 8 120-6 260Z" fill="#646b78" />
    <g className="dca-ar-hat-tip" style={{ transformOrigin: '600px 130px' }}>
      <S d="M570 124c40-22 92-16 118 18 14 18 22 40 18 62-12-14-28-20-44-18-6-22-30-40-58-44Z" fill="#8d939e" stroke={16} />
      <path className="dca-ar-bell" d={star4(704, 222, 34)} fill={STAR} {...outline} strokeWidth="14" />
    </g>
    <path d="M422 352c50-12 124-12 172 0l-4 42c-50-10-118-10-168 0Z" fill="#3f4552" {...outline} strokeWidth="12" />
  </g>
</>

function RuneglassPlate() {
  const id = gid(useId())
  return <FaceplateSurface id="runeglass-visor" fill="#1d2029">
    <defs>
      <radialGradient id={id} cx="512" cy="622" r="260" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#c2561f" stopOpacity=".75" /><stop offset="1" stopColor="#1d2029" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect className="dca-ar-forge-heat" x="307" y="476" width="410" height="291" fill={`url(#${id})`} />
    <path d="M307 476h410v66q-205-44-410 0Z" fill="#8a6a3a" />
  </FaceplateSurface>
}

const forgeEye = (cx: number) => <path key={cx} d={`M${cx} 566 ${cx + 42} 622 ${cx} 678 ${cx - 42} 622Z`} />

const runeglassEyes = <>
  <FaceplateLayer expression="neutral" extra={<path d="M484 712h56" stroke="#c98a3a" strokeWidth="14" strokeLinecap="round" />}>
    <Glow blur={14} className="dca-fx-pulse"><g fill={EMBER} opacity=".8">{[420, 604].map(forgeEye)}</g></Glow>
    <g className="dca-ar-forge-eyes" fill={EMBER}>{[420, 604].map(forgeEye)}</g>
  </FaceplateLayer>
  <FaceplateLayer expression="happy" extra={<path d="M480 704q32 22 64 0" stroke="#c98a3a" strokeWidth="14" strokeLinecap="round" fill="none" />}>
    <path d="M380 644 420 596 460 644M564 644 604 596 644 644" stroke={EMBER} strokeWidth="30" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </FaceplateLayer>
  <FaceplateLayer expression="operator" extra={<path d="M488 712h48" stroke="#c98a3a" strokeWidth="14" strokeLinecap="round" />}>
    <path d="M378 604h84l-12 34h-60ZM562 604h84l-12 34h-60Z" fill={EMBER} />
  </FaceplateLayer>
  <FaceplateLayer expression="sleep">
    <path className="dca-fx dca-fx-breathe" d="M384 626h72M568 626h72" stroke={EMBER} strokeWidth="22" strokeLinecap="round" opacity=".7" />
  </FaceplateLayer>
</>

const browPath = 'M348 556c-6-32 22-56 58-54 22-22 62-22 80 0 24 0 40 18 36 40-36-14-78-14-112-6-22 4-44 10-62 20Z'

const sageWhiskers = <>
  <S d="M384 782c40 20 88 28 128 28s88-8 128-28c14 56-6 108-46 140-28 22-50 44-62 86-12-42-34-64-62-86-40-32-60-84-46-140Z" fill="#e4e8ee" />
  <path d="M512 812c32 0 70-6 104-20 2 48-20 88-52 112-22 18-38 38-52 72Z" fill="#c4cad4" />
  {(['l', 'r'] as const).map(side => <g key={side} transform={side === 'r' ? 'matrix(-1 0 0 1 1024 0)' : undefined}>
    <g className={`dca-ar-brow-${side}`} style={{ transformOrigin: '430px 540px' }}>
      <S d={browPath} fill="#c4cad4" stroke={16} />
    </g>
  </g>)}
</>

function WardDome() {
  const id = gid(useId())
  const [cx, cy, r] = [512, 496, 440]
  return <>
    <defs>
      <radialGradient id={id} cx={cx} cy={cy} r={r} gradientUnits="userSpaceOnUse">
        <stop offset=".55" stopColor="#fff3c4" stopOpacity=".18" /><stop offset=".88" stopColor="#ffe08a" stopOpacity=".38" /><stop offset="1" stopColor="#ffd86b" stopOpacity=".62" />
      </radialGradient>
    </defs>
    <g className="dca-fx dca-ar-ward-dome" style={{ transformOrigin: `${cx}px ${cy}px` }}>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id})`} stroke="#fff" strokeWidth="44" />
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#ffc94a" strokeWidth="22" />
      <path d={`M${cx - r * .74} ${cy - r * .34}A${r * .82} ${r * .82} 0 0 1 ${cx - r * .3} ${cy - r * .74}`} stroke="#fff" strokeWidth="30" strokeLinecap="round" fill="none" opacity=".85" />
    </g>
  </>
}

const staffArm = 'M0-276C-50-296-62-358-32-410'

const wardstaff = <>
  <WardDome />
  <g transform="translate(233 640) rotate(-8)">
    <g className="dca-ar-ward-staff">
      <Glow blur={24} className="dca-ar-ward-halo"><circle cx="0" cy="-346" r="66" fill="#d6ebff" opacity=".85" /></Glow>
      <rect x="-18" y="-290" width="36" height="500" rx="18" fill={ASH} {...outline} strokeWidth="18" />
      <rect x="-22" y="-44" width="44" height="88" rx="14" fill="#8a6a48" {...outline} strokeWidth="10" />
      <g fill="none" strokeLinecap="round">
        <path d={staffArm} stroke="#fff" strokeWidth="48" /><path d={staffArm} transform="scale(-1 1)" stroke="#fff" strokeWidth="48" />
        <path d={staffArm} stroke={ASH} strokeWidth="28" /><path d={staffArm} transform="scale(-1 1)" stroke={ASH} strokeWidth="28" />
      </g>
      <path d="M0-424 38-346 0-268-38-346Z" fill="#dcefff" {...outline} strokeWidth="16" />
      <path d="M0-424 38-346 0-268Z" fill="#8fc0ff" />
      <path className="dca-fx dca-ar-ward-flare" d={burst(0, -346, 120, 40, 8)} fill={STAR} {...outline} strokeWidth="14" style={{ transformOrigin: '0px -346px' }} />
    </g>
  </g>
</>

const veilRing = <>
  <path className="dca-fx dca-ar-veil-haze" d={BODY_PATH} fill="#dfe9ff" fillOpacity=".12" stroke="#c9d8ff" strokeWidth="14" />
  <g transform="translate(233 640)">
    <g transform="translate(0 -24) scale(1.25) translate(0 24)"><g className="dca-ar-ring-float">
      <Glow blur={18} className="dca-fx-pulse"><circle cx="0" cy="-196" r="46" fill="#bcd6ff" /></Glow>
      <ellipse cx="0" cy="-118" rx="60" ry="54" fill="none" stroke="#fff" strokeWidth="58" />
      <ellipse cx="0" cy="-118" rx="60" ry="54" fill="none" stroke={SILVER_D} strokeWidth="34" />
      <path d="M-58-124C-54-152-30-170 0-172" stroke={SILVER} strokeWidth="14" strokeLinecap="round" fill="none" />
      <ellipse cx="0" cy="-192" rx="40" ry="34" fill={MOONSTONE} {...outline} strokeWidth="16" />
      <ellipse cx="-10" cy="-202" rx="14" ry="11" fill="#fff" />
      <path className="dca-fx dca-ar-veil-flash" d={burst(0, -192, 110, 36, 6)} fill="#eef4ff" {...outline} strokeWidth="12" style={{ transformOrigin: '0px -192px' }} />
    </g></g>
  </g>
</>

const runeboundTome = <g transform="translate(233 640) rotate(-6) scale(1.12)">
  <path d="M-122-60 0-40 122-60 116 44 0 62-116 44Z" fill="#6b3f2a" {...outline} strokeWidth="18" />
  <path d="M-106-76C-62-88-24-82 0-62V42C-26 24-62 20-106 28Z" fill="#f6ecd4" {...outline} strokeWidth="12" />
  <path d="M106-76C62-88 24-82 0-62V42C26 24 62 20 106 28Z" fill="#e8d7ae" {...outline} strokeWidth="12" />
  <g className="dca-ar-tome-page" style={{ transformOrigin: '0px -10px' }}>
    <path d="M0-62C24-82 60-86 96-76L92 26C60 20 26 24 0 42Z" fill="#fff8e6" stroke="#e3d3ae" strokeWidth="4" />
  </g>
  <path d="M-14 50c-2 30 4 52-8 74l16-10 10 16c4-26-2-50-2-80Z" fill="#a33a3a" {...outline} strokeWidth="8" />
</g>

const wayfarerMap = <g transform="translate(233 640) rotate(-10)">
  <rect x="-82" y="-204" width="164" height="190" fill="#f1e2bc" {...outline} strokeWidth="18" />
  <path d="M-58-50-14-142 30-50Z" fill="#b9874f" />
  <path d="M30-120 62-88M62-120 30-88" stroke="#c43b2f" strokeWidth="18" strokeLinecap="round" />
  <rect x="-98" y="-226" width="196" height="40" rx="20" fill="#b9874f" {...outline} strokeWidth="14" />
  <rect x="-98" y="-34" width="196" height="40" rx="20" fill="#b9874f" {...outline} strokeWidth="14" />
</g>

const wyrmWingL = 'M340 486C290 404 214 330 112 296c22 42 14 84-16 108 52 0 74 34 64 74 44-16 84 0 96 42 22-22 56-28 88-12Z'
const wyrmWingR = 'M770 478c40-52 110-76 196-70-22 22-24 54-4 78-42-6-74 12-84 42-30-20-70-22-100-4Z'

const wyrmBack = <>
  <g className="dca-ar-wyrm-wing-l" style={{ transformOrigin: '340px 486px' }}><S d={wyrmWingL} fill={CRIMSON_D} /></g>
  <g className="dca-ar-wyrm-wing-r" style={{ transformOrigin: '770px 478px' }}><S d={wyrmWingR} fill={CRIMSON_D} /></g>
  <g className="dca-ar-wyrm-head" style={{ transformOrigin: '750px 540px' }}>
    <S d="M712 560c0-96 46-170 120-208l40 40c-60 22-90 84-92 168Z" fill={CRIMSON} />
    <path d="M726 556c2-80 34-144 88-182l14 16c-46 34-72 94-74 166Z" fill="#f0c27a" />
    <g transform="translate(850 334) scale(1.2) translate(-850 -334)">
    <S d="M884 292c16-32 46-52 82-56-26 16-42 36-56 64Z" fill="#f0c27a" stroke={14} />
    <S d="M820 300c30-24 80-18 96 18 10 26-8 54-40 60l-76 2c-28 0-44-12-42-28 2-16 22-26 42-30Z" fill={CRIMSON} stroke={16} />
    <path className="dca-ar-wyrm-lid" d="M838 322q18 12 36 0" stroke="#4a1414" strokeWidth="10" strokeLinecap="round" fill="none" />
    <ellipse className="dca-fx dca-ar-wyrm-eye" cx="856" cy="320" rx="20" ry="15" fill="#ffd23f" stroke="#4a1414" strokeWidth="6" style={{ transformOrigin: '856px 320px' }} />
    </g>
  </g>
</>

const wyrmFront = <g transform="translate(752 354) rotate(34)">
  <g className="dca-fx dca-ar-wyrm-flame" style={{ transformOrigin: '0px 0px' }}>
    <path d="M0 0C-40-20-96-52-162-50-210-48-250-24-276 0-250 24-210 48-162 50-96 52-40 20 0 0Z" fill="#ff8a3d" {...outline} strokeWidth="16" />
    <path d="M-14 0C-50-12-96-28-152-26-184-24-210-12-228 0-210 12-184 24-152 26-96 28-50 12-14 0Z" fill="#ffd25a" />
  </g>
</g>

const starweaveCloak = <g className="dca-ar-cloak" style={{ transformOrigin: '512px 452px' }}>
  <path d="M272 446C200 590 138 770 112 930c66-24 134-30 200-18 66-26 134-36 200-36s134 10 200 36c66-12 134-6 200 18-26-160-88-340-160-484Z" fill="#5f7a70" {...outline} strokeWidth="18" />
  <path d="M300 466C240 600 196 760 182 900c46-12 92-14 140-6 60-22 126-30 190-30s130 8 190 30c48-8 94-6 140 6-14-140-58-300-118-434Z" fill="#7e9a8e" />
</g>
const cloakClasps = <>
  {[300, 724].map(x => <path key={x} d={star4(x, 456, 44, .34)} fill={GOLD} {...outline} strokeWidth="14" />)}
</>

const moonSheen = <g className="dca-fx dca-fx-sheen" fill="#fff">
  <path d="M120 834 420 408h60L180 834Z" opacity=".38" />
  <path d="M200 834 500 408h22L222 834Z" opacity=".55" />
</g>

const deepstonePlate = <>
  <path d="M243 548 382 408H243ZM781 548 642 408h139Z" fill="#c9944a" />
  <path d="M243 728h538v72H243Z" fill="#2c2620" />
  <path d="M243 728h538M243 800h538" stroke="#c9944a" strokeWidth="16" />
  <Glow blur={14} className="dca-fx-pulse"><path d="M512 728 548 764 512 800 476 764Z" fill={EMBER} /></Glow>
  <path d="M512 722 552 764 512 806 472 764Z" fill={EMBER} {...outline} strokeWidth="12" />
</>

const series = 'arcane' as const

export function ArcaneHeadDecoration({ id }: { id: HeadId }) {
  switch (id) {
    case 'starlit-circlet': return starlitCirclet
    case 'wanderer-hat': return wandererHat
    default: return null
  }
}

export function ArcaneFaceDecoration({ id }: { id: FaceId }) {
  return id === 'sage-whiskers' ? sageWhiskers : null
}

export function ArcaneFaceplatePlate({ id }: { id: FaceId }) {
  return id === 'runeglass-visor' ? <RuneglassPlate /> : null
}

export function ArcaneFaceplateEyes({ id }: { id: FaceId }) {
  return id === 'runeglass-visor' ? runeglassEyes : null
}

export function ArcaneHandDecoration({ id }: { id: HandId }) {
  switch (id) {
    case 'wardstaff': return wardstaff
    case 'veil-ring': return veilRing
    case 'runebound-tome': return runeboundTome
    case 'wayfarer-map': return wayfarerMap
    default: return null
  }
}

export function ArcaneBackDecoration({ id }: { id: BackId }) {
  switch (id) {
    case 'hoard-wyrm': return wyrmBack
    case 'starweave-cloak': return starweaveCloak
    default: return null
  }
}

export function ArcaneBackFrontDecoration({ id }: { id: BackId }) {
  switch (id) {
    case 'hoard-wyrm': return wyrmFront
    case 'starweave-cloak': return cloakClasps
    default: return null
  }
}

export function arcaneSkinPaint(id: SkinId): BodyPaint | undefined {
  if (id !== 'moonsilver-mail') return undefined
  return {
    shadow: paintMaterials['moonsilver-mail'].shadow,
    render: paintId => <linearGradient id={paintId} x1="279" y1="766" x2="736" y2="334" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#4f5f80" /><stop offset=".36" stopColor="#a4b4d2" /><stop offset=".5" stopColor="#eef4ff" />
      <stop offset=".62" stopColor="#8a9cc0" /><stop offset="1" stopColor="#d3def2" />
    </linearGradient>,
  }
}

export function ArcaneSkinPaintSurface({ id }: { id: SkinId }) {
  return id === 'moonsilver-mail' ? moonSheen : null
}

export function ArcaneSkinOverlay({ id }: { id: SkinId }) {
  return id === 'deepstone-runes' ? <g data-skin-overlay={id}>{deepstonePlate}</g> : null
}
