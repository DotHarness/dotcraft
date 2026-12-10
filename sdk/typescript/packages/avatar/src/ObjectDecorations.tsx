import type { CSSProperties, ReactNode } from 'react'
import type { HeadId } from './items.js'
import { Detail, Glow, Silhouette as S, useClipId } from './DecorationShapes.js'

const sparkle = 'M0-26C4-9 9-4 26 0C9 4 4 9 0 26C-4 9-9 4-26 0C-9-4-4-9 0-26Z'
const ringFront = 'M337 335A175 40 0 0 0 687 335'
const planetBand = `M230 278q23-12 46 0${'t46 0'.repeat(8)}v40q-23-12-46 0${'t-46 0'.repeat(8)}Z`
const planetSpots = 'M310 238a20 11 0 1 1 40 0a20 11 0 1 1-40 0ZM494 238a20 11 0 1 1 40 0a20 11 0 1 1-40 0ZM220 340a18 10 0 1 1 36 0a18 10 0 1 1-36 0ZM404 340a18 10 0 1 1 36 0a18 10 0 1 1-36 0ZM588 340a18 10 0 1 1 36 0a18 10 0 1 1-36 0Z'
function RingedPlanet() {
  const clip = useClipId()
  return <>
    <defs><clipPath id={clip}><circle cx="512" cy="300" r="92" /></clipPath></defs>
    <Glow blur={22} className="dca-fx-pulse"><circle cx="512" cy="312" r="150" fill="#f1e3c8" opacity=".5" /></Glow>
    <Glow blur={28} className="dca-fx-planet-flare"><circle cx="512" cy="312" r="168" fill="#ffe39a" /></Glow>
    <g transform="rotate(-16 512 335)">
      <ellipse cx="512" cy="335" rx="175" ry="40" stroke="#fff" strokeWidth="40" fill="none" />
      <ellipse cx="512" cy="335" rx="175" ry="40" stroke="#f1e3c8" strokeWidth="22" fill="none" />
      <path className="dca-fx dca-fx-planet-sweep" d={`${ringFront}A175 40 0 0 0 337 335`} pathLength={100} stroke="#ffcf11" strokeWidth="22" strokeLinecap="round" strokeDasharray="14 86" fill="none" />
    </g>
    <S d="M512 208a92 92 0 1 1 0 184a92 92 0 1 1 0-184Z" fill="#d9b07a" />
    <g clipPath={`url(#${clip})`}>
      <g className="dca-fx-planet-turn" fill="#b8875a"><path d={planetBand} /><Detail><path d={planetSpots} /></Detail></g>
    </g>
    <g transform="rotate(-16 512 335)">
      <path d={ringFront} stroke="#fff" strokeWidth="40" fill="none" />
      <path d={ringFront} stroke="#f1e3c8" strokeWidth="22" fill="none" />
      <path className="dca-fx dca-fx-planet-sweep" d={ringFront} pathLength={50} stroke="#ffcf11" strokeWidth="22" strokeLinecap="round" strokeDasharray="14 86" fill="none" />
      <g className="dca-fx dca-fx-planet-spark"><path d={sparkle} transform="translate(337 335)" fill="#ffcf11" stroke="#fff" strokeWidth="12" strokeLinejoin="round" paintOrder="stroke fill" /></g>
    </g>
  </>
}

const ufoLights: [number, number][] = [[380, 309], [432, 321], [512, 326], [592, 321], [644, 309]]
const abducted: [x: number, y: number, dx: number, delay: number][] = [[470, 428, 34, 0], [554, 432, -34, .14], [512, 440, 0, .28]]
function Ufo() {
  const beam = useClipId()
  return <g className="dca-fx-hover" style={{ transformOrigin: '512px 300px' }}>
    <g className="dca-fx-ufo-dip" style={{ transformOrigin: '512px 300px' }}>
      <defs><linearGradient id={beam} x1="0" y1="336" x2="0" y2="404" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#b8f1ff" stopOpacity=".95" /><stop offset="1" stopColor="#c7f6ff" stopOpacity=".45" /></linearGradient></defs>
      <g className="dca-fx-ufo-beam" style={{ transformOrigin: '512px 336px' }}>
        <path className="dca-fx-pulse" d="M452 336 402 404h220l-50-68Z" fill={`url(#${beam})`} />
        <path className="dca-fx dca-fx-ufo-core" d="M482 336 458 404h108l-24-68Z" fill="#f4feff" />
      </g>
      <g className="dca-fx" fill="#ffcf11" stroke="#fff" strokeWidth="10" strokeLinejoin="round" paintOrder="stroke fill">
        {abducted.map(([x, y, dx, delay]) => <g key={x} transform={`translate(${x} ${y})`}>
          <path className="dca-fx-ufo-abduct" d={sparkle} style={{ '--dca-dx': `${dx}px`, animationDelay: `${delay}s` } as CSSProperties} />
        </g>)}
      </g>
      <S d="M432 296c0-50 36-86 80-86s80 36 80 86Z" fill="#a2c5d1" />
      <S d="M342 304c0-26 76-46 170-46s170 20 170 46-76 46-170 46-170-20-170-46Z" fill="#8b95a5" />
      <g fill="#f6b500">{ufoLights.map(([x, y], i) => <circle key={x} className="dca-fx dca-fx-ufo-chase" cx={x} cy={y} r="12" style={{ animationDelay: `${(i * .3 - 1.5).toFixed(1)}s` }} />)}</g>
    </g>
  </g>
}

