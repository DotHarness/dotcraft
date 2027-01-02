import type { CSSProperties, ReactNode } from 'react'
import { Detail, FaceplateLayer, FaceplateSurface, Silhouette as S, mirrored, origin, useClipId } from '../DecorationShapes.js'
import type { BackId, FaceId, HandId, HeadId, SkinId } from '../items.js'
import type { BodyPaint } from '../MascotRig.js'
import { paintMaterials } from '../paintMaterials.js'
import { closed, blot, ribbon, between, polar, leafAt, n1, type Pt } from './inkGeometry.js'

const INK = '#1f242c', INK_M = '#59616c', INK_L = '#a7aeb5'
const JADE = '#a8c9b6', JADE_D = '#7aa48d', CLAY = '#95493a', CLAY_D = '#6d3127', GLAZE = '#dfe9f3', COBALT = '#2450a6'
const PAPER = '#f4eddd', WASH = '#dcd4c2', CINNABAR = '#cf3b2c', CINNABAR_D = '#9c261c'

const overhead = (deg: number): Pt => [512 + 424 * Math.sin(deg * Math.PI / 180), 486 - 404 * Math.cos(deg * Math.PI / 180)]
const around = (deg: number): Pt => {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), r = (Math.abs(c / 262) ** 5 + Math.abs(s / 192) ** 5) ** -.2
  return [512 + r * c, 621 + r * s]
}

const strokeBody = ribbon(between(-78, 34, overhead), t => (t < .1 ? 50 + t * 800 : 130 - 58 * Math.sin((t - .1) * 2.4) + 9 * Math.sin(t * 21)) * (1 - .6 * Math.max(0, (t - .84) / .16) ** 2))
const strokeTail = [
  ribbon(between(14, 70, overhead), t => (38 * (1 - t) + 4) * Math.min(1, t * 4), t => 32 - t * 4),
  ribbon(between(14, 60, overhead), t => (30 * (1 - t) + 4) * Math.min(1, t * 4), t => -2 + t * 4),
  ribbon(between(14, 76, overhead), t => (28 * (1 - t) + 4) * Math.min(1, t * 4), t => -33 + t * 10),
]
const strokePath = [strokeBody, ...strokeTail]
const sweep = 'M84 440C96 250 260 82 512 82S928 250 940 470'
const bird = 'M-104-34C-74-72-26-62 0-8C26-62 74-72 104-34C66-42 26-18 0 34C-26-18-66-42-104-34Z'
const birds: [number, number, number, number][] = [[250, 170, .82, -14], [512, 76, 1.08, -4], [786, 176, .9, 14]]

function SpiritBrush() {
  const reveal = useClipId()
  return <>
    <defs><mask id={reveal} maskUnits="userSpaceOnUse" x="-60" y="-60" width="1144" height="700">
      <path className="dca-ink-reveal" d={sweep} pathLength="100" stroke="#fff" strokeWidth="200" fill="none" />
    </mask></defs>
    <g className="dca-fx dca-ink-stroke"><g mask={`url(#${reveal})`}>
      <g stroke="#fff" strokeWidth="30" strokeLinejoin="round">{strokePath.map(d => <path key={d} d={d} />)}</g>
      <g fill={INK}>{strokePath.map(d => <path key={d} d={d} />)}</g>
    </g></g>
    {birds.map(([x, y, scale, turn]) => <g key={x} transform={`translate(${x} ${y}) rotate(${turn}) scale(${scale})`}>
      <g className="dca-fx dca-ink-bird"><g className="dca-ink-wing"><S d={bird} fill={INK} stroke={26} /></g></g>
    </g>)}
    <g transform="translate(233 640) rotate(-8)">
      <g className="dca-ink-brush">
        <S d="M-20-250H20V150Q20 176 0 176T-20 150Z" fill={CINNABAR} />
        <path d="M4-250H20V150Q20 176 4 176Z" fill={CINNABAR_D} />
        <S d="M-36-262C-84-318-80-392-36-444C-16-468 4-490 20-522C36-474 70-424 70-364C70-322 54-290 36-262Z" fill={PAPER} />
        <path d="M-70-360C-46-330-24-384 4-356S50-334 70-364C70-424 36-474 20-522C4-490-16-468-36-444C-58-418-70-390-70-360Z" fill={INK} />
        <path d="M-40-392C-34-416-18-434-4-450" stroke={INK_M} strokeWidth="16" strokeLinecap="round" fill="none" />
        <S d="M-40-284H40V-236Q40-222 26-222H-26Q-40-222-40-236Z" fill={INK} stroke={14} />
      </g>
    </g>
  </>
}

