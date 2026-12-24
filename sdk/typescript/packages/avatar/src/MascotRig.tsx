import { useId, type CSSProperties, type JSX, type ReactNode } from 'react'
import { Faces } from './Faces.js'
import { mascotPaletteOf, type PaletteLookup } from './palette.js'
import { GRAIN_MARK, type GrainFigure } from './GrainSkins.js'
import { RigMaterial, RigMaterialClip } from './RigMaterial.js'
import { antennaNeckPath, BODY_SHELL_PATH, VISOR_PATH } from './rigGeometry.js'

export type MascotExpression = 'neutral' | 'happy' | 'operator' | 'sleep'

export type MascotLight = 'default' | 'error' | 'success'

const STAR_ANTENNA = 'M512 156A168 168 0 0 0 596 240A168 168 0 0 0 512 324A168 168 0 0 0 428 240A168 168 0 0 0 512 156Z'

export interface BodyPaint {
  render: (id: string) => ReactNode
  shadow: string
}
export interface Faceplate {
  plate: ReactNode
  eyes: ReactNode
}

interface MascotRobotProps {
  baseFace?: number
  held?: ReactNode
  accessory?: ReactNode
  faceplate?: Faceplate
  top?: ReactNode
  headBack?: ReactNode
  back?: ReactNode
  front?: ReactNode
  surface?: ReactNode
  paint?: BodyPaint
  figure?: GrainFigure
  robot?: (light: MascotLight) => ReactNode
  expression?: MascotExpression
  light?: MascotLight
  size?: number
  className?: string
  style?: CSSProperties
  avatar?: { palette: number }
  paletteRegistry?: PaletteLookup
  antenna?: 'ball' | 'star'
}

