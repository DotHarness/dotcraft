import { useId, type CSSProperties, type ReactNode } from 'react'
import type { FaceId, Zone } from './items.js'
import { itemOf } from './items.js'
import type { Faceplate } from './MascotRig.js'
import { Detail, FaceplateLayer, FaceplateSurface, Glow, Silhouette as S, SoftLight, mirrored, origin, useClipId } from './DecorationShapes.js'
import { FACEPLATE_PATH } from './rigGeometry.js'
import { Songbird } from './CritterDecorations.js'
import { CostumeFaceDecoration, StarryVisorEyes, StarryVisorPlate } from './CostumeDecorations.js'
import { CyberpunkFaceDecoration, CyberpunkFaceplateEyes, CyberpunkFaceplatePlate } from './series/CyberpunkDecorations.js'
import { ArcaneFaceDecoration, ArcaneFaceplateEyes, ArcaneFaceplatePlate } from './series/ArcaneDecorations.js'
import { SteampunkFaceDecoration, SteampunkFaceplateEyes, SteampunkFaceplatePlate } from './series/SteampunkDecorations.js'
import { InkFaceDecoration, InkFaceplateEyes, InkFaceplatePlate } from './series/InkDecorations.js'
import { PolarFaceDecoration, PolarFaceplateEyes, PolarFaceplatePlate } from './series/PolarDecorations.js'
import { OrigamiFaceDecoration, OrigamiFaceplateEyes, OrigamiFaceplatePlate } from './series/OrigamiDecorations.js'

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
    case 'songbird': return <Songbird />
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
    default: return <><CostumeFaceDecoration id={id} /><CyberpunkFaceDecoration id={id} /><ArcaneFaceDecoration id={id} /><SteampunkFaceDecoration id={id} /><InkFaceDecoration id={id} /><PolarFaceDecoration id={id} /><OrigamiFaceDecoration id={id} /></>
  }
}

const vars = (values: Record<string, string | number>) => values as CSSProperties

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

const goldEyes = { neutral: 'M360 616 464 624 460 674 370 666Z', happy: 'M356 660Q410 600 464 664L460 678Q408 642 366 674Z', operator: 'M360 634 464 648 461 674 370 664Z', sleep: 'M364 662 462 674 461 680 368 670Z' }

function GoldPlate() {
  const metal = useClipId(), brow = useClipId()
  return <FaceplateSurface id="gold-faceplate" fill="#e8b23c">
    <defs>
      <linearGradient id={metal} x1="0" y1="560" x2="0" y2="767" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#e2a233" /><stop offset=".55" stopColor="#f3c14c" /><stop offset="1" stopColor="#d3922a" /></linearGradient>
      <linearGradient id={brow} x1="0" y1="476" x2="0" y2="620" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#ffe89f" /><stop offset="1" stopColor="#f6c850" /></linearGradient>
    </defs>
    <rect x="307" y="476" width="410" height="291" fill={`url(#${metal})`} />
    {mirrored(<path d={goldEyes.neutral} fill="#5a3710" stroke="#5a3710" strokeWidth="34" strokeLinejoin="round" />)}
    <g className="dca-fx-mask-brow"><path d="M307 420H717V574L512 598 307 574Z" fill="#b8761f" /><path d="M307 420H717V560L512 584 307 560Z" fill={`url(#${brow})`} /></g>
    <path className="dca-fx dca-fx-mask-sweep" d="M180 767 320 476h96L276 767Z" fill="#fff6d8" opacity=".55" />
  </FaceplateSurface>
}