const socket = 'M494 620C494 672 462 708 414 708C366 708 340 670 336 622C332 588 322 558 300 526C342 544 384 544 424 544C468 544 494 574 494 620Z'
const redFace = <>
  <rect x="300" y="470" width="424" height="304" fill={CINNABAR} />
  <path d="M512 462C548 500 548 540 512 584C476 540 476 500 512 462Z" fill={PAPER} />
  {mirrored(<path d={socket} fill={INK} />)}
</>
const blackFace = <>
  <rect x="300" y="470" width="424" height="304" fill={INK} />
  <path d="M474 504A39 39 0 1 0 550 504A46 46 0 0 1 474 504Z" fill={PAPER} />
  {mirrored(<path d="M466 556C454 512 394 500 318 540C372 530 408 538 432 560C446 576 472 576 466 556Z" fill={PAPER} />)}
</>
const whiteFace = <>
  <rect x="300" y="470" width="424" height="304" fill={PAPER} />
  <circle cx="512" cy="530" r="25" fill={CINNABAR} />
  {mirrored(<><path d={socket} fill={INK} /><circle cx="336" cy="738" r="32" fill={CINNABAR} opacity=".85" /></>)}
</>
const band = 'M-64 460C-40 520-84 570-58 630S-86 730-56 790H62C84 720 40 680 66 620S38 520 64 460Z'

function OperaPlate() {
  const id = useClipId()
  const turn = (step: 'a' | 'b' | 'c', art: ReactNode) => <>
    <defs><clipPath id={`${id}-${step}`}><rect className={`dca-ink-wipe dca-ink-wipe-${step}`} x="300" y="470" width="424" height="304" /></clipPath></defs>
    <g className="dca-fx" clipPath={`url(#${id}-${step})`}>{art}</g>
  </>
  return <FaceplateSurface id="opera-mask" fill={CINNABAR}>
    {redFace}
    {turn('a', blackFace)}{turn('b', whiteFace)}{turn('c', redFace)}
    <g className="dca-fx dca-ink-band"><path d={band} fill={INK} stroke={INK_M} strokeWidth="14" /></g>
  </FaceplateSurface>
}

const GLOW = '#fff6df'
const operaEyes = <g className="dca-ink-eyes">
  <FaceplateLayer expression="neutral">{[420, 604].map(x => <rect key={x} x={x - 28} y="580" width="56" height="88" rx="28" fill={GLOW} />)}</FaceplateLayer>
  <FaceplateLayer expression="happy"><path d="M386 646Q420 590 454 646M570 646Q604 590 638 646" stroke={GLOW} strokeWidth="27" strokeLinecap="round" fill="none" /></FaceplateLayer>
  <FaceplateLayer expression="operator">{[420, 604].map(x => <rect key={x} x={x - 32} y="610" width="64" height="40" rx="20" fill={GLOW} />)}</FaceplateLayer>
  <FaceplateLayer expression="sleep"><path className="dca-fx-breathe" d="M388 632Q420 652 452 632M572 632Q604 652 636 632" stroke={GLOW} strokeWidth="20" strokeLinecap="round" fill="none" opacity=".8" /></FaceplateLayer>
</g>

