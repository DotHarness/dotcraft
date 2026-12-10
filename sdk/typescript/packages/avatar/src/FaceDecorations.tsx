import { useId, type CSSProperties, type ReactNode } from 'react'
import type { FaceId, Zone } from './items.js'
import { itemOf } from './items.js'
import type { Faceplate } from './MascotRig.js'
import { Detail, FaceplateLayer, FaceplateSurface, Glow, Silhouette as S, useClipId } from './DecorationShapes.js'
import { CostumeFaceDecoration, StarryVisorEyes, StarryVisorPlate } from './CostumeDecorations.js'
import { CyberpunkFaceDecoration, CyberpunkFaceplateEyes, CyberpunkFaceplatePlate } from './series/CyberpunkDecorations.js'
import { ArcaneFaceDecoration, ArcaneFaceplateEyes, ArcaneFaceplatePlate } from './series/ArcaneDecorations.js'
import { SteampunkFaceDecoration, SteampunkFaceplateEyes, SteampunkFaceplatePlate } from './series/SteampunkDecorations.js'

const snorkelTube = 'M792 458V372q0-30 28-40'
const mark = 'var(--dca-held-mark, #3161f7)'
const plaster = 'M734 390h132a20 20 0 0 1 0 40H734a20 20 0 0 1 0-40Z'
const heart = 'M800 456C772 436 738 412 738 378A31 31 0 0 1 800 378A31 31 0 0 1 862 378C862 412 828 436 800 456Z'
const candy = ['#f2a0b4', '#f6d365', '#8fd6b4', '#b9a4f0']
const beads = Array.from({ length: 7 }, (_, i) => {
  const t = i / 6
  return { x: 392 + 240 * t, y: 806 + 80 * t * (1 - t), r: i === 3 ? 30 : 23, fill: i === 3 ? '#f06a92' : candy[i % 4] }
})
const sheriffPoint = (r: number, i: number) => [512 + r * Math.cos((i * 30 - 90) * Math.PI / 180), 836 + r * Math.sin((i * 30 - 90) * Math.PI / 180)]
const sheriff = `M${Array.from({ length: 12 }, (_, i) => sheriffPoint(i % 2 ? 38 : 68, i).map(v => v.toFixed(1)).join(' ')).join('L')}Z`
const sheriffTips = Array.from({ length: 6 }, (_, i) => sheriffPoint(68, i * 2))
const rosettePoint = (r: number, i: number) => `${(512 + r * Math.cos(i * Math.PI / 5)).toFixed(1)} ${(834 + r * Math.sin(i * Math.PI / 5)).toFixed(1)}`
const rosette = `M${rosettePoint(40, 0)}${Array.from({ length: 10 }, (_, i) => `A13 13 0 0 1 ${rosettePoint(40, i + 1)}`).join('')}Z`
const pleats = Array.from({ length: 10 }, (_, i) => `M${rosettePoint(30, i)}L${rosettePoint(42, i)}`).join('')
const crystal = 'M512 814c12 14 26 28 26 40a26 26 0 0 1-52 0c0-12 14-26 26-40Z'

