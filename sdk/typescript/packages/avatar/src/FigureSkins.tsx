import { useId, type ReactNode } from 'react'
import { Faces } from './Faces.js'
import type { MascotLight } from './MascotRig.js'
import { paintMaterials } from './paintMaterials.js'
import { antennaNeckPath, BODY_PATH, BODY_SHELL_PATH, VISOR_PATH } from './rigGeometry.js'

interface FigureProps {
  light: MascotLight
  baseFace?: number
  compact: boolean
}

const statusFill = (light: MascotLight) => light === 'error' ? 'var(--dca-error, #dc2626)' : light === 'success' ? 'var(--dca-success, #16a34a)' : undefined

function Outline({ fill, grow = 0 }: { fill: string; grow?: number }) {
  return <g fill={fill} stroke={fill} strokeWidth={grow} strokeLinejoin="round">
    <path d={BODY_SHELL_PATH} />
    <rect className="dca-part-arm-l-w" x="151" y="476" width="164" height="247" rx="82" />
    <rect className="dca-part-arm-r-w" x="709" y="476" width="164" height="247" rx="82" />
    <path d={antennaNeckPath(337)} strokeWidth={84 + grow} />
    <circle className="dca-part-antenna-w" cx="512" cy="229" r="116" />
  </g>
}
function Inner({ fill }: { fill: string }) {
  return <g fill={fill}>
    <path d={BODY_PATH} />
    <rect className="dca-part-arm-l-b" x="188" y="514" width="90" height="171" rx="45" />
    <rect className="dca-part-arm-r-b" x="746" y="514" width="90" height="171" rx="45" />
    <path d={antennaNeckPath(337)} />
    <circle className="dca-part-antenna-w" cx="512" cy="229" r="73" />
  </g>
}

const CELL = 38
const FLOOR = 878
type Inside = (x: number, y: number) => boolean
const box = (left: number, top: number, right: number, bottom: number, r: number): Inside => (x, y) => {
  if (x < left || x > right || y < top || y > bottom) return false
  const dx = Math.max(left + r - x, x - right + r, 0), dy = Math.max(top + r - y, y - bottom + r, 0)
  return dx * dx + dy * dy <= r * r
}
const any = (...shapes: Inside[]): Inside => (x, y) => shapes.some(shape => shape(x, y))
const shell = any(box(201, 365, 823, FLOOR, 190), box(470, 300, 554, 420, 0))
const body = any(box(243, 408, 781, 834, 145), box(474, 330, 550, 440, 0))
const visor = box(295, 464, 729, 779, 60)
const armL = box(150, 476, 315, 723, 82), armR = box(709, 476, 874, 723, 82)
const sleeveL = box(188, 514, 278, 685, 45), sleeveR = box(746, 514, 836, 685, 45)
const bulb = box(396, 113, 628, 345, 116), lamp = box(439, 156, 585, 302, 73)

const EDGE = '#22348c', SCREEN = '#101a44', GOLD = '#ffcf11'
const TONES = ['#2b50d8', '#3f6cf4', '#6f97ff', '#b4caff']
function toneAt(x: number, y: number) {
  const t = ((x - 250) * 530 - (y - 860) * 710) / (530 ** 2 + 710 ** 2)
  return t < .3 ? 0 : t < .62 ? 1 : t < .86 ? 2 : 3
}

function raster(inside: Inside, level = 1, band?: number) {
  const cell = CELL * level
  // The coarsest grid centres a cell on the antenna, which is narrower than two of its cells.
  const origin = 512 - (level === 4 ? cell / 2 : 0)
  const reach = Math.ceil(500 / cell)
  let d = ''
  for (let y = FLOOR - cell; y > -cell; y -= cell) {
    let from: number | undefined
    for (let col = -reach; col <= reach; col++) {
      const left = origin + col * cell, x = left + cell / 2, middle = y + cell / 2
      const on = inside(x, middle) && (band === undefined || toneAt(x, middle) === band)
      if (on && from === undefined) from = left
      if (!on && from !== undefined) { d += `M${from} ${y}H${left}v${cell}H${from}Z`; from = undefined }
    }
  }
  return d
}
const painted = (inside: Inside, level?: number) => TONES.map((fill, band) => <path key={fill} d={raster(inside, level, band)} fill={fill} />)