const peaks = {
  farLeft: 'M236 820C240 660 236 520 262 430C272 396 290 380 296 330C304 240 322 168 360 166C404 164 420 250 428 320C434 372 452 396 458 460C468 600 468 700 470 820Z',
  farRight: 'M590 820C598 660 606 540 630 450C640 410 656 396 664 356C674 312 694 290 720 292C752 294 764 340 776 392C786 440 812 460 818 530C826 640 828 730 830 820Z',
  nearLeft: 'M20 820C34 720 36 640 58 560C70 520 94 508 106 470C120 400 130 308 174 304C222 300 228 378 244 430C256 466 284 486 292 540C302 640 304 720 306 820Z',
  nearRight: 'M736 820C750 730 766 660 792 600C804 570 822 560 832 516C842 472 860 446 886 448C918 450 926 496 938 540C946 574 972 590 980 640C988 700 994 760 998 820Z',
}
const cloud = (d: string) => <S d={d} fill={PAPER} stroke={20} />

function InkPeaks() {
  const id = useClipId()
  const wash = (name: string, top: string, mid: string, y: number) => <linearGradient id={`${id}-${name}`} x1="0" y1={y} x2="0" y2="760" gradientUnits="userSpaceOnUse">
    <stop offset="0" stopColor={top} /><stop offset=".42" stopColor={mid} /><stop offset="1" stopColor={PAPER} />
  </linearGradient>
  const peak = (name: keyof typeof peaks, wash: string) => <g className={`dca-ink-peak dca-ink-peak-${name}`}><S d={peaks[name]} fill={`url(#${id}-${wash})`} /></g>
  return <>
    <defs>
      {wash('far', INK_M, INK_L, 170)}{wash('near', INK, INK_M, 300)}{wash('low', INK, INK_M, 440)}
      <clipPath id={id}><rect x="-60" y="-120" width="1144" height="880" /></clipPath>
    </defs>
    <g clipPath={`url(#${id})`}>
      <g className="dca-ink-sun" style={origin(806, 250)}><circle cx="806" cy="250" r="98" fill={CINNABAR} stroke="#fff" strokeWidth="18" paintOrder="stroke fill" /></g>
      {peak('farLeft', 'far')}{peak('farRight', 'far')}{peak('nearLeft', 'near')}{peak('nearRight', 'low')}
    </g>
    <g className="dca-ink-mist-l">{cloud('M26 806C-30 806-38 744 4 734C2 682 62 656 98 690C118 650 184 656 192 704C240 692 284 726 262 806Z')}</g>
    <g className="dca-ink-mist-r">{cloud('M760 806C736 752 772 712 814 728C822 674 888 656 916 696C952 670 1006 692 1004 738C1046 748 1044 806 994 806Z')}</g>
  </>
}

const DROP: Pt = [300, 440]
const wash = (r: number, seed: number, fill: string, rim: string, className: string) =>
  <path className={className} d={blot(...DROP, r, seed)} fill={fill} stroke={rim} strokeWidth="12" style={origin(...DROP)} />

const leftArm = (t: number) => Math.exp(-(((t - .43) / .17) ** 2))
const ring = between(-62, -322, around)
const ringBody = ribbon(ring, t => (84 + 92 * leftArm(t) + 8 * Math.sin(t * 19)) * Math.min(1, .3 + t * 12), t => -24 * leftArm(t))
const ringBleed = ribbon(between(-46, -334, around), t => 124 + 92 * leftArm(t) + 12 * Math.sin(t * 13), t => -24 * leftArm(t))
const ringTail = ([[20, -350], [-4, -338], [-24, -346]] as const).map(([o, end]) => ribbon(between(-312, end, around), t => 24 * (1 - t) + 4, () => o))
const ringPath = `M${Array.from({ length: 41 }, (_, i) => around(-34 - i * 8).map(n1).join(' ')).join('L')}`