export function FaceDecoration({ id }: { id: FaceId }) {
  switch (id) {
    case 'headlamp': return <>
      <path d="M300 436h424" stroke="#3c4658" strokeWidth="20" strokeLinecap="round" />
      <S d="M448 416h128a16 16 0 0 1 16 16v8a16 16 0 0 1-16 16H448a16 16 0 0 1-16-16v-8a16 16 0 0 1 16-16ZM484 436a28 28 0 1 1 56 0a28 28 0 1 1-56 0Z" fill="#3c4658" stroke={12} />
      <circle cx="512" cy="436" r="24" fill="#ffd970" stroke="#8b95a5" strokeWidth="6" /><circle cx="512" cy="436" r="8" fill="#fff" />
    </>
    case 'snorkel-mask': return <>
      <path d="M300 436h424" stroke="#3c4658" strokeWidth="14" strokeLinecap="round" />
      <rect x="378" y="411" width="268" height="52" rx="22" fill="#3c4658" stroke="#fff" strokeWidth="12" paintOrder="stroke fill" />
      <rect x="390" y="422" width="244" height="30" rx="12" fill="#a2c5d1" />
      <path d="m404 428 14 18m190-18 14 18" stroke="#e0eff1" strokeWidth="8" strokeLinecap="round" />
      <g className="dca-part-temple" fill="none" strokeLinecap="round">
        <path d="M724 436h52" stroke="#3c4658" strokeWidth="14" />
        <path d={snorkelTube} stroke="#fff" strokeWidth="52" />
        <path d={snorkelTube} stroke="#ed985f" strokeWidth="36" />
      </g>
    </>
    case 'bow-tie': return <>
      <S d="M512 816 602 788q18-5 18 13v58q0 18-18 13L512 844 422 872q-18 5-18-13v-58q0-18 18-13ZM490 830a22 22 0 1 1 44 0a22 22 0 1 1-44 0Z" fill="#e8654f" stroke={14} />
      <circle cx="512" cy="830" r="22" fill="#b94f50" />
    </>
    case 'neckerchief': return <>
      <S d="M391 786h242a13 13 0 0 1 0 26h-11L524 862q-12 10-24 0L402 812h-11a13 13 0 0 1 0-26Z" fill="#dbaa40" stroke={14} />
      <rect x="378" y="786" width="268" height="26" rx="13" fill="#f3cf62" />
    </>
    case 'bell-collar': return <>
      <rect x="356" y="794" width="312" height="30" rx="15" fill="#e8654f" stroke="#fff" strokeWidth="14" paintOrder="stroke fill" />
      <S d="M468 834a44 44 0 1 1 88 0a44 44 0 1 1-88 0Z" fill="#f6b500" stroke={14} />
      <circle cx="512" cy="848" r="11" fill="#805840" /><path d="M512 848v22" stroke="#805840" strokeWidth="10" strokeLinecap="round" />
    </>
    case 'ear-pencil': return <g className="dca-part-temple" transform="rotate(-40 800 420)">
      <S d="M712 420 752 398h122a14 14 0 0 1 14 14v16a14 14 0 0 1-14 14H752Z" fill="#f3cf62" stroke={14} />
      <path d="M712 420 752 398v44Z" fill="#e0ad84" />
      <path d="M860 398h14a14 14 0 0 1 14 14v16a14 14 0 0 1-14 14h-14Z" fill="#f2a0b4" />
    </g>
    case 'band-aid': return <g className="dca-part-temple">
      {[-32, 32].map(angle => <path key={angle} d={plaster} transform={`rotate(${angle} 800 410)`} stroke="#fff" strokeWidth="24" strokeLinejoin="round" />)}
      <path d={plaster} transform="rotate(-32 800 410)" fill="#d4955f" />
      <g transform="rotate(32 800 410)">
        <path d={plaster} fill="#e9b17f" />
        <rect x="778" y="398" width="44" height="24" rx="6" fill="#f7d7b5" />
        <Detail><g fill="#c98653"><circle cx="752" cy="404" r="4" /><circle cx="764" cy="416" r="4" /><circle cx="836" cy="404" r="4" /><circle cx="848" cy="416" r="4" /></g></Detail>
      </g>
    </g>
    case 'usb-stick': return <g className="dca-part-temple" transform="translate(-16 16) rotate(-45 776 410)">
      <S d="M748 394h56v32h-56a6 6 0 0 1-6-6v-20a6 6 0 0 1 6-6ZM800 380h96a18 18 0 0 1 18 18v24a18 18 0 0 1-18 18h-96Z" fill="#3c4658" stroke={12} />
      <path d="M748 394h52v32h-52a6 6 0 0 1-6-6v-20a6 6 0 0 1 6-6Z" fill="#c9d2dc" />
      <Detail><path d="M756 404h12M778 404h12" stroke="#6b7280" strokeWidth="8" strokeLinecap="round" /></Detail>
      <rect x="800" y="380" width="14" height="60" fill="#2b2f3a" />
      <circle className="dca-fx-pulse" cx="886" cy="410" r="8" fill="#5fd3a6" />
    </g>
    case 'heart-clip': return <g className="dca-part-temple" transform="translate(-22 20) rotate(16 800 410)">
      <rect x="716" y="404" width="96" height="16" rx="8" fill="#a7b1c0" stroke="#fff" strokeWidth="10" paintOrder="stroke fill" />
      <S d={heart} fill="#f06a92" stroke={12} />
      <Detail><path d="M760 372q5-15 20-15" stroke="#ffc2d3" strokeWidth="8" strokeLinecap="round" fill="none" /></Detail>
    </g>
    case 'candy-necklace': return <>
      <path d="M392 806q120 40 240 0" stroke="#fff" strokeWidth="18" strokeLinecap="round" fill="none" />
      {beads.map(({ x, y, r }) => <circle key={`o${x}`} cx={x} cy={y} r={r + 7} fill="#fff" />)}
      {beads.map(({ x, y, r, fill }) => <circle key={x} cx={x} cy={y} r={r} fill={fill} />)}
      <Detail>{beads.map(({ x, y, r }) => <circle key={x} cx={x - r * .35} cy={y - r * .35} r={r * .28} fill="#fff" opacity=".7" />)}</Detail>
    </>
    case 'sheriff-star': return <>
      <S d={sheriff} fill="#f6b500" stroke={14} />
      {sheriffTips.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="13" fill="#f6b500" stroke="#fff" strokeWidth="10" paintOrder="stroke fill" />)}
      <path d={sheriff} fill="#f6b500" />
      <circle cx="512" cy="836" r="24" fill="#ffd970" stroke="#e09a00" strokeWidth="7" />
      <path className="dca-fx dca-fx-sparkle-solo" d="M556 780l6 14 14 6-14 6-6 14-6-14-14-6 14-6Z" fill="#fff" />
    </>
    case 'sticky-note': return <g className="dca-part-temple" transform="rotate(12 796 416)">
      <S d="M752 372h88v60l-28 28h-60Z" fill="#f6d365" stroke={14} />
      <path d="M840 432h-22q-6 0-6 6v22Z" fill="#e8b93a" />
      <Detail><path d="M766 398h58M766 420h40" stroke="#c9a13a" strokeWidth="6" strokeLinecap="round" /></Detail>
    </g>
    case 'lanyard-badge': return <>
      <path d="M406 796 500 808M618 796 524 808" stroke="#fff" strokeWidth="28" strokeLinecap="round" />
      <path d="M406 796 500 808M618 796 524 808" stroke="#f6b500" strokeWidth="14" strokeLinecap="round" />
      <rect x="461" y="800" width="102" height="78" rx="12" fill={mark} stroke="#fff" strokeWidth="12" paintOrder="stroke fill" />
      <rect x="471" y="830" width="82" height="40" rx="6" fill="#fff" />
      <rect x="501" y="790" width="22" height="20" rx="5" fill="#8b95a5" />
      <rect x="478" y="837" width="26" height="26" rx="5" fill="#3c4658" />
      <Detail><path d="M513 845h30M513 859h20" stroke="#a7b1c0" strokeWidth="7" strokeLinecap="round" /></Detail>
    </>
    case 'prize-rosette': return <>
      <S d="M505 828 519 848 459 884 462 870 445 864ZM519 828 505 848 565 884 562 870 579 864Z" fill="#3161f7" stroke={12} />
      <S d={rosette} fill="#4f7cf6" stroke={12} />
      <Detail><path d={pleats} stroke="#3161f7" strokeWidth="5" strokeLinecap="round" /></Detail>
      <circle cx="512" cy="834" r="23" fill="#f6b500" stroke="#dbe6ff" strokeWidth="8" />
    </>
    case 'cherry-charm': return <g className="dca-part-temple">
      <path d="M764 422q4-24 26-30 18 4 34 20" stroke="#fff" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M764 422q4-24 26-30 18 4 34 20" stroke="#5b887a" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <S d="M790 392q10-22 36-22-6 24-36 22Z" fill="#89b875" stroke={10} />
      <S d="M737 448a27 27 0 1 1 54 0a27 27 0 1 1-54 0ZM797 438a27 27 0 1 1 54 0a27 27 0 1 1-54 0Z" fill="#e8654f" stroke={12} />
      <Detail><path d="M750 440q2-9 10-11M810 430q2-9 10-11" stroke="#fff4ef" strokeWidth="6" strokeLinecap="round" fill="none" /><path d="M768 466q14 6 18-9M828 456q14 6 18-9" stroke="#b94f50" strokeWidth="6" strokeLinecap="round" fill="none" /></Detail>
    </g>
    case 'songbird': return <g className="dca-part-temple" strokeLinecap="round">
      <path d="M782 408l-2 10M794 414l-1 16" stroke="#2b2f3a" strokeWidth="6" />
      <S d="M828 376 864 362 860 398 830 396Z" fill="#3161f7" stroke={12} />
      <S d="M770 386a32 32 0 1 1 64 0a32 32 0 1 1-64 0Z" fill="#4f7cf6" stroke={12} />
      <path d="M772 375A32 32 0 0 0 818 414Q812 390 772 375Z" fill="#ed985f" />
      <path d="M808 374q26 0 30 24-20 6-32-8Z" fill="#3b63d6" />
      <g className="dca-fx-swing" style={{ transformOrigin: '788px 372px' }}>
        <path d="M762 348 740 358 762 368Z" fill="#f6b500" stroke="#fff" strokeWidth="8" strokeLinejoin="round" paintOrder="stroke fill" />
        <S d="M758 358a21 21 0 1 1 42 0a21 21 0 1 1-42 0Z" fill="#4f7cf6" stroke={12} />
        <circle cx="772" cy="354" r="5" fill="#2b2f3a" />
      </g>
    </g>
    case 'amulet': return <>
      <path d="M404 792q108 36 216 0" stroke="#fff" strokeWidth="24" strokeLinecap="round" fill="none" />
      <path d="M404 792q108 36 216 0" stroke="#3c4658" strokeWidth="10" strokeLinecap="round" fill="none" />
      <Glow blur={14} className="dca-fx-pulse"><path d={crystal} fill="#5eead4" stroke="#5eead4" strokeWidth="18" opacity=".9" /></Glow>
      <g className="dca-fx-pendant" style={{ transformOrigin: '512px 812px' }}>
        <S d={crystal} fill="#5eead4" stroke={12} />
        <path d="M512 814c12 14 26 28 26 40a26 26 0 0 1-26 26Z" fill="#2cc5b0" />
        <Detail><path d="M500 842q-7 10-3 22" stroke="#ccfbf1" strokeWidth="7" strokeLinecap="round" fill="none" /></Detail>
        <path className="dca-fx dca-fx-facet-flash" d={crystal} fill="#f0fdfa" style={{ animationDuration: '11s', animationDelay: '3s' }} />
        <path className="dca-fx dca-fx-star-pop" d="M536 794Q542 828 566 834Q542 840 536 874Q530 840 506 834Q530 828 536 794Z" fill="#f0fdfa" stroke="#fff" strokeWidth="8" strokeLinejoin="round" paintOrder="stroke fill" style={{ animationDuration: '11s', animationDelay: '3.05s' }} />
      </g>
      <circle cx="512" cy="812" r="8" fill="#efc65c" stroke="#fff" strokeWidth="8" paintOrder="stroke fill" />
    </>
    default: return <><CostumeFaceDecoration id={id} /><CyberpunkFaceDecoration id={id} /><ArcaneFaceDecoration id={id} /><SteampunkFaceDecoration id={id} /></>
  }
}

