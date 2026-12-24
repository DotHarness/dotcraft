import type { CSSProperties, ReactNode } from 'react'
import { Silhouette as S, SoftLight, mirrored, origin, useClipId } from './DecorationShapes.js'
import { lock, oval, star } from './spine.js'

const flip = (art: ReactNode) => <>{art}<g transform="scale(-1 1)">{art}</g></>

function Eyes({ cx, cy, gap, r, color, blink = 'dca-critter-blink' }: { cx: number; cy: number; gap: number; r: number; color: string; blink?: string }) {
  return <path className={blink} d={oval(cx - gap, cy, r, r * 1.3) + oval(cx + gap, cy, r, r * 1.3)} fill={color} style={origin(cx, cy)} />
}

// Contours first, then fills, so touching parts read as one animal.
function Joined({ parts, contour = 20 }: { parts: [string, string][]; contour?: number }) {
  return <>{parts.map(([d]) => <path key={d} d={d} fill="#fff" stroke="#fff" strokeWidth={contour} strokeLinejoin="round" />)}{parts.map(([d, fill]) => <path key={d} d={d} fill={fill} />)}</>
}

function Embers({ at, className }: { at: [number, number, number, number, number][]; className: string }) {
  return <g className="dca-fx">{at.map(([x, y, dx, dy, delay]) => <g key={x + y} className={className} style={{ '--dca-dx': `${dx}px`, '--dca-dy': `${dy}px`, animationDelay: `${delay}s` } as CSSProperties}>
    <circle cx={x} cy={y} r="17" fill="#fff" /><circle cx={x} cy={y} r="11" fill="#ff7a2a" />
  </g>)}</g>
}

const blaze = 'M404 408C346 398 322 350 338 296C348 262 380 226 384 170C416 196 430 220 442 246C452 204 468 162 512 116C556 162 572 204 582 246C594 220 608 196 640 170C644 226 676 262 686 296C702 350 678 398 620 408Z'
const blazeCore = 'M424 400C380 392 362 354 374 314C382 288 402 262 408 232C428 252 440 272 450 292C460 250 478 214 512 180C546 214 564 250 574 292C584 272 596 252 616 232C622 262 642 288 650 314C662 354 644 392 600 400Z'
export function Phoenix() {
  return <>
    <SoftLight cx={512} cy={280} r={240} color="#ffb347" className="dca-critter-fire-glow" opacity={.22} />
    <g className="dca-fx dca-critter-blaze" style={origin(512, 408)}>
      <g className="dca-critter-lick" style={origin(512, 408)}><S d={blaze} fill="#ff8a1f" /></g>
      <g className="dca-critter-lick dca-critter-lick-core" style={origin(512, 408)}><path d={blazeCore} fill="#ffd23e" /></g>
    </g>
    <Embers className="dca-critter-pyre-ember" at={[[372, 290, -14, -150, 0], [650, 300, 16, -170, .12], [440, 230, -10, -110, .2], [592, 220, 12, -110, .06]]} />
    <g className="dca-fx dca-critter-egg" style={origin(512, 404)}>
      <S d="M512 246C560 246 584 306 584 344A72 62 0 0 1 440 344C440 306 464 246 512 246Z" fill="#fff0bd" stroke={14} />
      <path className="dca-critter-crack" d="M442 336 474 314 498 344 528 308 554 338 582 316" stroke="#ff6a2a" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </g>
    <g className="dca-critter-bird" style={origin(512, 404)}>
      {mirrored(<g className="dca-critter-fire-wing" style={origin(450, 340)}>
        <S d="M460 360C420 378 368 372 342 344C330 328 344 312 362 318C326 304 302 278 302 250C304 232 324 230 336 244C318 216 312 190 322 172C334 158 352 166 360 184C378 222 420 250 460 274Z" fill="#ff962a" stroke={16} />
        <path d="M460 344C430 354 400 350 384 334C378 324 386 316 396 318C370 308 354 290 354 274C356 264 368 264 376 272C364 254 360 238 366 228C374 220 384 226 390 236C404 262 432 282 460 294Z" fill="#ffd45e" />
      </g>)}
      <Joined parts={[[lock(494, 250, -126, 78, 52, .4), '#ff962a'], [lock(530, 250, -54, 78, 52, -.4), '#ff962a'], [lock(512, 250, -90, 118, 62, .2), '#ffd45e']]} contour={16} />
      <S d="M512 236C570 236 600 278 600 326S568 404 512 404 424 374 424 326 454 236 512 236Z" fill="#ee5426" stroke={14} />
      <path d="M512 334C546 334 568 354 562 380C548 396 530 404 512 404S476 396 462 380C456 354 478 334 512 334Z" fill="#ffc75a" />
      <Eyes cx={512} cy={300} gap={38} r={11} color="#5c1a14" />
      <path d="M493 314Q512 304 531 314Q526 336 512 342Q498 336 493 314Z" fill="#ffd23e" stroke="#c2412a" strokeWidth="5" strokeLinejoin="round" />
    </g>
  </>
}