function InkWashSurface() {
  const reveal = useClipId()
  return <>
    <defs><mask id={reveal} maskUnits="userSpaceOnUse" x="100" y="300" width="824" height="640">
      <path className="dca-ink-ring" d={ringPath} pathLength="100" stroke="#fff" strokeWidth="250" fill="none" />
    </mask></defs>
    <rect width="1024" height="1024" fill={WASH} />
    <g mask={`url(#${reveal})`}>
      <path d={ringBleed} fill={INK_L} opacity=".7" />
      <path d={ringBody} fill={INK} />
      <g fill={INK}>{ringTail.map(d => <path key={d} d={d} />)}</g>
    </g>
    <g className="dca-fx dca-ink-bloom">
      {wash(760, .6, '#b4b8ba', '#9a9fa4', 'dca-ink-bloom-a')}
      {wash(740, 2.1, '#69717b', INK_M, 'dca-ink-bloom-b')}
      {wash(720, 5.2, INK, INK, 'dca-ink-bloom-c')}
    </g>
    <g className="dca-ink-seal" style={origin(791, 590)}>
      <rect x="754" y="553" width="74" height="74" rx="14" fill={CINNABAR} />
      <path d="M774 572H808M791 572V608M770 608H812" stroke={PAPER} strokeWidth="11" strokeLinecap="round" />
    </g>
  </>
}

const hat = 'M512 128C538 128 550 150 568 182C640 300 760 370 882 408C912 418 910 452 880 452C760 438 640 432 512 432S264 438 144 452C114 452 112 418 142 408C264 370 384 300 456 182C474 150 486 128 512 128Z'
const drop = 'M0-36C14-10 24 4 24 18A24 24 0 0 1-24 18C-24 4-14-10 0-36Z'
const drips: [number, number, number][] = [[150, 474, 0], [188, 470, .5], [874, 474, .22], [836, 470, .72]]

function BambooHat() {
  const id = useClipId()
  return <>
    <defs><linearGradient id={id} x1="0" y1="150" x2="0" y2="450" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor={PAPER} /><stop offset=".3" stopColor={WASH} /><stop offset=".66" stopColor={INK_M} /><stop offset="1" stopColor={INK} />
    </linearGradient></defs>
    {drips.map(([x, y, late]) => <g key={x} transform={`translate(${x} ${y})`}>
      <g className="dca-fx dca-ink-drip" style={{ animationDelay: `${late}s` }}><S d={drop} fill={INK} stroke={16} /></g>
    </g>)}
    <g className="dca-ink-hat" style={origin(512, 430)}>
      <S d={hat} fill={`url(#${id})`} />
      <Detail><path d="M500 190C460 300 380 380 300 424M524 190C564 300 644 380 724 424M512 190V424" stroke={INK} strokeWidth="9" strokeLinecap="round" fill="none" opacity=".38" /></Detail>
      <S d="M512 92C540 92 556 112 556 134S538 172 512 172S468 156 468 134S484 92 512 92Z" fill={CINNABAR} stroke={16} />
    </g>
  </>
}

const streamer = (lift: number, reach: number) => ribbon(t => [540 + reach * t, 318 + lift * t + 46 * Math.sin(t * 5.4)] as const, t => 50 - 12 * Math.sin(t * 3))
const streamers = <>
  <g className="dca-ink-streamer" style={origin(540, 318)}><S d={streamer(190, 350)} fill={CINNABAR_D} /></g>
  <g className="dca-ink-streamer dca-ink-streamer-b" style={origin(540, 318)}><S d={streamer(40, 376)} fill={CINNABAR} /></g>