export function isFaceplate(id: FaceId): boolean { return (itemOf(id).zones as readonly Zone[]).includes('screen') }

function useGlowFilter() {
  const id = `dca-mask-glow-${useId().replace(/:/g, '')}`
  return { id, defs: <defs><filter id={id} x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="14" /></filter></defs> }
}
function useScanSweep(eyes: string, x: number, y: number, height: number) {
  const clip = useClipId()
  return {
    defs: <defs><clipPath id={clip}><path d={eyes} /></clipPath></defs>,
    sweep: <g className="dca-part-face dca-part-face-operator" data-mask-face="operator-scan" clipPath={`url(#${clip})`}>
      <g className="dca-fx dca-fx-scan-eyes"><rect x={x} y={y} width="10" height={height} fill="#fff" opacity=".95" /><rect x={x - 8} y={y} width="26" height={height} fill="#fff" opacity=".35" /></g>
    </g>,
  }
}
function Light({ name, filter, glow, core, glowOpacity = .85, coreOpacity = 1, effect = 'dca-fx-pulse', children }: {
  name: string; filter: string; glow: string; core: string; glowOpacity?: number; coreOpacity?: number; effect?: string; children: ReactNode
}) {
  return <g className={`dca-part-face dca-part-face-${name}`} data-mask-face={name}>
    <g className={`dca-fx ${effect}`} filter={`url(#${filter})`} fill={glow} stroke={glow} opacity={glowOpacity}>{children}</g>
    <g className="dca-part-eyes" fill={core} stroke={core} opacity={coreOpacity}>{children}</g>
  </g>
}