function GoldEyes() {
  const eye = (name: keyof typeof goldEyes, opacity: number) => <FaceplateLayer expression={name}><g opacity={opacity}>{mirrored(
    <g className={name === 'neutral' ? 'dca-fx-mask-eye' : undefined} style={origin(462, 652)}>
      <path d={goldEyes[name]} fill="#f2fdff" stroke="#9cecff" strokeWidth="16" strokeLinejoin="round" />
    </g>)}</g>
  </FaceplateLayer>
  return <>{eye('neutral', 1)}{eye('happy', 1)}{eye('operator', 1)}{eye('sleep', .45)}</>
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

const dragonEyes = {
  neutral: 'M336 584Q424 566 482 648Q390 690 336 584Z',
  happy: 'M336 600Q414 566 482 648Q406 624 336 600Z',
  operator: 'M344 602Q424 590 482 648Q398 670 344 602Z',
  sleep: 'M344 640Q414 668 480 652Q412 682 344 640Z',
}

function DragonPlate() {
  const heat = useClipId()
  return <FaceplateSurface id="dragon-visor" fill="#1b2826">
    <defs><linearGradient id={heat} x1="0" y1="640" x2="0" y2="767" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#ff6a1f" stopOpacity="0" /><stop offset="1" stopColor="#ff7a2a" /></linearGradient></defs>
    <rect className="dca-fx dca-fx-visor-heat" x="307" y="640" width="410" height="127" fill={`url(#${heat})`} />
    <path d="M307 476H717V552Q600 556 540 624Q512 656 484 624Q424 556 307 552Z" fill="#41645b" />
    {mirrored(<path d="M396 768Q402 736 416 716Q430 736 436 768Z" fill="#fff3d9" />)}
  </FaceplateSurface>
}

function DragonEyes() {
  const iris = useClipId()
  const layer = (name: keyof typeof dragonEyes, opacity: number, slit: number) => <FaceplateLayer expression={name}>
    <g opacity={opacity}>{mirrored(<g className={name === 'neutral' ? 'dca-fx-visor-lid' : undefined} style={origin(412, 632)}>
      <path d={dragonEyes[name]} stroke="#ff9a2f" strokeWidth="24" strokeLinejoin="round" opacity=".3" />
      <path d={dragonEyes[name]} fill={`url(#${iris})`} stroke={`url(#${iris})`} strokeWidth="8" strokeLinejoin="round" />
      {name === 'neutral' && <path className="dca-fx dca-fx-visor-flash" d={dragonEyes.neutral} fill="#fff8dc" stroke="#fff8dc" strokeWidth="8" strokeLinejoin="round" />}
      {slit > 0 && <ellipse className={name === 'neutral' ? 'dca-fx-visor-slit' : undefined} cx="420" cy="622" rx={slit} ry={name === 'neutral' ? 32 : 22} fill="#1a0d05" style={origin(420, 622)} />}
    </g>)}</g>
  </FaceplateLayer>
  return <>
    <defs><linearGradient id={iris} x1="0" y1="570" x2="0" y2="670" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#ff9a2f" /><stop offset="1" stopColor="#ffd75e" /></linearGradient></defs>
    {layer('neutral', 1, 13)}
    {layer('happy', 1, 0)}
    {layer('operator', 1, 9)}
    {layer('sleep', .5, 0)}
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
    <defs><clipPath id={clip}><path d={FACEPLATE_PATH} /></clipPath></defs>
    <path d={FACEPLATE_PATH} fill={fill} />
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

const RAIN_PERIOD = 400
const rainDrops = [[316, 40, 4], [372, 230, 3], [428, 330, 4], [484, 120, 3], [540, 280, 4], [596, 10, 3], [652, 180, 4]].flatMap(([x, start, length]) =>
  Array.from({ length }, (_, row) => (start + row * 40) % RAIN_PERIOD).flatMap((y, row) => [y - RAIN_PERIOD, y].map(top => ({ x, y: 460 + top, opacity: (row + 1) / length }))))
const promptCells = [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [3, 2], [1, 3], [2, 3], [0, 4], [1, 4], [5, 4], [6, 4], [7, 4], [8, 4]]
const roundedBox = (x: number, y: number, w: number, h: number, r: number) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`
const rainEyes = {
  neutral: roundedBox(392, 568, 72, 96, 30) + roundedBox(560, 568, 72, 96, 30),
  happy: 'M392 604a30 30 0 0 1 30-30h12a30 30 0 0 1 30 30v36q-36-24-72 0ZM560 604a30 30 0 0 1 30-30h12a30 30 0 0 1 30 30v36q-36-24-72 0Z',
  operator: roundedBox(392, 608, 72, 50, 20) + roundedBox(560, 608, 72, 50, 20),
  sleep: roundedBox(392, 646, 72, 14, 7) + roundedBox(560, 646, 72, 14, 7),
}

function CodeRainPlate() {
  return <FaceplateSurface id="code-rain" fill="#0a1610">
    <g className="dca-fx-code-rain"><g className="dca-fx dca-fx-code-fall" fill="#46e07a">
      {rainDrops.map((drop, i) => <rect key={i} x={drop.x} y={drop.y} width="26" height="28" rx="8" opacity={(drop.opacity * .42).toFixed(2)} />)}
    </g></g>
    <rect className="dca-fx dca-fx-code-pulse" x="307" y="476" width="410" height="291" fill="#46e07a" />
  </FaceplateSurface>
}

function CodeRainEyes() {
  const screen = useClipId()
  const cell = ([c, r]: number[], i: number) => <rect key={i} className="dca-fx-code-cell" x={378 + c * 30} y={546 + r * 30} width="28" height="28" rx="8" fill={c > 4 ? '#ffe066' : '#dcffe2'}
    style={vars({ '--dca-fx-fall': `${-260 - (i * 67) % 190}px`, animationDelay: `${(c * .05 + (i * 37 % 5) * .03).toFixed(2)}s` })} />
  const eyes = (name: keyof typeof rainEyes, opacity: number) => <g opacity={opacity}>
    <path d={rainEyes[name]} fill="#0a1610" stroke="#0a1610" strokeWidth="64" strokeLinejoin="round" opacity=".8" />
    <path d={rainEyes[name]} stroke="#46e07a" strokeWidth="30" strokeLinejoin="round" opacity=".25" />
    <path d={rainEyes[name]} stroke="#7dff9e" strokeWidth="14" strokeLinejoin="round" opacity=".5" />
    <path d={rainEyes[name]} fill="#e2ffe8" />
  </g>
  return <>
    <defs><clipPath id={screen}><rect x="307" y="476" width="410" height="291" rx="70" /></clipPath></defs>
    <FaceplateLayer expression="neutral" extra={<g className="dca-fx" clipPath={`url(#${screen})`}>
      {promptCells.slice(0, 10).map(cell)}
      <g className="dca-fx-code-caret">{promptCells.slice(10).map(cell)}</g>
    </g>}><g className="dca-fx-code-eyes" style={origin(512, 616)}>{eyes('neutral', 1)}</g></FaceplateLayer>
    <FaceplateLayer expression="happy">{eyes('happy', 1)}</FaceplateLayer>
    <FaceplateLayer expression="operator">{eyes('operator', 1)}</FaceplateLayer>
    <FaceplateLayer expression="sleep">{eyes('sleep', .5)}</FaceplateLayer>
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
    case 'gold-faceplate': return <GoldPlate />
    case 'neon-visor': return <NeonVisorPlate />
    case 'segment-display': return <g data-faceplate={id}><Plate fill="#b7c49a">{topLight('#c8d4ad', .8)}</Plate></g>
    case 'knight-visor': return <g data-faceplate={id}><Plate fill="#a7b1c0">
      {topLight('#c3cad6', .8)}
      <path d="M344 604q0-8 8-8h320q8 0 8 8v26q0 8-8 8H530v92q0 8-8 8h-20q-8 0-8-8v-92H352q-8 0-8-8Z" fill="#1d2433" />
    </Plate></g>
    case 'porthole-helmet': return <g data-faceplate={id}><Plate fill="#c47a4a">{topLight('#d9925f', .8)}<PortholeGlass /></Plate></g>
    case 'dragon-visor': return <DragonPlate />
    case 'code-rain': return <CodeRainPlate />
    case 'starry-visor': return <StarryVisorPlate />
    case 'glitch-visor': return <CyberpunkFaceplatePlate id={id} />
    case 'runeglass-visor': return <ArcaneFaceplatePlate id={id} />
    case 'gauge-visor': return <SteampunkFaceplatePlate id={id} />
    case 'opera-mask': return <InkFaceplatePlate id={id} />
    case 'frost-visor': return <PolarFaceplatePlate id={id} />
    case 'paper-fox-mask': return <OrigamiFaceplatePlate id={id} />
    default: return null
  }
}