const jet = 'M0 0C-26-32-58-48-98-46C-86-34-86-26-94-16C-116-20-132-12-146 2C-130 6-124 14-126 26C-110 20-98 26-90 38C-56 40-26 24 0 0Z'
const jetCore = 'M-8 0C-28-18-50-26-74-26C-68-16-70-8-78-2C-88 0-94 4-98 10C-86 10-78 14-74 22C-50 22-26 14-8 0Z'
export function PetDragon() {
  const green = '#4fb36b', dark = '#2c7d50', cream = '#ffe9ae'
  const tail = 'M290 664C318 738 272 806 200 800C172 798 150 784 138 764C172 776 212 768 228 738L238 690Z'
  const body = 'M178 572C146 614 138 682 166 712C190 734 250 734 276 708C304 676 296 606 262 572Z'
  const head = 'M94 560C82 530 102 506 136 502C146 458 178 434 220 434C270 434 302 472 302 520C302 572 264 604 214 604C166 606 106 602 94 560Z'
  return <g className="dca-critter-dragon-rear" style={origin(222, 716)}>
    <g className="dca-critter-dragon-wing" style={origin(206, 580)}><S d="M214 580C196 500 154 430 84 392C92 424 84 450 58 470C88 474 104 490 104 516C130 510 146 522 150 546Z" fill={dark} stroke={18} /></g>
    <S d="M160 782 96 784 118 728Z" fill={dark} stroke={18} />
    <Joined parts={[[tail, green], [body, green]]} />
    <path d="M182 606C152 640 150 692 172 710C198 720 220 698 220 658C220 626 204 602 182 606Z" fill={cream} />
    <path d="M232 624C262 612 288 630 290 672C278 666 268 672 264 686C254 674 242 672 230 676C240 658 242 640 232 624Z" fill={dark} />
    <g className="dca-critter-dragon-head" style={origin(240, 590)}>
      <S d="M206 446C208 414 226 390 256 378C256 406 254 428 246 448ZM252 456C262 430 284 414 314 410C306 434 296 456 280 476Z" fill={cream} stroke={16} />
      <Joined parts={[[head, green]]} />
      <path d="M302 520C302 572 264 604 214 604C252 588 276 560 278 520C280 492 274 466 260 446C286 460 302 488 302 520Z" fill={dark} opacity=".45" />
      <path d={oval(118, 530, 7, 8)} fill={dark} />
      <path className="dca-critter-dragon-eye" d={oval(192, 512, 14, 19)} fill="#173f2c" style={origin(192, 512)} />
      <path d={oval(214, 556, 20, 13)} fill="#ff9a5a" opacity=".75" />
      <SoftLight cx={74} cy={566} r={64} color="#ffb347" opacity={.6} />
      <g transform="translate(92 566) rotate(16)">
        <g className="dca-fx dca-critter-puff-flame"><g className="dca-critter-lick" style={origin(0, 0)}><g transform="scale(.46)"><path d={jet} fill="#ff8a1f" stroke="#fff" strokeWidth="34" strokeLinejoin="round" paintOrder="stroke fill" /><path d={jetCore} fill="#ffe27a" /></g></g></g>
        <g className="dca-fx dca-critter-jet" style={origin(0, 0)}><g className="dca-critter-lick" style={origin(0, 0)}><path d={jet} fill="#ff8a1f" stroke="#fff" strokeWidth="18" strokeLinejoin="round" paintOrder="stroke fill" /><path d={jetCore} fill="#ffe27a" /></g></g>
      </g>
    </g>
    <Joined parts={[[oval(166, 660, 26, 16), green]]} contour={12} /><Joined parts={[[oval(188, 720, 34, 17), green]]} contour={14} />
  </g>
}