const goldSlits = 'M364 592 458 578 462 630 368 646ZM660 592 566 578 562 630 656 646Z'
function GoldEyes() {
  const glow = useGlowFilter()
  const scan = useScanSweep(goldSlits, 360, 570, 84)
  return <>
    {glow.defs}
    {scan.defs}
    <path d={goldSlits} fill="#2b2010" />
    <Light name="neutral" filter={glow.id} glow="#6fdcff" core="#dff7ff" coreOpacity={.92}><path d={goldSlits} /><path d="M376 612h76M572 612h76" fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round" /></Light>
    <Light name="happy" filter={glow.id} glow="#ffd970" core="#fff6d6" glowOpacity={1} effect="dca-fx-flare"><path d={goldSlits} /><path d="M372 612h84M568 612h84" fill="none" stroke="#fff" strokeWidth="14" strokeLinecap="round" /></Light>
    <Light name="operator" filter={glow.id} glow="#ffb547" core="#ffd9a0" glowOpacity={.7} effect="dca-fx-none"><path d={goldSlits} /></Light>
    {scan.sweep}
    <Light name="sleep" filter={glow.id} glow="#6fdcff" core="#6fdcff" glowOpacity={.3} coreOpacity={.28} effect="dca-fx-breathe"><path d={goldSlits} /></Light>
  </>
}

function NeonEyes() {
  const glow = useGlowFilter()
  return <>
    {glow.defs}
    <Light name="neutral" filter={glow.id} glow="#4de3ff" core="#dffaff"><rect x="398" y="578" width="64" height="80" rx="24" /><rect x="562" y="578" width="64" height="80" rx="24" /></Light>
    <Light name="happy" filter={glow.id} glow="#4de3ff" core="#eefdff" glowOpacity={1} effect="dca-fx-flare">
      <path d="M398 602a24 24 0 0 1 24-24h16a24 24 0 0 1 24 24v30q-32-22-64 0Z" /><path d="M562 602a24 24 0 0 1 24-24h16a24 24 0 0 1 24 24v30q-32-22-64 0Z" />
    </Light>
    <Light name="operator" filter={glow.id} glow="#4de3ff" core="#dffaff" glowOpacity={.75} effect="dca-fx-none"><rect x="406" y="606" width="64" height="52" rx="12" /><rect x="554" y="606" width="64" height="52" rx="12" /></Light>
    <Light name="sleep" filter={glow.id} glow="#4de3ff" core="#4de3ff" glowOpacity={.3} coreOpacity={.35} effect="dca-fx-breathe"><rect x="398" y="652" width="64" height="10" rx="5" /><rect x="562" y="652" width="64" height="10" rx="5" /></Light>
  </>
}