</>
const jadeCrown = <>
  <S d="M340 408C346 338 418 296 512 296S678 338 684 408C604 418 420 418 340 408Z" fill={INK} />
  <rect x="306" y="240" width="412" height="36" rx="18" fill={CINNABAR} stroke="#fff" strokeWidth="18" paintOrder="stroke fill" />
  <circle cx="306" cy="258" r="30" fill={CINNABAR} stroke="#fff" strokeWidth="18" paintOrder="stroke fill" />
  <S d="M420 336C400 282 394 226 402 176C426 184 446 198 460 216C470 180 488 148 512 124C536 148 554 180 564 216C578 198 598 184 622 176C630 226 624 282 604 336C564 348 460 348 420 336Z" fill={JADE} />
  <path d="M420 336C415 322 411 309 408 296C462 312 562 312 616 296C613 309 609 322 604 336C564 348 460 348 420 336Z" fill={JADE_D} />
  <circle cx="512" cy="242" r="24" fill={CINNABAR} />
</>

const cord = 'M300 794Q404 838 512 812Q620 838 724 794'
const jadeDisc = <>
  <path d={cord} stroke="#fff" strokeWidth="40" strokeLinecap="round" fill="none" />
  <path d={cord} stroke={CINNABAR} strokeWidth="22" strokeLinecap="round" fill="none" />
  <g className="dca-ink-disc" style={origin(512, 800)}>
    <S d="M476 890H548L570 962Q512 980 454 962Z" fill={CINNABAR} />
    <path d="M436 838a76 76 0 1 0 152 0a76 76 0 1 0-152 0ZM488 838a24 24 0 1 0 48 0a24 24 0 1 0-48 0Z" fillRule="evenodd" fill={JADE} stroke="#fff" strokeWidth="18" paintOrder="stroke fill" />
    <path d="M462 820C472 798 492 786 516 786" stroke={PAPER} strokeWidth="14" strokeLinecap="round" fill="none" />
    <path d="M512 768V816" stroke={CINNABAR} strokeWidth="20" strokeLinecap="round" />
  </g>
</>

const RIBS = 6, SPREAD = 15, FIRST = -54
const ridgeline = [150, 176, 214, 168, 150, 178, 142]
const rib = (i: number) => {
  const a = FIRST + i * SPREAD, b = a + SPREAD
  return {
    leaf: `M${polar(a, 104)}L${polar(a, 262)}L${polar(b, 262)}L${polar(b, 104)}Z`,
    stick: `M${polar(a + 3, 0)}L${polar(a + 3, 110)}L${polar(b - 3, 110)}L${polar(b - 3, 0)}Z`,
    hill: `M${polar(a, 104)}L${polar(a, ridgeline[i]!)}L${polar(b, ridgeline[i + 1]!)}L${polar(b, 104)}Z`,
  }
}
const ribs = Array.from({ length: RIBS }, (_, i) => rib(i))
const folding = (i: number) => ({ '--dca-ink-fold': `${(RIBS / 2 - .5 - i) * SPREAD}deg` }) as CSSProperties

const foldingFan = <g transform="translate(233 656) scale(1.14)">
  <g className="dca-ink-fan">
    {ribs.map(({ leaf, stick }, i) => <g key={i} className="dca-ink-rib" style={folding(i)}><path d={`${leaf}${stick}`} stroke="#fff" strokeWidth="26" strokeLinejoin="round" /></g>)}
    {ribs.map(({ leaf, stick, hill }, i) => <g key={i} className="dca-ink-rib" style={folding(i)}>
      <path d={stick} fill={i % 2 ? CINNABAR : CINNABAR_D} /><path d={leaf} fill={i % 2 ? WASH : PAPER} /><path d={hill} fill={i % 2 ? INK : INK_M} />
      {i === 4 && <circle cx="50.9" cy="-212" r="20" fill={CINNABAR} />}
    </g>)}
    <circle r="20" fill={INK} stroke="#fff" strokeWidth="12" paintOrder="stroke fill" />
  </g>
</g>

