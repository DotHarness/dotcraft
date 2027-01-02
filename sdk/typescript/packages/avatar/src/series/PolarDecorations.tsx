import type { CSSProperties } from 'react'
import { Detail, Facets, FaceplateLayer, FaceplateSurface, Silhouette as S, mirrored, origin, useClipId } from '../DecorationShapes.js'
import type { BackId, FaceId, HandId, HeadId, SkinId } from '../items.js'
import type { BodyPaint } from '../MascotRig.js'
import { paintMaterials } from '../paintMaterials.js'
import { fluff, n1, poly, type Pt } from './geometry.js'

const ICE = '#d3ecf9', ICE_M = '#93cbee', ICE_D = '#4f97cf', NAVY = '#25405f', NAVY_L = '#3d6288'
const SNOW = '#eff6fb', SNOW_D = '#c9dbe8', ORANGE = '#f2913d', ORANGE_D = '#d06f22', RED = '#dd5147'

function Shard({ base, tip, half, late }: { base: Pt; tip: Pt; half: number; late: number }) {
  const [bx, by] = base, [tx, ty] = tip
  const len = Math.hypot(tx - bx, ty - by), ux = (tx - bx) / len, uy = (ty - by) / len
  const p = (along: number, side: number): Pt => [bx + ux * len * along - uy * side, by + uy * len * along + ux * side]
  return <g className="dca-polar-shard" style={{ ...origin(bx, by), animationDelay: `${late}s` }}>
    <Facets outline={poly(p(0, -half * .7), p(.68, -half), tip, p(.68, half), p(0, half * .7))} planes={[
      [poly(p(0, -half * .7), p(.68, -half), tip, p(.6, -half * .1), p(0, 0)), ICE],
      [poly(p(0, 0), p(.6, -half * .1), tip, p(.68, half), p(0, half * .7)), ICE_M],
      [poly(p(.68, half), tip, p(.72, half * .35)), ICE_D],
    ]} />
  </g>
}

const chip = poly([-26, 14], [-4, -30], [28, 8], [4, 26])
const chips: Pt[] = [[-330, -90], [-210, -220], [-60, -290], [90, -280], [230, -200], [340, -80]]
const iceCrown = <>
  <g transform="translate(512 290)">{chips.map(([x, y]) => <g key={x} className="dca-fx dca-polar-chip" style={{ '--x': `${x}px`, '--y': `${y}px` } as CSSProperties}><S d={chip} fill={ICE_M} stroke={14} /></g>)}</g>
  <Shard base={[372, 404]} tip={[262, 236]} half={38} late={.1} />
  <Shard base={[652, 404]} tip={[762, 236]} half={38} late={.16} />
  <Shard base={[432, 404]} tip={[376, 148]} half={48} late={.05} />
  <Shard base={[592, 404]} tip={[648, 148]} half={48} late={.2} />
  <Shard base={[512, 404]} tip={[512, 84]} half={60} late={0} />
  <S d={fluff(512, 396, 216, 24, 22)} fill={SNOW_D} />
  <path d={fluff(512, 388, 206, 15, 16)} fill={SNOW} />
</>

const penguin = <g className="dca-polar-hop" style={origin(512, 406)}>
  {mirrored(<S d="M446 386H500Q510 412 482 414H438Q420 408 446 386Z" fill={ORANGE} stroke={14} />)}
  {mirrored(<g className="dca-polar-flipper" style={origin(404, 262)}><S d="M420 236C372 262 338 316 340 352C342 372 364 370 376 358C400 336 420 318 432 296Z" fill={NAVY} /></g>)}
  <S d="M512 120C606 120 638 196 640 284C642 364 600 404 512 404S382 364 384 284C386 196 418 120 512 120Z" fill={NAVY} />
  <path d="M512 200C532 168 602 172 604 236C604 264 614 290 614 316C614 372 570 392 512 392S410 372 410 316C410 290 420 264 420 236C422 172 492 168 512 200Z" fill={SNOW} />
  <g className="dca-polar-blink" style={origin(512, 244)}><circle cx="466" cy="244" r="15" fill={NAVY} /><circle cx="558" cy="244" r="15" fill={NAVY} /></g>
  <path d="M482 262Q512 250 542 262Q536 296 512 298Q488 296 482 262Z" fill={ORANGE} />
</g>