const dragonEyes = 'M362 586Q414 548 466 628Q406 640 362 586ZM662 586Q610 548 558 628Q618 640 662 586Z'
const dragonIris = `${dragonEyes}M414 580q16 20 0 40q-16-20 0-40ZM610 580q16 20 0 40q-16-20 0-40Z`
function DragonEyes() {
  const glow = useGlowFilter()
  const scan = useScanSweep(dragonEyes, 356, 560, 80)
  const iris = <path d={dragonIris} fillRule="evenodd" />
  return <>
    {glow.defs}
    {scan.defs}
    <path d={dragonEyes} fill="#140d09" />
    <Light name="neutral" filter={glow.id} glow="#ffb547" core="#ffc766" effect="dca-fx-none">{iris}</Light>
    <Light name="happy" filter={glow.id} glow="#ffd970" core="#fff0b3" glowOpacity={1} effect="dca-fx-flare">{iris}</Light>
    <Light name="operator" filter={glow.id} glow="#ff5a1f" core="#ff8a3d" glowOpacity={.75} effect="dca-fx-none">{iris}</Light>
    {scan.sweep}
    <Light name="sleep" filter={glow.id} glow="#ff6a2a" core="#ff6a2a" glowOpacity={.3} coreOpacity={.28} effect="dca-fx-breathe">{iris}</Light>
  </>
}

const knightEyes = 'M384 602h80v30h-80ZM560 602h80v30h-80Z'
function KnightEyes() {
  const glow = useGlowFilter()
  const scan = useScanSweep(knightEyes, 376, 598, 38)
  return <>
    {glow.defs}
    {scan.defs}
    <Light name="neutral" filter={glow.id} glow="#ffb547" core="#ffd9a0"><path d={knightEyes} /><path d="M394 617h60M570 617h60" fill="none" stroke="#fff6d6" strokeWidth="8" strokeLinecap="round" /></Light>
    <Light name="happy" filter={glow.id} glow="#ffd970" core="#fff6d6" glowOpacity={1} effect="dca-fx-flare"><path d={knightEyes} /><path d="M390 617h68M566 617h68" fill="none" stroke="#fff" strokeWidth="12" strokeLinecap="round" /></Light>
    <Light name="operator" filter={glow.id} glow="#ff6a2a" core="#ff8a3d" glowOpacity={.7} effect="dca-fx-none"><path d={knightEyes} /></Light>
    {scan.sweep}
    <Light name="sleep" filter={glow.id} glow="#ff6a2a" core="#ff6a2a" glowOpacity={.3} coreOpacity={.28} effect="dca-fx-breathe"><path d={knightEyes} /></Light>
  </>
}

const segmentEnds: Record<string, readonly [number, number, number, number]> = {
  a: [0, 0, 1, 0], b: [1, 0, 1, 1], c: [1, 1, 1, 2], d: [0, 2, 1, 2], e: [0, 1, 0, 2], f: [0, 0, 0, 1], g: [0, 1, 1, 1],
}
function segments(lit: string) {
  return [398, 566].flatMap(x => [...lit].map(key => {
    const [c0, r0, c1, r1] = segmentEnds[key]
    const [x0, y0, x1, y1] = [x + c0 * 60, 556 + r0 * 60, x + c1 * 60, 556 + r1 * 60]
    return y0 === y1 ? `M${x0 + 3} ${y0}l11-11H${x1 - 14}l11 11-11 11H${x0 + 14}Z` : `M${x0} ${y0 + 3}l11 11V${y1 - 14}l-11 11-11-11V${y0 + 14}Z`
  })).join('')
}
const colon = 'M505 579h14v14h-14ZM505 639h14v14h-14Z'
function SegmentEyes() {
  const layer = (name: string, lit: string, extra?: ReactNode, opacity?: number) => <g className={`dca-part-face dca-part-face-${name}`} data-mask-face={name} fill="#2f3a2b">
    <path className="dca-part-eyes" d={segments(lit)} opacity={opacity} />{extra}
  </g>
  return <>
    <path d={segments('abcdefg') + colon} fill="#2f3a2b" opacity=".1" />
    {layer('neutral', 'abcdef')}
    {layer('happy', 'abf')}
    {layer('operator', 'g', <path className="dca-fx dca-fx-node" d={colon} />)}
    {layer('sleep', 'd', <path className="dca-fx dca-fx-breathe" d={segments('d')} opacity=".35" />, .35)}
  </>
}

function PortholeGlass() {
  const clip = useClipId()
  return <>
    <defs><clipPath id={clip}><circle cx="512" cy="622" r="104" /></clipPath></defs>
    <circle cx="512" cy="622" r="128" fill="#e3a06b" />
    <circle cx="512" cy="622" r="104" fill="#1f4a5a" />
    <g clipPath={`url(#${clip})`} fill="#c7f6ff">
      <circle className="dca-fx dca-fx-steam" cx="566" cy="556" r="12" />
      <circle className="dca-fx dca-fx-steam" cx="456" cy="688" r="9" style={{ animationDelay: '-.9s' }} />
      <circle className="dca-fx dca-fx-steam" cx="584" cy="690" r="14" style={{ animationDelay: '-1.7s' }} />
    </g>
  </>
}