const lampPath = raster(lamp), bulbPath = raster(bulb), visorPath = raster(visor)
const spriteBody = <>
  <path d={raster(shell)} fill={EDGE} />
  <g className="dca-part-arm-l-b">{painted(sleeveL)}</g><g className="dca-part-arm-r-b">{painted(sleeveR)}</g>
  {painted(body)}
  <path className="dca-fx dca-skin-energy" d={raster(any(body, sleeveL, sleeveR))} fill={paintMaterials.pixel.accent} opacity="0" />
</>
const spriteArms = <><path className="dca-part-arm-l-w" d={raster(armL)} fill={EDGE} /><path className="dca-part-arm-r-w" d={raster(armR)} fill={EDGE} /></>
const coarse = ([2, 4] as const).map(level => <g key={level} className={`dca-fx dca-fx-pixel-${level}`}>
  <path d={raster(any(shell, armL, armR, bulb), level)} fill={EDGE} />
  {painted(any(body, sleeveL, sleeveR), level)}
  <path d={raster(lamp, level)} fill={GOLD} />
  <path d={raster(visor, level)} fill={SCREEN} />
  {level === 2 && <path d="M360 574h76v114h-76ZM512 650h152v38H512Z" fill="#fff" />}
</g>)

const cells = (col: number, row: number, lines: string[]) => lines.flatMap((line, j) => [...line.matchAll(/#+/g)]
  .map(run => `M${512 + (col + run.index) * CELL} ${536 + (row + j) * CELL}h${run[0].length * CELL}v${CELL}h${-run[0].length * CELL}Z`)).join('')
const pixelFaces = {
  neutral: [cells(-4, 0, ['##', '.##', '..##', '.##', '##']), cells(1, 4, ['###'])],
  happy: [cells(-4, 0, ['#', '.#', '#']) + cells(2, 0, ['.#', '#', '.#']), cells(-2, 3, ['#..#', '.##'])],
  operator: [cells(-3, 1, ['#....#', '#....#']), cells(-1, 4, ['##'])],
  sleep: [cells(-4, 1, ['#.#..#.#', '.#....#']), cells(-1, 4, ['##'])],
}

function Pixel({ light, compact }: FigureProps) {
  const tip = statusFill(light) ?? GOLD
  return <>
    {compact ? <><Outline fill={EDGE} /><Inner fill={TONES[1]!} /><circle cx="512" cy="229" r="73" fill={tip} /><path d={VISOR_PATH} fill={SCREEN} /></> : <g shapeRendering="crispEdges">
      <g className="dca-fx-pixel-1">
        {spriteArms}
        <path className="dca-part-antenna-w" d={bulbPath} fill={EDGE} />
        <path className="dca-part-glow" d={bulbPath} fill={tip} />
        {spriteBody}
        <path className="dca-part-light" d={lampPath} fill={tip} />
        <path d={visorPath} fill={SCREEN} />
      </g>
      {coarse}
    </g>}
    <g className="dca-face-motion" shapeRendering="crispEdges"><g className="dca-fx-pixel-1">{Object.entries(pixelFaces).map(([name, [eyes, rest]]) => <g key={name} className={`dca-part-face dca-part-face-${name}`}>
      <path className="dca-part-eyes" d={eyes} fill="#fff" />
      <path className={name === 'neutral' ? 'dca-part-caret' : undefined} d={rest} fill={GOLD} />
    </g>)}</g></g>
  </>
}

const DOME = 'M201 720V640C201 440 330 338 512 338S823 440 823 640V720Z'
const HEM = `M-296.6 690V822${'q62.2 92 124.4 0t124.4 0'.repeat(6)}V690Z`
const FLAME = 'M512 322C450 322 412 284 412 236C412 176 480 166 500 86C560 126 612 176 612 236C612 284 574 322 512 322Z'
const WICK = 'M512 310C482 310 464 290 464 264C464 232 500 224 510 186C540 210 560 234 560 264C560 290 542 310 512 310Z'
const flames: Record<MascotLight, string[]> = {
  default: ['#4b6bff', '#5fd0ff', '#d9fbff'], error: ['#b3122c', '#ff4d4d', '#ffd0c2'], success: ['#0b8a4a', '#3ddc84', '#d9ffe4'],
}

function Ghost({ light, baseFace, compact }: FigureProps) {
  const uid = useId().replace(/:/g, '')
  const id = (name: string) => `dca-ghost-${name}-${uid}`
  const url = (name: string) => `url(#${id(name)})`
  const silhouette = <>
    <path d={DOME} />
    <g clipPath={url('sides')}><path className="dca-fx-ghost-hem" d={HEM} /></g>
    <rect className="dca-part-arm-l-w" x="151" y="490" width="164" height="225" rx="82" />
    <rect className="dca-part-arm-r-w" x="709" y="490" width="164" height="225" rx="82" />
  </>
  return <>
    <defs>
      <linearGradient id={id('paint')} gradientUnits="userSpaceOnUse" x1="512" y1="330" x2="512" y2="890"><stop stopColor="#fff" /><stop offset=".45" stopColor="#e6e9ff" /><stop offset="1" stopColor="#9fabff" /></linearGradient>
      <linearGradient id={id('flame')} gradientUnits="userSpaceOnUse" x1="512" y1="322" x2="512" y2="90">{flames[light].map((color, i) => <stop key={color} offset={i / 2} stopColor={color} />)}</linearGradient>
      <clipPath id={id('sides')}><rect x="201" y="600" width="622" height="400" /></clipPath>
      {!compact && <>
        <linearGradient id={id('fade')} gradientUnits="userSpaceOnUse" x1="512" y1="560" x2="512" y2="890"><stop stopColor="#fff" /><stop offset="1" stopColor="#fff" stopOpacity=".42" /></linearGradient>
        <mask id={id('mask')} maskUnits="userSpaceOnUse" x="-100" y="0" width="1224" height="1024"><rect x="-100" width="1224" height="1024" fill={url('fade')} /></mask>
        <filter id={id('form')} x="-18%" y="-18%" width="136%" height="136%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceAlpha" stdDeviation="20" result="soft" />
          <feComposite in="SourceAlpha" in2="soft" operator="arithmetic" k2="1" k3="-1" />
          <feColorMatrix values="0 0 0 0 .37  0 0 0 0 .42  0 0 0 0 .9  0 0 0 2.1 0" result="rim" />
          <feOffset in="SourceAlpha" dx="-34" dy="-22" />
          <feGaussianBlur stdDeviation="28" result="lit" />
          <feComposite in="SourceAlpha" in2="lit" operator="out" />
          <feColorMatrix values="0 0 0 0 .56  0 0 0 0 .61  0 0 0 0 1  0 0 0 .7 0" result="shade" />
          <feGaussianBlur in="SourceAlpha" stdDeviation="30" />
          <feColorMatrix values="0 0 0 0 .56  0 0 0 0 .64  0 0 0 0 1  0 0 0 .5 0" result="aura" />
          <feMerge><feMergeNode in="aura" /><feMergeNode in="SourceGraphic" /><feMergeNode in="shade" /><feMergeNode in="rim" /></feMerge>
        </filter>
        <filter id={id('glow')} x="-40%" y="-40%" width="180%" height="180%" colorInterpolationFilters="sRGB">
          <feGaussianBlur stdDeviation="18" result="halo" />
          <feMerge><feMergeNode in="halo" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </>}
    </defs>
    {compact && <g fill="#6b78ea" stroke="#6b78ea" strokeWidth="56">{silhouette}</g>}
    <g mask={compact ? undefined : url('mask')}><g className="dca-fx-ghost-body" filter={compact ? undefined : url('form')} fill={url('paint')}>
      {silhouette}
      <g className="dca-fx dca-skin-energy" fill={paintMaterials.ghost.accent} opacity="0">{silhouette}</g>
    </g></g>
    <path className="dca-part-glow" d={FLAME} fill={flames[light][2]} stroke={flames[light][2]} strokeWidth="36" strokeLinejoin="round" />
    <g className="dca-part-antenna-w"><g className="dca-fx-ghost-flame" filter={compact ? undefined : url('glow')}><path d={FLAME} fill={url('flame')} /><path d={WICK} fill="#fff" opacity=".85" /></g></g>
    <g className="dca-face-motion"><Faces baseFace={baseFace} mark="#2b2f77" accent="#2b2f77" /></g>
  </>
}

const spectrum = ['#ff8fd0', '#ffd27f', '#b4ff96', '#7feeff', '#9fadff', '#f093ff', '#ff8fd0']
const FOIL_INK = paintMaterials['laser-sticker'].shadow
const glint = (from: number, spread: number) => {
  const at = (deg: number) => `${(512 + 900 * Math.cos(deg * Math.PI / 180)).toFixed(0)} ${(621 + 900 * Math.sin(deg * Math.PI / 180)).toFixed(0)}`
  return `M512 621L${at(from)}L${at(from + spread)}Z`
}
const glints = glint(-150, 26) + glint(-62, 18) + glint(20, 24) + glint(110, 20)
const CURL = 'M842 740 684 858C706 806 700 772 694 742C746 762 794 758 842 740Z'
const CUT = 'M1260 428 284 1157H1400V428Z'

function LaserSticker({ light, baseFace, compact }: FigureProps) {
  const uid = useId().replace(/:/g, '')
  const id = (name: string) => `dca-laser-${name}-${uid}`
  const url = (name: string) => `url(#${id(name)})`
  const sheet = { x: 0, y: 0, width: 1024, height: 1024 }
  const foil = { x: -900, y: -900, width: 2824, height: 2824, fill: url('foil') }
  const status = statusFill(light)
  return <>
    <defs>
      <linearGradient id={id('foil')} gradientUnits="userSpaceOnUse" x1="170" y1="860" x2="680" y2="350" spreadMethod="repeat">{spectrum.map((color, i) => <stop key={i} offset={i / 6} stopColor={color} />)}</linearGradient>
      <linearGradient id={id('back')} gradientUnits="userSpaceOnUse" x1="696" y1="748" x2="770" y2="812"><stop stopColor="#c3c9dc" /><stop offset=".55" stopColor="#fff" /><stop offset="1" stopColor="#dfe3f0" /></linearGradient>
      <mask id={id('sheet')} maskUnits="userSpaceOnUse" {...sheet}><Outline fill="#fff" grow={22} /><path className="dca-fx-laser-peel" d={CUT} fill="#000" /></mask>
      <mask id={id('body')} maskUnits="userSpaceOnUse" {...sheet}><Inner fill="#fff" /></mask>
      {!compact && <filter id={id('shadow')} filterUnits="userSpaceOnUse" x="60" y="40" width="904" height="920"><feDropShadow dy="14" stdDeviation="14" floodColor={FOIL_INK} floodOpacity=".32" /></filter>}
    </defs>
    <g className="dca-part-sheet" filter={compact ? undefined : url('shadow')}>
      <g className="dca-part-sheet" mask={url('sheet')}>
        <g>
          <rect {...sheet} fill="#f6f7ff" />
          <g opacity=".6"><rect className="dca-fx-laser-foil" {...foil} /></g>
          <g mask={url('body')}><g transform="translate(150 90)"><rect className="dca-fx-laser-foil" {...foil} /></g></g>
          <path className="dca-fx-laser-glints" d={glints} fill="#fff" opacity=".5" />
          <rect className="dca-fx dca-skin-energy" {...sheet} fill={paintMaterials['laser-sticker'].accent} opacity="0" />
          <path className="dca-fx dca-fx-laser-sweep" d="M-420 1024 60 0H300L-180 1024Z" fill="#fff" />
          <path d={BODY_PATH} stroke={FOIL_INK} strokeWidth="16" />
          <path d={VISOR_PATH} fill={FOIL_INK} />
        </g>
        <circle className="dca-part-glow" cx="512" cy="229" r="96" fill={status ?? '#fff'} />
        {status && <circle className="dca-part-light" cx="512" cy="229" r="73" fill={status} />}
        <g className="dca-face-motion"><Faces baseFace={baseFace} mark="#fff" accent="#7feeff" /></g>
      </g>
      <path className="dca-fx-laser-peel" d={CURL} fill={url('back')} />
    </g>
  </>
}

const figures = { pixel: Pixel, ghost: Ghost, 'laser-sticker': LaserSticker } satisfies Record<string, (props: FigureProps) => ReactNode>
export type FigureSkinId = keyof typeof figures
export function isFigureSkin(id: string): id is FigureSkinId { return id in figures }

export function FigureSkin({ id, light = 'default', baseFace, compact = false }: { id: FigureSkinId } & Partial<FigureProps>) {
  const Figure = figures[id]
  return <Figure light={light} baseFace={baseFace} compact={compact} />
}