export function FaceplateEyes({ id }: { id: FaceId }) {
  switch (id) {
    case 'mecha-faceplate': return <MechaEyes />
    case 'pixel-screen': return <PixelEyes />
    case 'gold-faceplate': return <GoldEyes />
    case 'neon-visor': return <NeonVisorEyes />
    case 'segment-display': return <SegmentEyes />
    case 'knight-visor': return <KnightEyes />
    case 'porthole-helmet': return <g transform="translate(512 622) scale(.75) translate(-512 -618)"><NeonEyes /></g>
    case 'dragon-visor': return <DragonEyes />
    case 'code-rain': return <CodeRainEyes />
    case 'starry-visor': return <StarryVisorEyes />
    case 'glitch-visor': return <CyberpunkFaceplateEyes id={id} />
    case 'runeglass-visor': return <ArcaneFaceplateEyes id={id} />
    case 'gauge-visor': return <SteampunkFaceplateEyes id={id} />
    case 'opera-mask': return <InkFaceplateEyes id={id} />
    case 'frost-visor': return <PolarFaceplateEyes id={id} />
    case 'paper-fox-mask': return <OrigamiFaceplateEyes id={id} />
    default: return null
  }
}

export function faceplateOf(id: FaceId | 'none'): Faceplate | undefined {
  if (id === 'none' || !isFaceplate(id)) return undefined
  return { plate: <FaceplatePlate id={id} />, eyes: <FaceplateEyes id={id} /> }
}
const tubePink = '#ff3d9a', tubeCyan = '#2ee6ff'
const tubes = {
  neutral: ['M378 652V628a48 48 0 0 1 96 0V652', 'M550 652V628a48 48 0 0 1 96 0V652'],
  happy: ['M394 582 456 622 394 662', 'M630 582 568 622 630 662'],
  operator: ['M382 628H470', 'M554 628H642'],
  sleep: ['M382 640H470', 'M554 640H642'],
}