function Plate({ fill, children }: { fill: string; children?: ReactNode }) {
  const clip = useClipId()
  return <>
    <defs><clipPath id={clip}><rect x="307" y="476" width="410" height="291" rx="68" /></clipPath></defs>
    <rect x="307" y="476" width="410" height="291" rx="68" fill={fill} />
    {children && <g clipPath={`url(#${clip})`}>{children}</g>}
  </>
}
const topLight = (fill: string, opacity: number) => <path d="M307 544v-68h410v68q-205-44-410 0Z" fill={fill} opacity={opacity} />

const mechaEyes = 'M356 604 448 614 452 648 362 636ZM668 604 576 614 572 648 662 636Z'
function MechaEyes() {
  const glow = useGlowFilter()
  const scan = useScanSweep(mechaEyes, 352, 596, 60)
  return <>
    {glow.defs}
    {scan.defs}
    <Light name="neutral" filter={glow.id} glow="#d9ff5a" core="#f6ffb0"><path d={mechaEyes} /></Light>
    <Light name="happy" filter={glow.id} glow="#f6ffb0" core="#ffffff" glowOpacity={1} effect="dca-fx-flare"><path d={mechaEyes} /></Light>
    <Light name="operator" filter={glow.id} glow="#ffb547" core="#ffd9a0" glowOpacity={.75} effect="dca-fx-none"><path d={mechaEyes} /></Light>
    {scan.sweep}
    <Light name="sleep" filter={glow.id} glow="#d9ff5a" core="#d9ff5a" glowOpacity={.25} coreOpacity={.3} effect="dca-fx-breathe"><path d={mechaEyes} /></Light>
  </>
}

function codeRain() {
  const glyphs: string[] = [], heads: string[] = []
  for (let column = 0; column < 13; column++) {
    const x = 318 + column * 32
    for (const [start, length] of [[column * 197 % 560, 3 + column * 5 % 5], [(column * 197 + 290) % 560, 2 + column * 3 % 4]]) {
      for (let row = 0; row < length; row++) {
        const width = (row + column) % 3 ? 14 : 8, y = (start + row * 24) % 560
        // Each glyph repeats one scanline travel (560) apart, so the looping fall never shows a seam.
        for (const top of [y - 84, y + 476]) (row === length - 1 ? heads : glyphs).push(`M${x + (14 - width) / 2} ${top}h${width}v16h-${width}Z`)
      }
    }
  }
  return { glyphs: glyphs.join(''), heads: heads.join('') }
}
const rain = codeRain()
const rainSockets = 'M390 596a28 28 0 0 1 28-28h24a28 28 0 0 1 28 28v44a28 28 0 0 1-28 28h-24a28 28 0 0 1-28-28ZM554 596a28 28 0 0 1 28-28h24a28 28 0 0 1 28 28v44a28 28 0 0 1-28 28h-24a28 28 0 0 1-28-28Z'
function CodeRainEyes() {
  const glow = useGlowFilter()
  return <>
    {glow.defs}
    <path d={rainSockets} fill="#020805" stroke="#1c3a26" strokeWidth="4" />
    <Light name="neutral" filter={glow.id} glow="#7dff8a" core="#d9ffe0"><rect x="398" y="576" width="64" height="84" rx="22" /><rect x="562" y="576" width="64" height="84" rx="22" /></Light>
    <Light name="happy" filter={glow.id} glow="#7dff8a" core="#f0fff2" glowOpacity={1} effect="dca-fx-flare">
      <path d="M398 598a22 22 0 0 1 22-22h20a22 22 0 0 1 22 22v36q-32-22-64 0Z" /><path d="M562 598a22 22 0 0 1 22-22h20a22 22 0 0 1 22 22v36q-32-22-64 0Z" />
    </Light>
    <Light name="operator" filter={glow.id} glow="#7dff8a" core="#d9ffe0" glowOpacity={.75} effect="dca-fx-none"><rect x="398" y="614" width="64" height="46" rx="12" /><rect x="562" y="614" width="64" height="46" rx="12" /></Light>
    <Light name="sleep" filter={glow.id} glow="#7dff8a" core="#7dff8a" glowOpacity={.3} coreOpacity={.4} effect="dca-fx-breathe"><rect x="398" y="648" width="64" height="10" rx="5" /><rect x="562" y="648" width="64" height="10" rx="5" /></Light>
  </>
}