export function Parrot() {
  return <g className="dca-critter-parrot" style={origin(214, 720)}>
    <S d="M186 684 168 782Q178 794 192 786L214 700ZM242 684 260 782Q250 794 236 786L214 700ZM196 690 200 796Q214 808 228 796L232 690Z" fill="#2f7ff0" />
    <path d="M200 700H228L226 794Q214 802 202 794Z" fill="#ffc52e" />
    <S d={lock(206, 470, -112, 62, 36, .5) + lock(222, 470, -78, 70, 36, .3)} fill="#ff5a4a" />
    <S d="M214 452C282 452 314 506 314 584C314 666 274 716 214 716S114 666 114 584C114 506 146 452 214 452Z" fill="#ef4a3e" />
    <path d="M214 604C252 604 274 632 268 668C258 696 238 706 214 706S170 696 160 668C154 632 176 604 214 604Z" fill="#ffc52e" />
    <g className="dca-critter-parrot-wing" style={origin(126, 590)}><path d="M118 566C150 584 162 630 144 684C116 662 104 616 118 566Z" fill="#2f7ff0" /></g>
    <path d="M310 566C278 584 266 630 284 684C312 662 324 616 310 566Z" fill="#2f7ff0" />
    <path d="M214 512C238 490 284 502 290 542C294 580 262 602 214 602S134 580 138 542C144 502 190 490 214 512Z" fill="#fff4e6" />
    <Eyes cx={214} cy={542} gap={48} r={12} color="#3c4658" />
    <path d="M178 566Q214 536 250 566Q252 604 218 632Q208 636 206 624Q180 606 178 566Z" fill="#3c4658" stroke="#fff4e6" strokeWidth="8" strokeLinejoin="round" />
  </g>
}

const note = 'M0 0V-44L34-54V-12M0 0a14 11 0 1 1-28 0a14 11 0 1 1 28 0ZM34-12a14 11 0 1 1-28 0a14 11 0 1 1 28 0Z'

export function Songbird() {
  const lemon = '#ffd45a'
  return <g className="dca-part-temple">
    <g className="dca-fx dca-critter-note" transform="translate(890 268)"><g className="dca-critter-note-a"><path d={note} fill="#ff7aa8" stroke="#fff" strokeWidth="22" strokeLinejoin="round" /><path d={note} fill="#ff7aa8" stroke="#ff7aa8" strokeWidth="8" strokeLinejoin="round" /></g></g>
    <g className="dca-critter-puff" style={origin(796, 418)}>
      <S d="M862 372 912 350 904 396 860 402Z" fill="#f0a93a" stroke={14} />
      <S d={lock(792, 292, -108, 40, 24, .5) + lock(800, 292, -70, 44, 24, .2)} fill={lemon} stroke={14} />
      <S d="M796 276C848 276 878 310 878 354S846 422 796 422 714 398 714 354 744 276 796 276Z" fill={lemon} stroke={16} />
      <path d="M796 356C824 356 842 372 838 394C828 410 812 414 796 414S764 410 754 394C750 372 768 356 796 356Z" fill="#fff5d6" />
      <path d={oval(742, 362, 14, 10) + oval(850, 362, 14, 10)} fill="#ff9a7a" />
      <Eyes cx={796} cy={336} gap={33} r={9} color="#5a3a1c" />
      <path className="dca-critter-beak" d="M780 348Q796 338 812 348L796 370Z" fill="#ff7a2a" stroke="#ff7a2a" strokeWidth="6" strokeLinejoin="round" style={origin(796, 348)} />
    </g>
  </g>
}