const GLOW = '#8fe6ff'
const frostLeft = poly([240, 440], [470, 440], [530, 520], [470, 590], [540, 660], [480, 730], [520, 800], [240, 800])
const frostRight = poly([784, 440], [470, 440], [530, 520], [470, 590], [540, 660], [480, 730], [520, 800], [784, 800])
const frostVisor = <FaceplateSurface id="frost-visor" fill="#152a42">
  {mirrored(<path d={poly([300, 470], [452, 470], [404, 506], [372, 498], [352, 556], [330, 560], [300, 640])} fill={ICE_M} />)}
  {mirrored(<path d={poly([300, 774], [300, 690], [336, 716], [352, 752], [420, 774])} fill={ICE} />)}
  <g className="dca-polar-frost-l"><path d={frostLeft} fill={ICE} /><path d={poly([240, 440], [470, 440], [380, 560], [420, 680], [240, 800])} fill={SNOW} /></g>
  <g className="dca-polar-frost-r"><path d={frostRight} fill={ICE_M} /><path d={poly([784, 440], [600, 440], [660, 580], [600, 700], [784, 800])} fill={ICE} /></g>
</FaceplateSurface>
const frostEyes = <g className="dca-polar-eyes">
  <FaceplateLayer expression="neutral">{[420, 604].map(x => <rect key={x} x={x - 30} y="574" width="60" height="96" rx="30" fill={GLOW} />)}</FaceplateLayer>
  <FaceplateLayer expression="happy"><path d="M384 648Q420 588 456 648M568 648Q604 588 640 648" stroke={GLOW} strokeWidth="28" strokeLinecap="round" fill="none" /></FaceplateLayer>
  <FaceplateLayer expression="operator">{[420, 604].map(x => <rect key={x} x={x - 34} y="604" width="68" height="42" rx="21" fill={GLOW} />)}</FaceplateLayer>
  <FaceplateLayer expression="sleep"><path className="dca-fx-breathe" d="M388 632Q420 652 452 632M572 632Q604 652 636 632" stroke={GLOW} strokeWidth="20" strokeLinecap="round" fill="none" opacity=".8" /></FaceplateLayer>
</g>

const spikes: [number, number, number][] = [[352, 84, 38], [438, 148, 46], [534, 184, 50], [624, 112, 42], [690, 62, 30]]
const icicles = <>
  <g transform="translate(534 1000)"><g className="dca-fx dca-polar-drip"><S d="M0-30C12-8 20 2 20 14A20 20 0 0 1-20 14C-20 2-12-8 0-30Z" fill={ICE_M} stroke={14} /></g></g>
  {spikes.map(([x, len, half]) => <Facets key={x} outline={poly([x - half, 800], [x + half, 800], [x + half * .55, 800 + len * .55], [x, 812 + len], [x - half * .55, 800 + len * .55])} planes={[
    [poly([x - half, 800], [x + half * .2, 800], [x, 812 + len], [x - half * .55, 800 + len * .55]), ICE_M],
    [poly([x + half * .2, 800], [x + half, 800], [x + half * .55, 800 + len * .55], [x, 812 + len]), ICE_D],
  ]} />)}
  <S d={fluff(512, 802, 206, 18, 18)} fill={SNOW_D} stroke={16} />
  <path d={fluff(512, 797, 198, 11, 12)} fill={SNOW} />
</>

const arm = 'M0 0V-50M0-26L-17-43M0-26L17-43'
const Flake = ({ r, fill }: { r: number; fill: string }) => <g transform={`scale(${r})`} strokeLinecap="round" strokeLinejoin="round">
  {['#fff', fill].map((stroke, i) => <g key={stroke} stroke={stroke} strokeWidth={i ? 13 : 32}>{[0, 60, 120, 180, 240, 300].map(a => <path key={a} d={arm} transform={`rotate(${a})`} />)}</g>)}
</g>
const blizzard: [number, number, number][] = [[-20, 380, 1.1], [18, 430, .75], [58, 400, 1], [100, 430, .8], [142, 380, 1.05], [184, 360, .75], [222, 410, 1], [262, 430, .8], [304, 420, 1]]