const steam = 'M0 0C-34-34 26-58 0-96C-16-120 2-140 14-152'
const teapot = <g transform="translate(204 648)">
  {([[-34, 0], [26, .9]] as const).map(([x, late]) => <g key={x} transform={`translate(${x} -226)`}><g className="dca-ink-steam" style={{ animationDelay: `${-late * 1.6}s` }}>
    <path d={steam} stroke="#fff" strokeWidth="40" strokeLinecap="round" fill="none" /><path d={steam} stroke={INK_L} strokeWidth="20" strokeLinecap="round" fill="none" />
  </g></g>)}
  <path d="M84-134C150-152 158-58 84-56" stroke="#fff" strokeWidth="52" strokeLinecap="round" fill="none" />
  <S d="M-76-62C-118-72-128-114-160-146L-126-164C-104-142-92-120-66-112Z" fill={CLAY} />
  <path d="M84-134C150-152 158-58 84-56" stroke={CLAY} strokeWidth="28" strokeLinecap="round" fill="none" />
  <g className="dca-ink-lid"><S d="M-26-196A26 26 0 1 1 26-196C60-190 74-176 78-156H-78C-74-176-60-190-26-196Z" fill={CLAY_D} /></g>
  <S d="M-84-160H84C112-128 112-64 76-26C60-8-60-8-76-26C-112-64-112-128-84-160Z" fill={CLAY} />
  <path d="M-100-76C-98-58-90-40-76-26C-60-8 60-8 76-26C90-40 98-58 100-76C60-52-60-52-100-76Z" fill={CLAY_D} />
  <path d="M-62-134C-76-116-78-98-74-84" stroke="#c98471" strokeWidth="16" strokeLinecap="round" fill="none" />
</g>

const scrollSheet = 'M0-470H250V-96H0Z'
function PaintedScroll() {
  const id = useClipId()
  return <g transform="translate(520 612) rotate(36)">
    <defs><clipPath id={id}><path d={scrollSheet} /></clipPath></defs>
    <g className="dca-ink-sheet">
      <S d={scrollSheet} fill={PAPER} />
      <g clipPath={`url(#${id})`}>
        <path d="M60-96C66-180 76-330 120-338S160-270 180-270S214-200 224-96Z" fill={INK} />
        <circle cx="170" cy="-400" r="36" fill={CINNABAR} />
      </g>
      <path d="M0-470H100V-96H0Z" fill={INK_L} opacity=".5" />
    </g>
    <S d="M-46-562H46V-500H-46ZM-46 380H46V442H-46Z" fill={INK} />
    <S d="M-80-514H80V394H-80Z" fill={PAPER} />
    <path d="M26-514H80V394H26Z" fill={WASH} />
    <path d="M-80-440H80V-380H-80Z" fill={CINNABAR} />
  </g>
}

const stalk = ['M774 900 796 706H842L826 900Z', 'M798 690 820 500H866L844 690Z', 'M822 484 846 306H888L868 484Z', 'M848 290 868 150H906L890 290Z']
const spray = (x: number, y: number, leaves: [number, number, string][], late: number) => <g className="dca-ink-leaves" style={{ ...origin(x, y), animationDelay: `${late}s` }}>
  {leaves.map(([deg, len]) => <path key={deg} d={leafAt(x, y, len, 64, deg)} stroke="#fff" strokeWidth="20" strokeLinejoin="round" />)}
  {leaves.map(([deg, len, fill]) => <path key={deg} d={leafAt(x, y, len, 64, deg)} fill={fill} />)}
</g>
const inkBamboo = <>
  {stalk.map(d => <S key={d} d={d} fill={INK_M} />)}
  {spray(866, 300, [[-160, 236, INK_M], [-196, 216, INK], [-232, 130, INK]], -1.2)}
  {spray(846, 498, [[24, 150, INK], [62, 176, INK_M]], 0)}
  {spray(886, 160, [[-128, 150, INK], [-172, 190, INK_M]], -2)}
</>

const peony = (x: number, y: number, r: number) => <g className="dca-ink-peony" style={origin(x, y)}>
  <path d={closed(Array.from({ length: 40 }, (_, i) => { const a = i / 40 * Math.PI * 2, d = r * (1 + .16 * Math.sin(a * 6)); return [x + d * Math.cos(a), y + d * Math.sin(a)] as const }))} fill={COBALT} />
  <circle cx={x} cy={y} r={r * .52} fill={GLAZE} /><circle cx={x} cy={y} r={r * .28} fill={COBALT} />