const lavaBombs: [dx: number, up: number, down: number, delay: number][] = [[-214, -156, 80, 0], [-152, -96, 82, .14], [166, -118, 82, .07], [214, -164, 78, .2]]
function MiniVolcano() {
  return <>
    <Glow blur={20} className="dca-fx-pulse"><ellipse cx="512" cy="244" rx="90" ry="48" fill="#ff8a3d" opacity=".75" /></Glow>
    <Glow blur={30} className="dca-fx-volcano-flash"><ellipse cx="512" cy="232" rx="130" ry="80" fill="#ffd166" /></Glow>
    <g fill="#a59c99" stroke="#fff" strokeWidth="10" paintOrder="stroke fill">
      <path className="dca-fx dca-fx-volcano-ash" d="M462 206a30 30 0 1 1 60 0a30 30 0 1 1-60 0ZM486 184a40 40 0 1 1 80 0a40 40 0 1 1-80 0ZM530 210a30 30 0 1 1 60 0a30 30 0 1 1-60 0ZM434 214a24 24 0 1 1 48 0a24 24 0 1 1-48 0Z" style={{ transformOrigin: '512px 200px' }} />
      <path className="dca-fx dca-fx-steam" d="M476 228a16 16 0 1 1 32 0a16 16 0 1 1-32 0ZM492 218a22 22 0 1 1 44 0a22 22 0 1 1-44 0ZM521 230a15 15 0 1 1 30 0a15 15 0 1 1-30 0Z" />
      <path className="dca-fx dca-fx-steam" d="M506 178a14 14 0 1 1 28 0a14 14 0 1 1-28 0ZM522 170a15 15 0 1 1 30 0a15 15 0 1 1-30 0Z" style={{ animationDelay: '-.9s' }} />
      <circle className="dca-fx dca-fx-steam" cx="514" cy="134" r="11" style={{ animationDelay: '-1.7s' }} />
    </g>
    <g className="dca-fx" stroke="#fff" strokeWidth="14" paintOrder="stroke fill">
      {lavaBombs.map(([dx, up, down, delay]) => <g key={dx} className="dca-fx-volcano-bomb" style={{ '--dca-dx': `${dx}px`, '--dca-up': `${up}px`, '--dca-down': `${down}px`, animationDelay: `${delay}s` } as CSSProperties}>
        <g className="dca-fx-volcano-arc"><circle cx="512" cy="304" r="26" fill="#ff8a3d" /><circle cx="504" cy="296" r="10" fill="#ffd166" stroke="none" /></g>
      </g>)}
    </g>
    <g className="dca-fx-volcano-quake" style={{ transformOrigin: '512px 400px' }}>
      <S d="M372 400C416 396 448 340 460 262q2-16 16-16h72q14 0 16 16c12 78 44 134 88 138Z" fill="#564545" />
      <path d="M532 246h16q14 0 16 16c12 78 44 134 88 138h-76c-18-44-32-100-44-154Z" fill="#3f3232" />
      <path className="dca-fx dca-fx-volcano-tongue" d="M470 282c-2 30-10 56-22 78a12 12 0 0 0 20 12c14-26 22-56 24-90Z" fill="#ffb347" style={{ transformOrigin: '481px 282px' }} />
      <path className="dca-fx-volcano-lava" d="M460 262q2-16 16-16h72q14 0 16 16l4 28c0 26-16 26-16 0q-10-8-20-2c0 16-14 16-14 0q-12-8-24 0c0 22-16 22-16 0l-20-2Z" fill="#e8451f" />
      <ellipse className="dca-fx-volcano-crater" cx="512" cy="256" rx="42" ry="9" fill="#ffb347" />
    </g>
  </>
}