function SnowGlobe() {
  const id = useClipId()
  return <>
    <g className="dca-fx dca-polar-storm" style={origin(512, 590)}>
      {blizzard.map(([a, d, r]) => <g key={a} transform={`translate(${n1(512 + d * Math.sin(a * Math.PI / 180))} ${n1(590 - d * .92 * Math.cos(a * Math.PI / 180))})`}><Flake r={r} fill={r > .9 ? ICE_D : ICE_M} /></g>)}
    </g>
    <g transform="translate(206 660)"><g className="dca-polar-globe">
      <defs>
        <clipPath id={id}><circle cy="-112" r="122" /></clipPath>
        <linearGradient id={`${id}-sky`} x1="0" y1="-234" x2="0" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor={NAVY} /><stop offset=".55" stopColor="#2f6e9c" /><stop offset="1" stopColor="#6fd0c0" /></linearGradient>
      </defs>
      <circle cy="-112" r="122" fill={`url(#${id}-sky)`} stroke="#fff" strokeWidth="18" paintOrder="stroke fill" />
      <g clipPath={`url(#${id})`}>
        <path d="M0-204L56-122H34L72-62H-72L-34-122H-56Z" fill="#1f7f78" />
        <path d="M0-204L36-152Q18-138 0-150T-36-152ZM-34-122H34L52-94Q26-78 0-92T-52-94Z" fill={SNOW} />
        <path d="M-130-58Q-60-92 0-66T130-62V20H-130Z" fill={SNOW} />
        <g className="dca-polar-inner" style={origin(0, -112)} fill="#fff"><circle cx="-76" cy="-128" r="11" /><circle cx="70" cy="-168" r="12" /><circle cx="-52" cy="-196" r="9" /><circle cx="86" cy="-98" r="9" /><circle cx="-92" cy="-76" r="8" /></g>
      </g>
      <path d="M-88-146C-80-178-60-198-36-208" stroke="#fff" strokeWidth="15" strokeLinecap="round" fill="none" opacity=".85" />
      <S d="M-82-26H82L100 30Q102 48 84 48H-84Q-102 48-100 30Z" fill={ORANGE} /><path d="M-94 12H94L100 30Q102 48 84 48H-84Q-102 48-100 30Z" fill={ORANGE_D} />
    </g></g>
  </>
}

const frozenFish = <g transform="translate(206 560) rotate(-9)"><g className="dca-polar-cube">
  <S d="M-84-112H84Q112-112 112-84V84Q112 112 84 112H-84Q-112 112-112 84V-84Q-112-112-84-112Z" fill={ICE_M} />
  <path d="M-84-112H84Q104-112 110-96L-96 110Q-112 104-112 84V-84Q-112-112-84-112Z" fill={ICE} />
  <g className="dca-polar-fish">
    <path d="M30 4C62-30 82-44 92-40C86-12 86 16 92 46C80 48 60 34 30 4Z" fill={ORANGE_D} />
    <path d="M-82 4C-58-42 18-50 52 4C18 56-58 50-82 4Z" fill={ORANGE} />
    <circle cx="-38" cy="-6" r="12" fill={NAVY} />
  </g>
  <path d="M-86-58Q-86-86-58-86" stroke="#fff" strokeWidth="16" strokeLinecap="round" fill="none" />
  <path d="M84 40V60Q84 84 60 84" stroke={ICE_D} strokeWidth="14" strokeLinecap="round" fill="none" />
</g></g>

const hockeyStick = <g transform="translate(236 640) rotate(-12)"><g className="dca-polar-stick">
  <S d="M-20-360Q-20-374-6-374H6Q20-374 20-360V120Q20 168-26 176L-138 196Q-166 198-166 170T-142 140L-46 124Q-20 120-20 96Z" fill={RED} />
  <path d="M-20-360Q-20-374-6-374H6Q20-374 20-360V-236H-20Z" fill={NAVY} />
  <path d="M-80 130L-58 182L-138 196Q-166 198-166 170T-142 140Z" fill={NAVY} />
  <path d="M-20-60H20V-16H-20Z" fill={SNOW} />
</g></g>

const tail = 'M396 620C420 520 440 440 430 366C318 380 140 330 36 124C26 100 46 78 74 86C232 132 424 124 512 252C600 124 792 132 950 86C978 78 998 100 988 124C884 330 706 380 594 366C584 440 604 520 628 620Z'
const splashes: [number, number, number, number][] = [[622, 280, 1.1, .05], [706, 200, .9, .1], [806, 170, 1.2, 0], [904, 220, .9, .08], [984, 310, 1.3, .03]]
const whaleTail = <>
  {splashes.map(([x, y, r, late]) => <g key={x} transform={`translate(${x} ${y}) rotate(${(x - 806) / 9}) scale(${r})`}>
    <g className="dca-fx dca-polar-splash" style={{ animationDelay: `${late}s` }}><S d="M0-62C22-22 36-4 36 20A36 36 0 0 1-36 20C-36-4-22-22 0-62Z" fill={ICE_M} stroke={16} /></g>
  </g>)}
  <g transform="translate(806 500) rotate(15) scale(.6) translate(-512 -560)"><g className="dca-polar-tail" style={origin(512, 560)}>
    <S d={tail} fill={NAVY} />
    <path d="M512 300C610 176 790 172 940 128C838 312 690 346 568 332C558 420 572 510 590 620H434C452 510 466 420 456 332C334 346 186 312 84 128C234 172 414 176 512 300Z" fill={NAVY_L} />
    <Detail><path d="M180 206C250 256 330 280 406 284M844 206C774 256 694 280 618 284" stroke={ICE_M} strokeWidth="18" strokeLinecap="round" fill="none" opacity=".8" /></Detail>
  </g></g>
</>