export function Crab() {
  const coral = '#f0573f', shade = '#c93d2e'
  const claw = <g className="dca-critter-claw" style={origin(364, 330)}>
    <path d="M412 338C376 334 356 314 350 284" stroke="#fff" strokeWidth="62" strokeLinecap="round" fill="none" /><path d="M412 338C376 334 356 314 350 284" stroke={shade} strokeWidth="42" strokeLinecap="round" fill="none" />
    <S d="M330 292C282 282 262 236 284 190C296 166 318 162 326 182C332 206 342 222 360 226L366 290Z" fill={coral} />
    <g className="dca-critter-pinch" style={origin(352, 280)}><S d="M340 294C396 292 420 246 402 196C392 172 372 174 366 192C362 214 354 226 336 232Z" fill={coral} /></g>
    <path d="M330 292C326 268 330 244 344 230L366 232C372 256 366 280 352 294Z" fill={coral} />
  </g>
  return <>
    <S d="M414 388 384 404Q380 416 396 416L446 408ZM610 388 640 404Q644 416 628 416L578 408Z" fill={shade} stroke={16} />
    {mirrored(claw)}
    <path d="M468 300V240M556 300V240" stroke="#fff" strokeWidth="46" strokeLinecap="round" /><path d="M468 300V240M556 300V240" stroke={shade} strokeWidth="28" strokeLinecap="round" />
    <S d="M512 266C596 266 646 300 646 346C646 390 592 410 512 410S378 390 378 346C378 300 428 266 512 266Z" fill={coral} />
    <path d="M384 366C400 396 452 410 512 410S624 396 640 366C610 386 560 392 512 392S414 386 384 366Z" fill={shade} />
    <path d="M488 340Q512 362 536 340" stroke={shade} strokeWidth="13" strokeLinecap="round" fill="none" />
    <path d={oval(424, 338, 20, 14) + oval(600, 338, 20, 14)} fill="#ff9a86" />
    <S d={oval(468, 232, 25, 28) + oval(556, 232, 25, 28)} fill="#5a1712" stroke={16} />
  </>
}

export function DroneBuddy() {
  const rotor = <g>
    <path d="M60-8 128-34V-62" stroke="#fff" strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" fill="none" /><path d="M60-8 128-34V-62" stroke="#ffb02e" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    <g transform="translate(128 -72)"><g className="dca-critter-rotor"><path d={oval(0, 0, 92, 19)} fill="#8fd8ff" stroke="#fff" strokeWidth="16" paintOrder="stroke fill" /></g><path d={oval(0, 0, 15, 13)} fill="#ffb02e" /></g>
  </g>
  return <g className="dca-fx-hover"><g transform="translate(184 268) rotate(-6) scale(.9)"><g className="dca-critter-drone-tilt" style={origin(0, 0)}>
    {flip(rotor)}
    <path d="M0-80V-112" stroke="#fff" strokeWidth="32" strokeLinecap="round" /><path d="M0-80V-112" stroke="#ffb02e" strokeWidth="14" strokeLinecap="round" /><circle cy="-114" r="15" fill="#ffb02e" stroke="#fff" strokeWidth="16" paintOrder="stroke fill" />
    <S d="M0-84C62-84 92-44 92 6S58 92 0 92-92 56-92 6-62-84 0-84Z" fill="#fdfdff" stroke={20} />
    <path d="M-88 28C-78 70-46 92 0 92S78 70 88 28C60 48 30 54 0 54S-60 48-88 28Z" fill="#cfd9ea" />
    <path d="M-34-44H34A40 40 0 0 1 74-4V4A40 40 0 0 1 34 44H-34A40 40 0 0 1-74 4V-4A40 40 0 0 1-34-44Z" fill="#26304a" />
    <g className="dca-critter-drone-look"><g className="dca-critter-blink" style={origin(0, 2)}><path d={oval(0, 0, 20, 26)} fill="#4de3ff" /></g></g>
  </g></g></g>
}