export function MascotRig({
  expression = 'neutral',
  light = 'default',
  size = 48,
  className,
  style,
  avatar, paletteRegistry, top, headBack, back, front, surface, paint, figure, robot, baseFace, accessory, faceplate, held, antenna = 'ball'
}: MascotRobotProps): JSX.Element {
  const uid = useId().replace(/:/g, '')
  const blue = `dca-part-blue-${uid}`
  const blueMark = `dca-part-blue-mark-${uid}`
  const yellow = `dca-part-yellow-${uid}`
  const softShadow = `dca-part-soft-shadow-${uid}`
  const innerLift = `dca-part-inner-lift-${uid}`
  const laptopClip = `dca-part-laptop-clip-${uid}`
  const materialClip = `dca-part-material-clip-${uid}`
  const lightFill =
    light === 'error' ? 'var(--dca-error, #dc2626)' : light === 'success' ? 'var(--dca-success, #16a34a)' : `url(#${yellow})`
  const glowFill = light === 'error' ? 'var(--dca-error, #dc2626)' : light === 'success' ? 'var(--dca-success, #16a34a)' : figure ? GRAIN_MARK : '#f6b500'
  const star = antenna === 'star'
  const outline = figure?.field ?? '#fff'
  const face = figure ? { mark: GRAIN_MARK, accent: GRAIN_MARK } : { mark: `url(#${blueMark})`, accent: `url(#${yellow})` }

  const palette = mascotPaletteOf(avatar, paletteRegistry)
  const body0 = palette.bodyD
  const body1 = palette.bodyM
  const body2 = palette.bodyL
  const mark0 = palette.markD
  const mark1 = palette.markM
  const mark2 = palette.markL
  const softShadowColor = figure?.core ?? paint?.shadow ?? palette.shadow
  const innerLiftColor = paint?.shadow ?? (avatar ? palette.shadow : '#163a88')
  const propMark = avatar ? palette.markD : '#3161f7'
  const laptopLine = palette.markL
  const svgStyle = {
    '--dca-held-mark': `url(#${blueMark})`,
    '--dca-held-accent': `url(#${yellow})`,
    '--dca-part-body-paint': `url(#${blue})`,
    '--dca-part-shadow-color': softShadowColor,
    overflow: 'visible',
    ...style
  } as CSSProperties

  const antennaLight = star
    ? <path className="dca-part-light" d={STAR_ANTENNA} fill={lightFill} stroke={lightFill} strokeWidth="6" strokeLinejoin="round" filter={figure?.screenFilter} />
    : <circle className="dca-part-light" cx="512" cy="229" r="73" fill={lightFill} filter={figure?.screenFilter} />

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className ? `dca-part-robot ${className}` : 'dca-part-robot'}
      data-expression={expression}
      style={svgStyle}
      aria-hidden="true"
    >
      <defs>
        {paint ? paint.render(blue) : <linearGradient className="dca-paint-body" id={blue} x1="279" y1="766" x2="736" y2="334" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={body0} />
          <stop offset=".46" stopColor={body1} />
          <stop offset="1" stopColor={body2} />
        </linearGradient>}
        {figure ? figure.defs : <RigMaterialClip id={materialClip} />}
        <linearGradient className="dca-paint-mark" id={blueMark} x1="380" y1="696" x2="492" y2="557" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={mark0} style={{ '--dca-stop': mark0 } as CSSProperties} />
          <stop offset=".55" stopColor={mark1} style={{ '--dca-stop': mark1 } as CSSProperties} />
          <stop offset="1" stopColor={mark2} style={{ '--dca-stop': mark2 } as CSSProperties} />
        </linearGradient>
        <linearGradient id={yellow} x1="481" y1="174" x2="617" y2="713" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffcf11" />
          <stop offset="1" stopColor="#f6b500" />
        </linearGradient>
        <filter id={softShadow} x="-12%" y="-12%" width="124%" height="124%">
          <feDropShadow dx="0" dy="18" stdDeviation="24" floodColor={softShadowColor} floodOpacity=".18" />
        </filter>
        <filter id={innerLift} x="-8%" y="-8%" width="116%" height="116%">
          <feDropShadow dx="0" dy="10" stdDeviation="16" floodColor={innerLiftColor} floodOpacity=".1" />
        </filter>
        <clipPath id={laptopClip}>
          <rect x="358" y="716" width="308" height="128" rx="8" />
        </clipPath>
      </defs>

      <g transform="translate(512 528) scale(1.3) translate(-512 -512)">
        {back}
        {headBack}
        {robot ? robot(light) : <>
        <g filter={figure ? figure.figureFilter : `url(#${softShadow})`}>
          <path d={BODY_SHELL_PATH} fill={outline} />
          {/* Centered on the blue band (233 / 791) with uniform capsule halo so the outline survives raised-arm rotations. */}
          <rect className="dca-part-arm-l-w" x="151" y="476" width="164" height="247" rx="82" fill={outline} />
          <rect className="dca-part-arm-r-w" x="709" y="476" width="164" height="247" rx="82" fill={outline} />
          {!top && <path d={antennaNeckPath(star ? 359 : 337)} fill={outline} stroke={outline} strokeWidth="84" strokeLinejoin="round" strokeLinecap="round" />}
          {!top && (star
            ? <path className="dca-part-antenna-w" d={STAR_ANTENNA} fill={outline} stroke={outline} strokeWidth="86" strokeLinejoin="round" />
            : <circle className="dca-part-antenna-w" cx="512" cy="229" r="116" fill={outline} />)}
        </g>

        {!figure && <RigMaterial clipId={materialClip} paintId={blue} shadowId={innerLift} surface={surface} antenna={top ? undefined : star ? 359 : 337} />}
        <path d={VISOR_PATH} fill={figure?.core ?? '#fff'} filter={figure?.screenFilter} />
        {!top && (star
          ? <path className="dca-part-glow" d={STAR_ANTENNA} fill={glowFill} stroke={glowFill} strokeWidth="30" strokeLinejoin="round" filter={figure?.screenFilter} />
          : <circle className="dca-part-glow" cx="512" cy="229" r="96" fill={glowFill} filter={figure?.screenFilter} />)}
        {top ?? (figure ? light !== 'default' && <g transform="translate(512 229) scale(1.45) translate(-512 -229)" opacity=".9">{antennaLight}</g> : antennaLight)}
        </>}

        {held && <g className="dca-part-arm-l">{held}</g>}
        {accessory}
        {faceplate?.plate}
        {!robot && <g className="dca-face-motion" filter={figure?.glowFilter}>{faceplate ? faceplate.eyes : <Faces baseFace={baseFace} {...face} />}</g>}
        {front}

        {/* A white frame would melt into the white face screen behind it, so the lid
            is dark with a white stroke ring. */}
        <g className="dca-part-prop-laptop" transform="rotate(-2.5 512 800)">
          <g filter={`url(#${softShadow})`}>
            <rect x="338" y="698" width="348" height="164" rx="16" fill="#1d2433" stroke="#fff" strokeWidth="20" />
            <rect x="300" y="862" width="424" height="26" rx="13" fill="#fff" />
          </g>
          <g clipPath={`url(#${laptopClip})`}>
            <g className="dca-part-laptop-lines" strokeLinecap="round" strokeWidth="16" fill="none">
              <path d="M382 744h118" stroke={laptopLine} />
              <path d="M382 780h170" stroke="#5fd3a6" />
              <path d="M382 816h84" stroke={laptopLine} opacity="0.75" />
              <path className="dca-part-laptop-caret" d="M478 816h30" stroke="#ffcf11" />
              <path d="M382 852h140" stroke="#5fd3a6" opacity="0.8" />
              <path d="M382 888h96" stroke={laptopLine} />
            </g>
          </g>
        </g>

        {/* Anchored to the landed hand tip of the raised right arm
            (translate(-48,88) rotate(-128°) scaleY(0.8) → tip ≈ 878,497), so the pole
            overlaps the hand. tokens.css sequences arm-first-in / sign-first-out. */}
        <g className="dca-part-prop-sign" filter={`url(#${softShadow})`}>
          <rect x="866" y="356" width="24" height="150" rx="12" fill="#fff" />
          <rect x="758" y="190" width="240" height="170" rx="26" fill="#fff" />
          <path d="M843 247a37 37 0 0 1 70 12c0 24-36 36-36 36" stroke={propMark} strokeWidth="26" fill="none" strokeLinecap="round" />
          <circle cx="878" cy="343" r="15" fill={propMark} />
        </g>
      </g>
    </svg>
  )
}