</g>
const petalRow = (half: number, top: number) => Array.from({ length: 4 }, (_, i) => {
  const x = 512 + (i - 1.5) * 112
  return `M${x - half} 850V${top + 44}C${x - half} ${top + 18} ${x - half * .4} ${top + 14} ${x} ${top}C${x + half * .4} ${top + 14} ${x + half} ${top + 18} ${x + half} ${top + 44}V850Z`
}).join('')
const porcelainPattern = <>
  <rect width="1024" height="1024" fill={GLAZE} />
  <rect x="243" y="408" width="538" height="426" rx="138" stroke={COBALT} strokeWidth="44" fill="none" />
  <path d={petalRow(50, 766)} fill={COBALT} />
  <path d="M140 500H290V700H140ZM734 500H884V700H734Z" fill={GLAZE} />
  {peony(233, 600, 54)}{peony(791, 600, 54)}
  <g className="dca-fx dca-fx-sheen" fill="#fff"><path d="M120 834 420 408H500L200 834Z" opacity=".5" /><path d="M230 834 530 408H556L256 834Z" opacity=".7" /></g>
</>

export function InkHeadDecoration({ id }: { id: HeadId }) {
  return id === 'bamboo-hat' ? <BambooHat /> : id === 'jade-crown' ? jadeCrown : null
}

export function hasInkHeadBack(id: string): boolean { return id === 'jade-crown' }

export function InkHeadBackDecoration({ id }: { id: HeadId }) {
  return hasInkHeadBack(id) ? streamers : null
}

export function InkFaceDecoration({ id }: { id: FaceId }) {
  return id === 'jade-disc' ? jadeDisc : null
}

export function InkFaceplatePlate({ id }: { id: FaceId }) {
  return id === 'opera-mask' ? <OperaPlate /> : null
}

export function InkFaceplateEyes({ id }: { id: FaceId }) {
  return id === 'opera-mask' ? operaEyes : null
}

export function InkHandDecoration({ id }: { id: HandId }) {
  switch (id) {
    case 'spirit-brush': return <SpiritBrush />
    case 'folding-fan': return foldingFan
    case 'clay-teapot': return teapot
    default: return null
  }
}

export function InkBackDecoration({ id }: { id: BackId }) {
  switch (id) {
    case 'ink-peaks': return <InkPeaks />
    case 'painted-scroll': return <PaintedScroll />
    case 'ink-bamboo': return inkBamboo
    default: return null
  }
}

const gradient = (stops: ReactNode) => (paintId: string) =>
  <linearGradient id={paintId} x1="279" y1="766" x2="736" y2="334" gradientUnits="userSpaceOnUse">{stops}</linearGradient>

export function inkSkinPaint(id: SkinId): BodyPaint | undefined {
  switch (id) {
    case 'ink-wash': return {
      shadow: paintMaterials[id].shadow,
      render: gradient(<>
        <stop offset="0" stopColor="#2b3038" /><stop offset=".3" stopColor={INK_M} /><stop offset=".52" stopColor={INK_L} />
        <stop offset=".68" stopColor={WASH} /><stop offset="1" stopColor={WASH} />
      </>),
    }
    case 'porcelain': return {
      shadow: paintMaterials[id].shadow,
      render: gradient(<>
        <stop offset="0" stopColor={COBALT} /><stop offset=".3" stopColor="#8fb0da" /><stop offset=".6" stopColor={GLAZE} /><stop offset="1" stopColor={GLAZE} />
      </>),
    }
    default: return undefined
  }
}

export function InkSkinPaintSurface({ id }: { id: SkinId }) {
  return id === 'ink-wash' ? <InkWashSurface /> : id === 'porcelain' ? porcelainPattern : null
}