const talons = 'M512 360v36M548 358v38M518 399h-28q-8 0-8 8M554 399h-28q-8 0-8 8'
const embers: [dx: number, dy: number, delay: number][] = [[-164, -70, 0], [-70, -136, .05], [40, -150, .02], [130, -110, .07], [170, -20, .04]]
function PhoenixPerch() {
  return <>
    <Glow blur={24} className="dca-fx-pulse"><ellipse cx="596" cy="252" rx="132" ry="104" fill="#ffb347" opacity=".45" /></Glow>
    <Glow blur={30} className="dca-fx-phoenix-flare"><ellipse cx="572" cy="260" rx="190" ry="150" fill="#ffcf4a" /></Glow>
    <g className="dca-fx-phoenix-regrow" style={{ transformOrigin: '590px 350px' }}>
      <g className="dca-fx-flame" style={{ transformOrigin: '596px 330px' }}>
        <S d="M590 356C640 364 700 330 724 282Q706 300 682 290Q722 248 716 196Q696 222 668 236Q684 184 654 142C644 190 596 236 570 300Z" fill="#ffb02e" />
        <path d="M600 340C640 344 684 320 700 290Q684 296 668 292Q694 256 690 222Q672 244 654 252Q664 212 646 180C636 216 608 250 590 300Z" fill="#ffe27a" />
      </g>
    </g>
    <g className="dca-fx-phoenix-regrow" style={{ transformOrigin: '470px 234px' }}>
      <g className="dca-fx-flame" style={{ transformOrigin: '466px 226px', animationDelay: '-.21s' }}>
        <S d="M444 230C436 206 446 182 466 168Q468 190 480 196Q496 176 522 174Q506 190 504 200Q518 196 532 204C516 222 500 232 488 236Z" fill="#ffb02e" />
      </g>
    </g>
    <g className="dca-fx" fill="#ee6a2c" stroke="#fff" strokeWidth="10" paintOrder="stroke fill">
      {embers.map(([dx, dy, delay]) => <circle key={dx} className="dca-fx-phoenix-ember" cx="560" cy="290" r="17" style={{ '--dca-dx': `${dx}px`, '--dca-dy': `${dy}px`, animationDelay: `${delay}s` } as CSSProperties} />)}
    </g>
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={talons} stroke="#fff" strokeWidth="25" /><path d={talons} stroke="#6b4a36" strokeWidth="11" />
    </g>
    <S d="M424 258a38 38 0 1 1 76 0a38 38 0 1 1-76 0ZM460 304a74 48 14 1 1 144 36a74 48 14 1 1-144-36Z" fill="#ee6a2c" />
    <path d="M488 306c30-22 92-22 136 12l-28 6 18 18-30 2 10 16c-40 4-84-4-106-54Z" fill="#c2412a" />
    <path d="M430 248 396 262 432 274Z" fill="#ffcf4a" stroke="#fff" strokeWidth="10" strokeLinejoin="round" paintOrder="stroke fill" />
    <circle cx="452" cy="252" r="7" fill="#3b2418" />
    <g className="dca-fx dca-fx-phoenix-pyre" style={{ transformOrigin: '566px 408px' }}>
      <S d="M452 408C400 400 368 350 384 300Q394 262 440 168Q468 226 498 232Q508 178 548 128Q566 196 596 206Q614 162 650 136Q660 200 690 222Q708 206 730 184Q754 270 740 330C730 384 692 408 640 408Z" fill="#ffb02e" />
      <path d="M470 398C432 390 414 352 426 314Q436 284 460 236Q482 274 508 280Q518 230 550 190Q564 250 592 258Q608 220 638 196Q648 256 672 270Q692 262 708 246Q722 300 712 340C704 380 676 398 640 398Z" fill="#ffe27a" />
    </g>
  </>
}

function SatelliteDish() {
  return <>
    <S d="M472 404v-12q0-14 14-14h12v-72h28v72h12q14 0 14 14v12Z" fill="#8b95a5" />
    <g transform="translate(512 306) rotate(26)">
      <S d="M-150-76A150 34 0 0 1 150-76A150 76 0 0 1-150-76Z" fill="#8b95a5" />
      <ellipse cy="-76" rx="150" ry="34" fill="#dce8f4" />
      <path d="M0-76v-84" stroke="#fff" strokeWidth="30" strokeLinecap="round" /><path d="M0-76v-84" stroke="#8b95a5" strokeWidth="14" strokeLinecap="round" />
      <circle cy="-168" r="24" fill="#f6b500" stroke="#fff" strokeWidth="12" paintOrder="stroke fill" />
    </g>
  </>
}

function WindUpKey() {
  return <>
    <S d="M497 380V256h30v124Z" fill="#c99139" />
    <S d="M478 404v-14q0-14 14-14h40q14 0 14 14v14Z" fill="#c99139" />
    <g className="dca-fx-spin-flat-slow" style={{ transformOrigin: '512px 236px' }}>
      <path d="M494 212h36a70 70 0 1 1 0 48h-36a70 70 0 1 1 0-48ZM400 236a30 30 0 1 0 60 0a30 30 0 1 0-60 0ZM564 236a30 30 0 1 0 60 0a30 30 0 1 0-60 0Z" fill="#efc65c" fillRule="evenodd" stroke="#fff" strokeWidth="18" strokeLinejoin="round" paintOrder="stroke fill" />
    </g>
  </>
}

const crabLegs = 'M436 354 400 366 388 404M458 370 434 382 428 406M588 354 624 366 636 404M566 370 590 382 596 406'
const crabClaw = (x: number, flip: number) => <g transform={`translate(${x} 238) scale(${flip} 1) rotate(-14)`}>
  <path d="M14 90 0 18" stroke="#fff" strokeWidth="42" strokeLinecap="round" /><path d="M14 90 0 18" stroke="#e8654f" strokeWidth="24" strokeLinecap="round" />
  <S d="M-34-6C-68-44-60-98-16-116C-28-84-26-58 0-36Z" fill="#e8654f" />
  <g className="dca-fx-swing" style={{ transformOrigin: '0px -8px' }}><S d="M26-20C50-44 48-80 22-100C16-74 10-58-8-40Z" fill="#e8654f" /></g>
  <S d="M-38 0a38 38 0 1 1 76 0a38 38 0 1 1-76 0Z" fill="#e8654f" />