function NeonVisorPlate() {
  return <FaceplateSurface id="neon-visor" fill="#1a1230">
    <g className="dca-fx dca-fx-tube-surge"><SoftLight cx={426} cy={632} r={210} color={tubePink} opacity={.6} /><SoftLight cx={598} cy={632} r={210} color={tubeCyan} opacity={.5} /></g>
  </FaceplateSurface>
}

function NeonVisorEyes() {
  const tubeEye = (d: string, color: string, lit = true) => <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    {lit && <SoftLight cx={color === tubePink ? 426 : 598} cy={630} r={116} color={color} opacity={.5} />}
    {lit && <path d={d} stroke={color} strokeWidth="48" opacity=".22" />}
    <path d={d} stroke={lit ? color : '#6a5b8c'} strokeWidth="28" />
    {lit && <path d={d} stroke="#fff" strokeWidth="10" />}
  </g>
  const pair = (name: keyof typeof tubes, lit = true) => <>{tubeEye(tubes[name][0], tubePink, lit)}{tubeEye(tubes[name][1], tubeCyan, lit)}</>
  return <>
    <FaceplateLayer expression="neutral">
      {pair('neutral', false)}
      <g className="dca-fx-tube-l">{tubeEye(tubes.neutral[0], tubePink)}</g><g className="dca-fx-tube-r">{tubeEye(tubes.neutral[1], tubeCyan)}</g>
    </FaceplateLayer>
    <FaceplateLayer expression="happy">{pair('happy')}</FaceplateLayer>
    <FaceplateLayer expression="operator">{pair('operator')}</FaceplateLayer>
    <FaceplateLayer expression="sleep">{pair('sleep', false)}</FaceplateLayer>
  </>
}