function PixelEyes() {
  const glow = useGlowFilter()
  const block = (x: number, y: number, w = 48, h = 48) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} />
  return <>
    {glow.defs}
    <Light name="neutral" filter={glow.id} glow="#7dff8a" core="#c8ffcf">{block(416, 596)}{block(560, 596)}</Light>
    <Light name="happy" filter={glow.id} glow="#7dff8a" core="#c8ffcf" glowOpacity={1} effect="dca-fx-flare">{block(416, 580)}{block(560, 580)}{block(440, 664, 24, 24)}{block(560, 664, 24, 24)}{block(464, 688, 96, 24)}</Light>
    <Light name="operator" filter={glow.id} glow="#7dff8a" core="#c8ffcf" glowOpacity={.75} effect="dca-fx-none">{block(404, 604, 44, 32)}{block(456, 604, 44, 32)}{block(508, 604, 44, 32)}<rect className="dca-fx dca-fx-node" x="560" y="604" width="44" height="32" /></Light>
    <Light name="sleep" filter={glow.id} glow="#7dff8a" core="#7dff8a" glowOpacity={.25} coreOpacity={.45} effect="dca-fx-breathe">{block(416, 640, 48, 12)}{block(560, 640, 48, 12)}</Light>
  </>
}

export function FaceplatePlate({ id }: { id: FaceId }) {
  switch (id) {
    case 'mecha-faceplate': return <g data-faceplate={id}><Plate fill="#f4f6fb">
      <rect x="330" y="582" width="364" height="84" rx="14" fill="#1d2433" />
      <path d="M470 700h84l12 67H458Z" fill="#d94a3a" />
      <rect x="432" y="690" width="16" height="50" rx="4" fill="#1d2433" /><rect x="576" y="690" width="16" height="50" rx="4" fill="#1d2433" />
    </Plate></g>
    case 'pixel-screen': return <g data-faceplate={id}><Plate fill="#1f2a3a">{topLight('#33445a', .8)}</Plate></g>
    case 'gold-faceplate': return <g data-faceplate={id}><Plate fill="#efc04a">
      {topLight('#ffd970', .9)}
      <path d="M307 700v67h410v-67q-205 40-410 0Z" fill="#d9a53a" opacity=".85" />
    </Plate></g>
    case 'neon-visor': return <SynthwavePlate />
    case 'segment-display': return <g data-faceplate={id}><Plate fill="#b7c49a">{topLight('#c8d4ad', .8)}</Plate></g>
    case 'knight-visor': return <g data-faceplate={id}><Plate fill="#a7b1c0">
      {topLight('#c3cad6', .8)}
      <path d="M344 604q0-8 8-8h320q8 0 8 8v26q0 8-8 8H530v92q0 8-8 8h-20q-8 0-8-8v-92H352q-8 0-8-8Z" fill="#1d2433" />
    </Plate></g>
    case 'porthole-helmet': return <g data-faceplate={id}><Plate fill="#c47a4a">{topLight('#d9925f', .8)}<PortholeGlass /></Plate></g>
    case 'dragon-visor': return <g data-faceplate={id}><Plate fill="#1f2b2c">
      <path d="M307 476h410v58q-41 34-82 0-41 34-82 0-41 34-82 0-41 34-82 0-41 34-82 0Z" fill="#2f4543" />
      <path d="M478 660h68l40 107H438Z" fill="#2f4543" />
      <path d="M476 718q14-14 32-6-10 16-32 6ZM548 718q-14-14-32-6 10 16 32 6Z" fill="#0f1616" />
    </Plate></g>
    case 'code-rain': return <g data-faceplate={id}><Plate fill="#0b1410">
      <g className="dca-fx dca-fx-scanline" opacity=".35"><path d={rain.glyphs} fill="#7dff8a" /><path d={rain.heads} fill="#d9ffe0" /></g>
    </Plate></g>
    case 'starry-visor': return <StarryVisorPlate />
    case 'glitch-visor': return <CyberpunkFaceplatePlate id={id} />
    case 'runeglass-visor': return <ArcaneFaceplatePlate id={id} />
    case 'gauge-visor': return <SteampunkFaceplatePlate id={id} />
    default: return null
  }
}

export function FaceplateEyes({ id }: { id: FaceId }) {
  switch (id) {
    case 'mecha-faceplate': return <MechaEyes />
    case 'pixel-screen': return <PixelEyes />
    case 'gold-faceplate': return <GoldEyes />
    case 'neon-visor': return <SynthwaveEyes />
    case 'segment-display': return <SegmentEyes />
    case 'knight-visor': return <KnightEyes />
    case 'porthole-helmet': return <g transform="translate(512 622) scale(.75) translate(-512 -618)"><NeonEyes /></g>
    case 'dragon-visor': return <DragonEyes />
    case 'code-rain': return <CodeRainEyes />
    case 'starry-visor': return <StarryVisorEyes />
    case 'glitch-visor': return <CyberpunkFaceplateEyes id={id} />
    case 'runeglass-visor': return <ArcaneFaceplateEyes id={id} />
    case 'gauge-visor': return <SteampunkFaceplateEyes id={id} />
    default: return null
  }
}