</g>
function Crab() {
  return <>
    <g fill="none" strokeLinecap="round" strokeLinejoin="round"><path d={crabLegs} stroke="#fff" strokeWidth="30" /><path d={crabLegs} stroke="#c24a3a" strokeWidth="14" /></g>
    {crabClaw(404, 1)}{crabClaw(620, -1)}
    <S d="M404 330a108 54 0 1 1 216 0a108 54 0 1 1-216 0Z" fill="#e8654f" />
    <path d="M408 344c36 28 172 28 208 0-10 24-52 40-104 40s-94-16-104-40Z" fill="#c24a3a" />
    <g stroke="#fff" strokeWidth="10" paintOrder="stroke fill"><circle cx="484" cy="300" r="15" fill="#fff4ef" /><circle cx="540" cy="300" r="15" fill="#fff4ef" /></g>
    <g fill="#2b2f3a"><circle cx="486" cy="301" r="7" /><circle cx="542" cy="301" r="7" /></g>
  </>
}

function Cupcake() {
  return <>
    <S d="M499 236v-62a13 13 0 0 1 26 0v62Z" fill="#7fc7d9" />
    <g className="dca-fx-flame" style={{ transformOrigin: '512px 166px' }}>
      <S d="M512 116c13 15 19 25 19 35a19 19 0 0 1-38 0c0-10 6-20 19-35Z" fill="#ffb347" stroke={12} />
      <path d="M512 136c6 8 9 13 9 18a9 9 0 0 1-18 0c0-5 3-10 9-18Z" fill="#ffe08a" />
    </g>
    <S d="M414 328h196l-24 76H438Z" fill="#7fc7d9" />
    <Detail><path d="M466 342l5 50M512 342v52M558 342l-5 50" stroke="#5aa6ba" strokeWidth="11" strokeLinecap="round" /></Detail>
    <S d="M422 296h180a28 28 0 0 1 0 56H422a28 28 0 0 1 0-56ZM448 256h128a26 26 0 0 1 0 52H448a26 26 0 0 1 0-52ZM476 222h72a22 22 0 0 1 0 44h-72a22 22 0 0 1 0-44Z" fill="#f2a0b4" />
    <path d="M394 324a28 28 0 0 0 28 28h180a28 28 0 0 0 28-28c-34 13-202 13-236 0Z" fill="#e07f99" />
  </>
}