const plates: [string, string, Pt][] = [
  [poly([120, 380], [420, 380], [380, 480], [250, 560], [120, 520]), SNOW, [150, 400]],
  [poly([420, 380], [660, 380], [620, 500], [380, 480]), ICE, [530, 390]],
  [poly([660, 380], [900, 380], [900, 560], [760, 540], [620, 500]), SNOW, [870, 400]],
  [poly([120, 520], [250, 560], [340, 660], [280, 760], [120, 700]), ICE, [130, 620]],
  [poly([900, 560], [760, 540], [680, 680], [770, 760], [900, 720]), ICE, [890, 640]],
  [poly([120, 700], [280, 760], [340, 660], [480, 740], [440, 860], [120, 860]), SNOW, [200, 850]],
  [poly([480, 740], [680, 680], [770, 760], [900, 720], [900, 860], [440, 860]), SNOW, [700, 850]],
]
const cracks = 'M120 520L250 560L380 480L420 380M380 480L620 500L660 380M620 500L760 540L900 560M250 560L340 660L280 760L120 700M760 540L680 680L770 760L900 720M340 660L480 740L440 860M480 740L680 680'
const glacier = <>
  <rect width="1024" height="1024" fill={ICE_M} />
  <path d={poly([120, 380], [400, 380], [250, 560], [120, 520])} fill={ICE} />
  <path d={poly([120, 560], [250, 560], [300, 700], [120, 760])} fill="#6fb3e0" />
  <path d={poly([560, 380], [700, 380], [640, 520], [470, 520])} fill={ICE} />
  <path d={poly([760, 470], [900, 420], [900, 640], [740, 700])} fill={ICE_D} />
  <path d={poly([240, 860], [300, 700], [460, 760], [420, 860])} fill={ICE_D} />
  <path d={poly([560, 860], [640, 740], [800, 740], [760, 860])} fill={ICE} />
  {plates.map(([d, fill, [x, y]], i) => <g key={i} className="dca-fx dca-polar-plate" style={{ ...origin(x, y), animationDelay: `${(i * 5 % 7) * .09}s` }}><path d={d} fill={fill} stroke={fill} strokeWidth="3" /></g>)}
  <path className="dca-fx dca-polar-crack" d={cracks} stroke={ICE_D} strokeWidth="13" strokeLinejoin="round" strokeLinecap="round" fill="none" />
  <g className="dca-fx dca-fx-sheen" fill="#fff"><path d="M120 834 420 408H500L200 834Z" opacity=".45" /></g>
</>

const drift = 'M120 360H904V560C880 590 846 584 836 556C826 530 800 528 790 552C778 584 738 574 742 534C744 500 716 470 690 478C664 486 664 530 634 528C606 526 612 474 580 466C548 460 540 496 512 494C484 492 482 456 450 458C420 460 420 512 390 514C360 516 356 474 330 476C300 480 286 508 284 540C282 590 244 596 234 560C226 532 202 534 196 562C186 598 146 594 120 564Z'
const snowfall = <>
  <path d={drift} fill={ICE_M} transform="translate(0 15)" /><path d={drift} fill={SNOW} />
  <path d="M120 806C220 786 300 812 400 804S640 780 760 806L904 790V880H120Z" fill={SNOW} />
</>

export function PolarHeadDecoration({ id }: { id: HeadId }) {
  return id === 'ice-crown' ? iceCrown : id === 'penguin' ? penguin : null
}

export function PolarFaceDecoration({ id }: { id: FaceId }) {
  return id === 'icicles' ? icicles : null
}

export function PolarFaceplatePlate({ id }: { id: FaceId }) {
  return id === 'frost-visor' ? frostVisor : null
}

export function PolarFaceplateEyes({ id }: { id: FaceId }) {
  return id === 'frost-visor' ? frostEyes : null
}

export function PolarHandDecoration({ id }: { id: HandId }) {
  switch (id) {
    case 'snow-globe': return <SnowGlobe />
    case 'frozen-fish': return frozenFish
    case 'hockey-stick': return hockeyStick
    default: return null
  }
}

export function PolarBackDecoration({ id }: { id: BackId }) {
  return id === 'whale-tail' ? whaleTail : null
}

export function PolarSkinOverlay({ id }: { id: SkinId }) {
  return id === 'snowfall' ? <g data-skin-overlay={id}>{snowfall}</g> : null
}

export function polarSkinPaint(id: SkinId): BodyPaint | undefined {
  return id === 'glacier' ? {
    shadow: paintMaterials[id].shadow,
    render: paintId => <linearGradient id={paintId} x1="279" y1="766" x2="736" y2="334" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor={ICE_D} /><stop offset=".5" stopColor={ICE_M} /><stop offset="1" stopColor={ICE} />
    </linearGradient>,
  } : undefined
}

export function PolarSkinPaintSurface({ id }: { id: SkinId }) {
  return id === 'glacier' ? glacier : null
}