export function StarNet() {
  const cage = useClipId()
  const bag = 'M84 470C70 540 62 610 104 646C150 680 214 650 246 592C264 556 276 516 280 478Z'
  return <g>
    <path d="M274 482 258 730" stroke="#fff" strokeWidth="44" strokeLinecap="round" /><path d="M274 482 258 730" stroke="#a8683a" strokeWidth="26" strokeLinecap="round" />
    <defs><clipPath id={cage}><path d={bag} /></clipPath></defs>
    <path d={oval(182, 470, 104, 46)} stroke="#fff" strokeWidth="44" />
    <S d={bag} fill="#dff7e6" />
    <path d={oval(182, 470, 104, 46)} fill="#4f9c70" />
    <SoftLight cx={182} cy={420} r={150} color="#ffe27a" className="dca-critter-star-glow" opacity={.45} />
    <g className="dca-critter-caught" style={origin(182, 500)}>
      {['#fff', '#ffcf3a'].map((color, i) => <path key={color} d={star(182, 432, 86, 47, 5)} fill={color} stroke={color} strokeWidth={i ? 20 : 50} strokeLinejoin="round" />)}
      <path d="M152 414 172 408 182 388" stroke="#fff3b8" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </g>
    <path d="M84 474C92 502 130 516 182 516S272 502 280 476C276 516 264 556 246 592C214 650 150 680 104 646C62 610 72 540 84 474Z" fill="#dff7e6" />
    <g clipPath={`url(#${cage})`} stroke="#6cc78b" strokeWidth="11" fill="none"><path d="M60 560C120 596 190 590 270 548M60 616C120 650 190 640 250 600M122 500C112 560 116 620 134 670M182 510C184 570 184 620 176 670M238 500C240 540 230 590 212 640" /></g>
    <path d="M78 470C78 500 124 520 182 520S286 500 286 470" stroke="#ffb02e" strokeWidth="24" strokeLinecap="round" fill="none" />
  </g>
}

export function PeekingPanda() {
  const black = '#3a4152'
  return <g transform="translate(228 326) rotate(-18)"><g className="dca-critter-peek">
    <S d={oval(-84, -88, 42, 42) + oval(84, -88, 42, 42)} fill={black} />
    <S d="M0-108C82-108 126-60 126 4S82 112 0 112-126 68-126 4-82-108 0-108Z" fill="#fffdf6" />
    <path d={oval(-52, 2, 31, 38)} fill="#6b7489" transform="rotate(24 -52 2)" /><path d={oval(52, 2, 31, 38)} fill="#6b7489" transform="rotate(-24 52 2)" />
    <path className="dca-critter-blink" d={oval(-48, 0, 12, 16) + oval(48, 0, 12, 16)} fill="#1f2433" style={origin(0, -4)} />
    <path d={oval(0, 38, 17, 12)} fill={black} />
    <path d={oval(-88, 46, 17, 11) + oval(88, 46, 17, 11)} fill="#ffb3b8" />
  </g></g>
}