const delay = (seconds: number): CSSProperties => ({ animationDelay: `${seconds}s` })
const origin = (x: number, y: number, extra?: CSSProperties): CSSProperties => ({ transformOrigin: `${x}px ${y}px`, ...extra })
const vars = (values: Record<string, string | number>, extra?: CSSProperties) => ({ ...values, ...extra }) as CSSProperties
const cog = (cx: number, cy: number, teeth: number, pitch: number, phase: number) => {
  const outer = pitch + 13, root = pitch - 13
  const at = (r: number, deg: number) => `${(cx + r * Math.cos(deg * Math.PI / 180)).toFixed(1)} ${(cy + r * Math.sin(deg * Math.PI / 180)).toFixed(1)}`
  const tip = 10 / outer * 180 / Math.PI, base = 15 / root * 180 / Math.PI
  return `M${Array.from({ length: teeth }, (_, k) => {
    const a = phase + k * 360 / teeth
    return [at(root, a - base), at(outer, a - tip), at(outer, a + tip), at(root, a + base)].join('L')
  }).join('L')}Z`
}
const ring = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0-${r * 2} 0Z`
const spokes = (cx: number, cy: number, r: number, holes: number, hole: number, phase = 0) => Array.from({ length: holes }, (_, k) => {
  const a = (phase + k * 360 / holes) * Math.PI / 180
  return ring(cx + r * Math.cos(a), cy + r * Math.sin(a), hole)
}).join('')
const G = {
  big: { cx: 492, cy: 286, n: 10, r: 95 },
  small: { cx: 492 + 152 * Math.cos(-28 * Math.PI / 180), cy: 286 + 152 * Math.sin(-28 * Math.PI / 180), n: 6, r: 57 },
} as const
const tinyAt = { cx: G.small.cx + 104.5 * Math.cos(58 * Math.PI / 180), cy: G.small.cy + 104.5 * Math.sin(58 * Math.PI / 180), n: 5, r: 47.5 }
const bigPhase = -28
const smallPhase = (-28 + 180) - 180 / 6
const tinyPhase = (58 + 180) - 180 / 5 + 0

function Gears() {
  const gear = (g: { cx: number; cy: number; n: number; r: number }, phase: number, fill: string, k: number, holes: ReactNode, hub: string) =>
    <g className="dca-fx-gear" style={vars({ '--dca-fx-k': k }, origin(g.cx, g.cy))}>
      <path d={cog(g.cx, g.cy, g.n, g.r, phase) + holes} fill={fill} fillRule="evenodd" stroke="#fff" strokeWidth="16" strokeLinejoin="round" paintOrder="stroke fill" />
      <circle cx={g.cx} cy={g.cy} r={g.r * .3} fill={hub} stroke="#fff" strokeWidth="8" paintOrder="stroke fill" />
      <circle cx={g.cx} cy={g.cy} r={g.r * .1} fill="#3c4658" />
    </g>
  return <>
    <g className="dca-fx dca-fx-gear-steam" fill="#fff" stroke="#dce4ee" strokeWidth="5">
      <circle cx="364" cy="204" r="22" /><circle cx="342" cy="176" r="16" style={delay(.12)} /><circle cx="372" cy="150" r="12" style={delay(.24)} />
    </g>
    <S d="M352 404V300h24v104Z" fill="#b8733f" stroke={14} />
    <S d="M344 236h40l-6 64h-28Z" fill="#d9a53a" stroke={14} />
    <path d="M352 256h24" stroke="#8a5a20" strokeWidth="6" />
    {gear(tinyAt, tinyPhase, '#c8743f', 2, spokes(tinyAt.cx, tinyAt.cy, 25, 3, 8), '#efc65c')}
    {gear(G.small, smallPhase, '#a7b1c0', -10 / 6, spokes(G.small.cx, G.small.cy, 32, 4, 9, 45), '#efc65c')}
    {gear(G.big, bigPhase, '#d9a53a', 1, spokes(G.big.cx, G.big.cy, 54, 5, 15, -90), '#8b95a5')}
    <g className="dca-fx dca-fx-gear-glint" style={origin(G.big.cx, G.big.cy)}>
      <path d={`M${G.big.cx - 70} ${G.big.cy - 40}a80 80 0 0 1 60-38`} stroke="#fff3c4" strokeWidth="10" strokeLinecap="round" fill="none" />
    </g>
    <S d="M404 404v-38a14 14 0 0 1 14-14h188a14 14 0 0 1 14 14v38Z" fill="#8a5a20" stroke={16} />
    <path d="M412 366h200" stroke="#b8733f" strokeWidth="8" strokeLinecap="round" />
    <Detail><g fill="#efc65c"><circle cx="426" cy="388" r="6" /><circle cx="598" cy="388" r="6" /></g></Detail>
    <circle cx="512" cy="380" r="22" fill="#fff8e6" stroke="#efc65c" strokeWidth="7" />
    <path d="M498 380a14 14 0 0 1 24-10" stroke="#5aa6ba" strokeWidth="5" fill="none" />
    <path d="M522 370a14 14 0 0 1 4 10" stroke="#e8654f" strokeWidth="5" fill="none" />
    <g className="dca-fx-gauge" style={origin(512, 382)}><path d="M512 382 512 364" stroke="#2b2f3a" strokeWidth="5" strokeLinecap="round" /></g>
  </>
}

const raindrop = 'M0-24C6-12 14-2 14 8A14 14 0 0 1-14 8C-14-2-6-12 0-24Z'
const rain: [number, number, string][] = [[446, 312, '0s'], [446, 362, '-1.3s'], [512, 326, '-.6s'], [512, 372, '-1.9s'], [578, 308, '-1s'], [578, 358, '-2.2s']]
const cloud = 'M404 218h216a36 36 0 0 1 0 72H404a36 36 0 0 1 0-72ZM396 208a50 50 0 1 1 100 0a50 50 0 1 1-100 0ZM466 186a64 64 0 1 1 128 0a64 64 0 1 1-128 0ZM570 222a44 44 0 1 1 88 0a44 44 0 1 1-88 0Z'
function RainCloud() {
  const clip = useClipId()
  return <>
    <path d="M446 260V386M512 260V386M578 260V386" stroke="#4f7cf6" strokeOpacity=".35" strokeWidth="28" strokeLinecap="round" />
    <g fill="#4f7cf6" stroke="#fff" strokeWidth="8" paintOrder="stroke fill">
      {rain.map(([x, y, delay]) => <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}><path className="dca-fx dca-fx-steam" d={raindrop} style={{ animationDirection: 'reverse', animationDelay: delay }} /></g>)}
    </g>
    <g className="dca-fx-hover">
      <defs><clipPath id={clip}><path d={cloud} /></clipPath></defs>
      <path className="dca-fx dca-fx-zap" d="M556 282 512 346h28l-13 34 47-60h-28Z" fill="#ffcf11" stroke="#fff" strokeWidth="12" strokeLinejoin="round" paintOrder="stroke fill" style={{ transformOrigin: '552px 288px', animationDelay: '2.8s' }} />
      <S d={cloud} fill="#dfe5ee" />
      <path d={cloud} transform="translate(10 16)" fill="#9aa6b8" clipPath={`url(#${clip})`} />
      <path className="dca-fx dca-fx-strike" d={cloud} fill="#fff" fillOpacity=".75" style={{ animationDelay: '2.8s' }} />
    </g>
  </>
}

const bolt = 'M548 160 438 320h70l-32 84 116-150h-70Z'
const boltSparks: [string, string][] = [['M470 398 446 382 434 406 408 394 396 426', '2.4s'], ['M484 400 508 384 520 408 546 396 558 428', '2.5s']]
function Lightning() {
  return <>
    <Glow blur={20} className="dca-fx-pulse"><path d={bolt} fill="#fff3c4" opacity=".8" /></Glow>
    <g className="dca-fx dca-fx-strike" style={{ animationDelay: '2.4s' }}><Glow blur={28}><path d={bolt} fill="#fffbe6" stroke="#fffbe6" strokeWidth="36" strokeLinejoin="round" /></Glow></g>
    {boltSparks.map(([d, delay]) => <g key={delay} className="dca-fx dca-fx-zap" fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ transformOrigin: '477px 400px', animationDelay: delay }}>
      <path d={d} stroke="#fff" strokeWidth="28" /><path d={d} stroke="#ffcf11" strokeWidth="12" />
    </g>)}
    <g className="dca-fx-jolt" style={{ transformOrigin: '476px 404px', animationDelay: '2.4s' }}>
      <S d={bolt} fill="#ffcf11" />
      <path className="dca-fx dca-fx-strike" d={bolt} fill="#fffbe6" style={{ animationDelay: '2.4s' }} />
    </g>
  </>
}