export function faceplateOf(id: FaceId | 'none'): Faceplate | undefined {
  if (id === 'none' || !isFaceplate(id)) return undefined
  return { plate: <FaceplatePlate id={id} />, eyes: <FaceplateEyes id={id} /> }
}
const star4 = (cx: number, cy: number, r: number) =>
  `M${cx} ${cy - r}Q${cx + r * .22} ${cy - r * .22} ${cx + r} ${cy}Q${cx + r * .22} ${cy + r * .22} ${cx} ${cy + r}Q${cx - r * .22} ${cy + r * .22} ${cx - r} ${cy}Q${cx - r * .22} ${cy - r * .22} ${cx} ${cy - r}Z`
const origin = (x: number, y: number, extra?: CSSProperties): CSSProperties => ({ transformOrigin: `${x}px ${y}px`, ...extra })
const gridLines = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(k => `M512 690L${512 + (k - 4) * 150} 790`).join('')
const scanlines = Array.from({ length: 24 }, (_, k) => `M307 ${480 + k * 12}h410`).join('')
const neonEyes = {
  neutral: 'M398 602a24 24 0 0 1 24-24h16a24 24 0 0 1 24 24v32a24 24 0 0 1-24 24h-16a24 24 0 0 1-24-24ZM562 602a24 24 0 0 1 24-24h16a24 24 0 0 1 24 24v32a24 24 0 0 1-24 24h-16a24 24 0 0 1-24-24Z',
  happy: 'M398 606a24 24 0 0 1 24-24h16a24 24 0 0 1 24 24v26q-32-22-64 0ZM562 606a24 24 0 0 1 24-24h16a24 24 0 0 1 24 24v26q-32-22-64 0Z',
  operator: 'M400 610h64v36h-64ZM560 610h64v36h-64Z',
  sleep: 'M398 648h64v10h-64ZM562 648h64v10h-64Z',
}

function SynthwavePlate() {
  const sunClip = useClipId()
  return <FaceplateSurface id="neon-visor" fill="#130f26">
    <rect x="307" y="476" width="410" height="214" fill="#1d1440" />
    <defs>
      <clipPath id={sunClip}><rect x="430" y="600" width="164" height="90" /></clipPath>
      <linearGradient id={`${sunClip}-g`} x1="0" y1="634" x2="0" y2="690" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#ffd166" /><stop offset="1" stopColor="#ff4f9a" /></linearGradient>
    </defs>
    <g clipPath={`url(#${sunClip})`}>
      <Glow blur={18}><circle cx="512" cy="690" r="70" fill="#ff5fa2" opacity=".6" /></Glow>
      <circle cx="512" cy="690" r="58" fill={`url(#${sunClip}-g)`} />
      <path d="M430 662h164v5H430ZM430 673h164v6H430ZM430 683h164v7H430Z" fill="#1d1440" />
    </g>
    <path d="M307 690h410" stroke="#ff5fa2" strokeWidth="5" />
    <Glow blur={8}><path d="M307 690h410" stroke="#ff5fa2" strokeWidth="10" /></Glow>
    <path d={gridLines} stroke="#c14aff" strokeWidth="3" opacity=".7" />
    <g className="dca-fx dca-fx-synth-grid" stroke="#c14aff" strokeWidth="3" opacity=".8">
      <path d={[7.5, 12, 19.2, 30.7, 49.2, 78.6].map(dy => `M307 ${690 + dy}h410`).join('')} />
    </g>
    <path d={scanlines} stroke="#000" strokeWidth="4" opacity=".18" />
    <g className="dca-fx dca-fx-scan">
      <rect x="330" y="476" width="46" height="214" fill="#4de3ff" opacity=".12" />
      <rect x="348" y="476" width="8" height="214" fill="#4de3ff" opacity=".4" />
    </g>
    <g className="dca-fx dca-fx-synth-slice">
      <rect x="307" y="604" width="410" height="14" fill="#4de3ff" opacity=".5" />
      <rect x="307" y="640" width="410" height="6" fill="#ff5fa2" opacity=".7" />
    </g>
  </FaceplateSurface>
}

function SynthwaveEyes() {
  const layer = (name: keyof typeof neonEyes, glowOpacity: number, coreOpacity = 1, extra?: ReactNode) =>
    <FaceplateLayer expression={name} extra={extra}>
      <g className="dca-fx-synth-jitter">
        <g transform="translate(-6 0)"><path className="dca-fx dca-fx-synth-rgb-m" d={neonEyes[name]} fill="#ff4fd8" opacity=".75" /></g>
        <g transform="translate(6 0)"><path className="dca-fx dca-fx-synth-rgb-c" d={neonEyes[name]} fill="#36e7ff" opacity=".75" /></g>
        <Glow blur={12}><path d={neonEyes[name]} fill="#4de3ff" opacity={glowOpacity} /></Glow>
        <path d={neonEyes[name]} fill="#e8fdff" opacity={coreOpacity} />
      </g>
    </FaceplateLayer>
  return <>
    {layer('neutral', .9)}
    {layer('happy', 1, 1, <path className="dca-fx dca-fx-sparkle-solo" d={star4(664, 572, 14)} fill="#ff9be0" style={origin(664, 572)} />)}
    {layer('operator', .7)}
    {layer('sleep', .3, .4)}
  </>
}