const koiBody = 'M-104 0C-104-42-66-66-16-64C34-62 70-34 92 0C70 34 34 62-16 64C-66 66-104 42-104 0Z'
export function KoiFish({ color, patch }: { color: string; patch: string }) {
  return <g transform="scale(-1 1)">
    <Joined parts={[['M72 0C96-46 132-66 168-60C164-32 152-12 136 0C152 12 164 32 168 60C132 66 96 46 72 0Z', '#f0603a'], [koiBody, color]]} contour={18} />
    <path d="M-30-64C-22-24 14-18 34-54C16-62-6-66-30-64Z" fill={patch} />
    <path d={oval(-66, -8, 9, 12)} fill="#5a1712" />
  </g>
}
export function GoldfishBag() {
  const pouch = useClipId()
  const bag = 'M190 566C132 596 104 640 104 690C104 752 148 784 208 784S312 752 312 690C312 640 284 596 226 566Z'
  return <g className="dca-critter-bag" style={origin(208, 560)}>
    <S d="M196 566C176 540 160 520 150 494Q178 508 192 490Q208 508 224 490Q238 508 266 494C256 520 240 540 220 566Z" fill="#d6f6ff" />
    <S d={bag} fill="#d9f7ff" />
    <defs><clipPath id={pouch}><path d={bag} /></clipPath></defs>
    <g clipPath={`url(#${pouch})`}><path className="dca-critter-water" d="M60 648Q100 632 140 648T220 648 300 648 380 648V800H60Z" fill="#5fcdf5" /></g>
    <g className="dca-critter-goldfish"><g transform="translate(200 708)">
      <path d="M44 0C64-34 86-46 104-42C104-20 98-8 88 0C98 8 104 20 104 42C86 46 64 34 44 0Z" fill="#ff9a3a" />
      <path d="M-68 0C-66-34-34-50-4-48S46-20 54 0C46 24 26 46-4 48S-66 34-68 0Z" fill="#ff7a2a" />
      <path d="M-22 14C0 16 14 26 14 40C-4 42-20 34-26 24Z" fill="#ffc04a" />
      <path d={oval(-38, -8, 8, 10)} fill="#6b2410" />
    </g></g>
    <g className="dca-fx dca-critter-bubble" fill="#eafcff"><circle cx="138" cy="690" r="9" /><circle cx="156" cy="668" r="6" /></g>
    <path d="M128 660C134 640 148 622 164 612" stroke="#fff" strokeWidth="13" strokeLinecap="round" fill="none" />
    <S d="M180 556h56a11 11 0 0 1 0 22h-56a11 11 0 0 1 0-22Z" fill="#ef4a3e" stroke={12} />
  </g>
}

const membrane = 'M326 520C294 454 252 390 198 342C142 342 84 366 38 412C78 428 92 460 86 498C120 496 144 518 148 558C182 554 208 576 214 616C252 608 290 610 328 626Z'
const wingFire = 'M40 414C24 366 46 330 36 286C70 304 84 326 90 350C98 314 92 282 114 244C138 274 146 304 150 334C166 306 164 276 190 246C208 284 212 314 218 352C250 380 284 440 310 500L200 480Z'
const wingFireCore = 'M62 408C52 376 62 350 58 326C76 342 84 360 92 382C104 350 104 322 116 296C130 322 138 346 144 372C162 346 166 322 188 300C196 332 200 356 208 384C240 412 268 456 290 500L200 470Z'
export function DragonWings() {
  const heat = useClipId()
  return <>
    {mirrored(<g className="dca-critter-bone-wing" style={origin(316, 580)}>
      <SoftLight cx={170} cy={470} r={190} color="#ff7a2a" className="dca-critter-wing-aura" opacity={.35} />
      <g className="dca-fx dca-critter-wing-fire" style={origin(190, 480)}><g className="dca-critter-lick" style={origin(190, 480)}><S d={wingFire} fill="#ff7a2a" /><path d={wingFireCore} fill="#ffd45e" /></g></g>
      <defs><linearGradient id={heat} x1="320" y1="560" x2="60" y2="440" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#ffd45e" /><stop offset="1" stopColor="#ff6a2a" /></linearGradient></defs>
      <S d={membrane} fill="#c2353f" />
      <path className="dca-fx dca-critter-wing-heat" d={membrane} fill={`url(#${heat})`} />
      <path className="dca-critter-wing-edge" d="M44 416C80 432 94 462 90 502C122 500 144 522 150 562C182 558 206 580 214 614" stroke="#ff9a3a" strokeWidth="15" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M318 520C288 456 248 394 200 350C146 352 92 374 52 410M206 358C196 424 178 490 152 548" stroke="#7a1a30" strokeWidth="24" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </g>)}
    {mirrored(<><Embers className="dca-critter-rise" at={[[80, 400, -10, -150, 0], [150, 360, 14, -130, -1.2], [110, 500, -20, -170, -2.1]]} /><Embers className="dca-critter-shower" at={[[52, 380, -26, -200, 0], [120, 340, 10, -210, .12], [196, 330, 24, -190, .05], [92, 480, -40, -190, .2], [214, 420, 6, -230, .16]]} /></>)}
  </>
}