const facetGlint = (d: string, delay: string) => <path className="dca-fx dca-fx-facet-flash" d={d} fill="#fff" style={{ animationDelay: delay }} />
function CrystalCluster() {
  return <>
    <Glow blur={20} className="dca-fx-pulse"><path d="M512 200 560 320 512 404 464 320Z" fill="#c4b5fd" opacity=".8" /></Glow>
    <S d="M440 270 474 340 446 404 412 340Z" fill="#a78bfa">{facetGlint('M440 270 474 340 446 404Z', '3s')}</S>
    <S d="M584 270 618 340 590 404 556 340Z" fill="#a78bfa">{facetGlint('M584 270 618 340 590 404Z', '3.5s')}</S>
    <S d="M512 200 560 320 512 404 464 320Z" fill="#8b5cf6"><path d="M512 200 536 320 512 404Z" fill="#c4b5fd" />{facetGlint('M512 200 560 320 512 404Z', '3.25s')}</S>
    <path className="dca-fx dca-fx-shard" d="M552 254 574 290 552 326 530 290Z" fill="#c4b5fd" stroke="#fff" strokeWidth="10" strokeLinejoin="round" paintOrder="stroke fill" style={{ animationDelay: '3.7s' }} />
  </>
}

function ManekiNeko() {
  const clip = useClipId()
  const body = 'M408 404c-10-60 10-104 48-124h112c38 20 58 64 48 124ZM412 232a100 84 0 1 1 200 0a100 84 0 1 1-200 0Z'
  return <>
    <defs><clipPath id={clip}><path d={body} /></clipPath></defs>
    <Glow blur={24} className="dca-fx-pulse"><ellipse cx="530" cy="270" rx="150" ry="136" fill="#ffd970" opacity=".55" /></Glow>
    <g className="dca-fx-swing" style={{ transformOrigin: '588px 316px' }}>
      <path d="M588 316 630 214" stroke="#fff" strokeWidth="76" strokeLinecap="round" /><path d="M588 316 630 214" stroke="#efc65c" strokeWidth="58" strokeLinecap="round" />
      <S d="M596 194a38 38 0 1 1 76 0a38 38 0 1 1-76 0Z" fill="#efc65c" />
      <circle cx="634" cy="198" r="15" fill="#fff3c4" />
    </g>
    <S d="M424 196 436 116 490 160ZM600 196 588 116 534 160Z" fill="#efc65c" />
    <S d={body} fill="#efc65c" />
    <path d="M440 172 446 138 474 160ZM584 172 578 138 550 160Z" fill="#e8654f" />
    <path d="M430 300c40 22 124 22 164 0v24c-40 22-124 22-164 0Z" fill="#e8654f" />
    <circle cx="512" cy="338" r="15" fill="#f6b500" stroke="#fff" strokeWidth="8" paintOrder="stroke fill" />
    <path d="M470 232q14-16 28 0M526 232q14-16 28 0" stroke="#6e4a2e" strokeWidth="10" strokeLinecap="round" fill="none" />
    <path d="M504 254h16l-8 9Z" fill="#e8654f" />
    <g clipPath={`url(#${clip})`}><g transform="translate(520 0) scale(.3 1)"><g className="dca-fx dca-fx-sheen" fill="#fff"><path d="M70 100h110L30 420H-80Z" opacity=".5" /></g></g></g>
    <path className="dca-fx dca-fx-star-pop" d="M528 96Q535 133 562 140Q535 147 528 184Q521 147 494 140Q521 133 528 96Z" fill="#fffbe6" stroke="#fff" strokeWidth="10" strokeLinejoin="round" paintOrder="stroke fill" style={{ animationDelay: '3.6s' }} />
    <g transform="translate(500 150)"><g className="dca-fx dca-fx-coin-toss" style={{ animationDelay: '3.6s' }}><g className="dca-fx-coin-flip" style={{ animationDelay: '3.6s' }}>
      <circle r="30" fill="#f6b500" stroke="#fff" strokeWidth="10" paintOrder="stroke fill" /><circle r="16" fill="#ffd970" />
    </g></g></g>
  </>
}

export function ObjectDecoration({ id }: { id: HeadId }) {
  switch (id) {
    case 'ringed-planet': return <RingedPlanet />
    case 'cat-ears': return <>
      <S d="M340 404 384 210 520 380Z" fill="#c9a27e" /><path d="M374 388 396 268 480 372Z" fill="#f2a0b4" />
      <S d="M684 404 640 210 504 380Z" fill="#c9a27e" /><path d="M650 388 628 268 544 372Z" fill="#f2a0b4" />
    </>
    case 'mushroom': return <>
      <rect x="470" y="356" width="84" height="52" rx="16" fill="#fff1dc" stroke="#fff" strokeWidth="18" paintOrder="stroke fill" />
      <S d="M352 366c0-90 72-160 160-160s160 70 160 160c0 26-20 40-46 40H398c-26 0-46-14-46-40Z" fill="#e8654f" />
      <g fill="#fff4ef"><circle cx="430" cy="300" r="24" /><circle cx="540" cy="266" r="20" /><circle cx="600" cy="334" r="18" /><circle cx="490" cy="350" r="16" /></g>
    </>
    case 'shark-fin': return <>
      <S d="M446 404c10-92 42-166 104-214 22 62 72 134 118 214Z" fill="#8b95a5" />
      <path d="M480 404c8-64 30-118 70-160 12 42 34 96 68 160Z" fill="#a7b1c0" />
    </>
    case 'ice-cream': return <>
      <S d="M440 330 512 130 584 330Z" fill="#e0ad84" />
      <S d="M512 258a82 82 0 1 1 0 164a82 82 0 1 1 0-164Z" fill="#f2a0b4" />
      <circle cx="512" cy="120" r="20" fill="#e8654f" stroke="#fff" strokeWidth="10" paintOrder="stroke fill" />
    </>
    case 'flower-crown': return <>
      <S d="M330 404c40-40 324-40 364 0v4H330Z" fill="#89b875" />
      <g stroke="#fff" strokeWidth="12" paintOrder="stroke fill">
        <circle cx="372" cy="392" r="26" fill="#f2a0b4" /><circle cx="442" cy="376" r="26" fill="#f6b500" /><circle cx="512" cy="370" r="28" fill="#f2a0b4" /><circle cx="582" cy="376" r="26" fill="#f6b500" /><circle cx="652" cy="392" r="26" fill="#f2a0b4" />
      </g>
      <g fill="#fff"><circle cx="372" cy="392" r="9" /><circle cx="442" cy="376" r="9" /><circle cx="512" cy="370" r="10" /><circle cx="582" cy="376" r="9" /><circle cx="652" cy="392" r="9" /></g>
    </>
    case 'lightning': return <Lightning />
    case 'crystal-cluster': return <CrystalCluster />
    case 'ufo': return <Ufo />
    case 'mini-volcano': return <MiniVolcano />
    case 'phoenix-perch': return <PhoenixPerch />
    case 'poop': return <>
      <S d="M393 315c-17-37 10-65 57-67-12-33 15-48 39-53 21-5 29-17 27-35 52 20 69 43 55 75 47 0 72 35 52 73 70 9 81 92 8 92H389c-67 0-62-77 4-85Z" fill="#a97b5f" />
      <path d="M397 313c64 19 157 22 227-5-9 32-171 60-227 5Zm53-65c35 16 80 15 121-13-1 31-82 49-121 13Z" fill="#805840" />
      <Detail><path d="M391 365h142M468 290h37" stroke="#c49976" strokeWidth="14" strokeLinecap="round" /></Detail>
    </>
    case 'banana': return <>
      <S d="M350 243c15 80 71 93 143 65 59-24 100-64 131-119l11-23 32 8-5 25c8 89-61 185-164 202-100 17-172-45-174-135l-7-21 24-15Z" fill="#f3cf62" />
      <path d="M350 243c15 80 71 93 143 65 59-24 100-64 131-119-28 112-139 176-204 145-37-18-58-49-70-91Z" fill="#dbaa40" />
      <path d="m624 189 11-23 32 8-5 25Zm-300 77-7-21 24-15 9 13 5 26Z" fill="#89705a" />
      <Detail><path d="M422 375c81 23 170-30 209-107" stroke="#ffe7a0" strokeWidth="12" strokeLinecap="round" fill="none" /></Detail>
    </>
    case 'fried-egg': return <>
      <S d="M343 330c-32-39 8-82 54-76 33-47 99-37 124-12 73-34 130 5 137 37 53 0 71 60 32 80-4 37-58 44-91 39H427c-39 6-101-25-84-68Z" fill="#fff9e8" />
      <path d="M344 351c40 33 121 28 168 26 76 3 129 1 178-18-4 37-58 44-91 39H427c-34 5-87-18-83-47Z" fill="#e6d9bb" />
      <ellipse cx="513" cy="299" rx="72" ry="56" fill="#f3be43" />
      <Detail><path d="M475 283c9-14 24-18 38-18" stroke="#ffe39a" strokeWidth="13" strokeLinecap="round" /></Detail>
    </>
    case 'rubber-duck': return <>
      <S d="M403 277c-13-10-20-29-17-47 8-57 94-71 121-21 16 28 5 52-5 64 42 17 83 19 115 4l39-25c13-8 22 0 16 15l-20 49c16 51-24 87-83 87H460c-58 0-89-47-57-85l-40-8c-24-5-28-21-3-27Z" fill="#f6d05e" />
      <path d="M416 354c47 32 184 26 236-38 16 51-24 87-83 87H460c-38 0-65-20-66-44Z" fill="#e4ae3e" />
      <path d="m407 277-47 6c-25 6-21 22 3 27l44 8c20-2 20-35 0-41Z" fill="#e58b4b" />
      <circle cx="431" cy="246" r="9" fill="#6e563e" />
      <Detail><path d="M500 318c16-8 51-8 63 7-11 22-39 27-63 16" stroke="#e4ae3e" strokeWidth="12" strokeLinecap="round" fill="none" /></Detail>
    </>
    case 'paper-boat': return <>
      <S d="m330 297 74 0 102-115 118 115h70l-84 102H414Z" fill="#d6e7eb" />
      <path d="m404 297 102-115 7 115Z" fill="#f1f7f5" /><path d="m506 182 118 115H513Z" fill="#92b5c1" />
      <path d="m330 297 182 50 182-50-84 102H414Z" fill="#92b5c1" /><path d="m330 297 182 50-98 52Z" fill="#d6e7eb" />
      <Detail><path d="m512 347 98 52" stroke="#7a9eac" strokeWidth="6" /></Detail>
    </>
    case 'traffic-cone': return <>
      <S d="m485 211-80 151h-44c-18 0-21 37 0 37h302c21 0 18-37 0-37h-44l-80-151c-8-15-46-15-54 0Z" fill="#ed985f" />
      <path d="m445 287 134 0 22 41H423Z" fill="#fff0dd" /><path d="m519 204 100 158h-45Z" fill="#c96c43" opacity=".35" />
      <path d="M361 380h302" stroke="#c96c43" strokeWidth="31" strokeLinecap="round" />
      <Detail><path d="m486 239-12 22" stroke="#ffc699" strokeWidth="12" strokeLinecap="round" /></Detail>
    </>
    case 'sprout': return <>
      <S d="M501 399v-91c-93 26-151-28-157-93 76-19 143 12 167 65 13-87 76-117 148-99-8 83-58 130-134 126v92Z" fill="#89b875" />
      <path d="M501 399v-91c-78 21-137-17-154-73 74 49 110 45 164 45 44-8 99-40 145-84-21 78-59 114-131 111v92Z" fill="#537f59" />
      <Detail><path d="m378 236 114 57m49-12 79-69" stroke="#b5d38f" strokeWidth="10" strokeLinecap="round" /></Detail>
    </>
    case 'donut': return <>
      <path d="M512 170a116 116 0 1 1 0 232 116 116 0 0 1 0-232Zm0 74a42 42 0 1 0 0 84 42 42 0 0 0 0-84Z" fill="#dbab70" fillRule="evenodd" stroke="#fff" strokeWidth="18" paintOrder="stroke fill" />
      <path d="M403 322c49 72 169 73 218-4-14 51-56 84-109 84-52 0-94-31-109-80Z" fill="#bf8456" />
      <path d="M396 284c0-153 231-153 232 0-2 23-26 20-33 0-9-27-13 5-31 4-6 0-10-3-10-14-13-47-75-41-83 2-4 19-18 27-25 6-11-32-20 22-39 18-8-1-11-8-11-16Z" fill="#e5a0b3" />
      <Detail><path d="m449 230 12 9m58-41 1 14m55 21-9 10" stroke="#fff0ce" strokeWidth="10" strokeLinecap="round" /></Detail>
    </>
    // The bottom edge slopes 8° so the rotation lands it flat on the top edge.
    case 'floppy-disk': return <g transform="rotate(-8 512 404)">
      <S d="M388 176h234l30 30v218l-280-40V192c0-9 7-16 16-16Z" fill="#3c4658" />
      <path d="M440 176h156v94c0 6-4 10-10 10H450c-6 0-10-4-10-10Z" fill="#a7b1c0" /><rect x="400" y="302" width="224" height="62" rx="10" fill="#fff" />
      <Detail><rect x="548" y="196" width="30" height="64" rx="6" fill="#3c4658" /></Detail>
    </g>
    case 'rocket': return <>
      <g className="dca-fx dca-fx-flame" style={{ transformOrigin: '512px 330px' }}>
        <path d="M512 398c-24-18-34-40-30-68h60c4 28-6 50-30 68Z" fill="#ffb347" /><path d="M512 380c-12-14-16-30-12-50h24c4 20 0 36-12 50Z" fill="#ffe08a" />
      </g>
      <S d="M446 248c-34 20-52 56-54 100v44c0 8 8 11 14 6l40-40Zm132 0c34 20 52 56 54 100v44c0 8-8 11-14 6l-40-40Z" fill="#e8654f" />
      <S d="M512 128c48 28 68 86 68 154v36c0 7-5 12-12 12H456c-7 0-12-5-12-12v-36c0-68 20-126 68-154Z" fill="#dce8f4" />
      <path d="M512 128c29 17 48 44 58 78H454c10-34 29-61 58-78Z" fill="#e8654f" />
      <Detail><circle cx="512" cy="258" r="26" fill="#3c4658" /></Detail>
    </>
    case 'satellite-dish': return <SatelliteDish />
    case 'cursor-arrow': return <g transform="translate(540 400) scale(1.15 -1.15)">
      <S d="M0 0V176L44 136 74 200 104 186 74 124H132Z" fill="#2b2f3a" stroke={20} /><path d="M0 0 74 124H132Z" fill="#5b6577" />
    </g>
    case 'wind-up-key': return <WindUpKey />
    case 'crab': return <Crab />
    case 'cupcake': return <Cupcake />
    case 'gears': return <Gears />
    case 'rain-cloud': return <RainCloud />
    case 'maneki-neko': return <ManekiNeko />
    default: return null
  }
}
