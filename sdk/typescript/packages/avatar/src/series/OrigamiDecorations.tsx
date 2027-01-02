import { Facets, FaceplateLayer, FaceplateSurface, mirrored, origin } from '../DecorationShapes.js'
import type { BackId, FaceId, HandId, HeadId, SkinId } from '../items.js'
import type { BodyPaint } from '../MascotRig.js'
import { paintMaterials } from '../paintMaterials.js'
import { poly, type Pt } from './geometry.js'

type Paper = readonly [light: string, base: string, dark: string]
const RED: Paper = ['#f28a78', '#e2574c', '#b23a35'], YELLOW: Paper = ['#fce093', '#f6c445', '#d2951f'], BLUE: Paper = ['#a5cdf5', '#5b9fe6', '#2f6bb5']
const GREEN: Paper = ['#85d1aa', '#43ab7d', '#2b7c59'], PINK: Paper = ['#fbc3cf', '#f08fa6', '#cb5f7c'], WHITE: Paper = ['#fffdf8', '#ece6da', '#c9c0b0']
const INK = '#2c3038'

const KRAFT: Paper = ['#eec592', '#d69f63', '#a56c38'], FOX: Paper = ['#f8b777', '#ee8a3c', '#c8621e']

const spouts: [number, number][] = [[-1, 0], [1, .04]]
const paperWhale = <>
  {spouts.map(([side, late]) => <g key={side} transform={`translate(420 236) scale(${side} 1)`}><g className="dca-fx dca-origami-spout" style={{ animationDelay: `${late}s` }}>
    <Facets outline={poly([0, 20], [10, -76], [70, -124], [104, -62], [52, -58])} planes={[[poly([0, 20], [10, -76], [70, -124], [52, -58]), BLUE[0]], [poly([70, -124], [104, -62], [52, -58]), BLUE[1]]]} />
  </g></g>)}
  <g className="dca-origami-whale" style={origin(480, 406)}>
    <g className="dca-origami-fluke" style={origin(680, 320)}><Facets outline={poly([640, 372], [668, 268], [640, 176], [728, 214], [806, 156], [796, 262], [716, 350])} planes={[
      [poly([640, 372], [668, 268], [728, 268], [716, 350]), BLUE[1]], [poly([668, 268], [640, 176], [728, 214], [728, 268]), BLUE[1]], [poly([728, 214], [806, 156], [796, 262], [728, 268]), BLUE[2]],
    ]} /></g>
    <Facets outline={poly([300, 338], [348, 240], [500, 226], [724, 334], [640, 408], [348, 408])} planes={[
      [poly([300, 338], [348, 240], [500, 226], [500, 344]), BLUE[1]], [poly([500, 226], [724, 334], [500, 344]), BLUE[2]],
      [poly([300, 338], [500, 344], [500, 408], [348, 408]), WHITE[0]], [poly([500, 344], [724, 334], [640, 408], [500, 408]), WHITE[1]],
    ]} />
    <g className="dca-origami-wink" style={origin(372, 306)}><circle cx="372" cy="306" r="15" fill={INK} /></g>
    <path d={poly([476, 344], [560, 342], [500, 400])} fill={BLUE[2]} />
  </g>
</>

const standingEar = <Facets outline={poly([384, 408], [322, 214], [376, 48], [466, 190], [470, 408])} planes={[
  [poly([384, 408], [322, 214], [376, 48], [426, 408]), PINK[0]], [poly([426, 408], [376, 48], [466, 190], [470, 408]), PINK[1]], [poly([420, 384], [362, 216], [380, 124], [430, 208]), WHITE[0]],
]} />
const bentEar = <>
  <Facets outline={poly([384, 408], [322, 214], [340, 158], [446, 158], [466, 190], [470, 408])} planes={[
    [poly([384, 408], [322, 214], [340, 158], [392, 158], [426, 408]), PINK[0]], [poly([426, 408], [392, 158], [446, 158], [466, 190], [470, 408]), PINK[1]], [poly([420, 384], [362, 216], [372, 158], [412, 158], [430, 208]), WHITE[0]],
  ]} />
  <g className="dca-origami-ear-fold" style={origin(393, 158)}><Facets outline={poly([340, 158], [376, 48], [446, 158])} planes={[[poly([340, 158], [376, 48], [446, 158]), PINK[2]]]} /></g>
</>
const bunnyEars = <>
  <g className="dca-origami-ear" style={origin(426, 406)}>{standingEar}</g>
  <g transform="matrix(-1 0 0 1 1024 0)"><g className="dca-origami-ear" style={{ ...origin(426, 406), animationDelay: '.2s' }}>{bentEar}</g></g>
</>

const butterflyWing = <><Facets outline={poly([0, 36], [-36, 128], [-104, 92], [-96, 22])} planes={[[poly([0, 36], [-36, 128], [-104, 92], [-96, 22]), YELLOW[2]]]} />
  <Facets outline={poly([0, 44], [0, -12], [-124, -112], [-146, 24])} planes={[[poly([0, 44], [0, -12], [-124, -112]), YELLOW[0]], [poly([0, 44], [-124, -112], [-146, 24]), YELLOW[1]]]} /></>
const butterfly = <g transform="translate(778 404) rotate(16)"><g className="dca-origami-flutter">
  <g className="dca-origami-flap-wing">{butterflyWing}</g><g transform="matrix(-1 0 0 1 0 0)"><g className="dca-origami-flap-wing">{butterflyWing}</g></g>
  <path d={poly([0, -42], [13, 20], [0, 104], [-13, 20])} fill={INK} />
</g></g>

const foxTail = <g className="dca-origami-brush" style={origin(730, 790)}>
  <Facets outline={poly([690, 830], [770, 640], [800, 440], [868, 250], [976, 420], [996, 620], [890, 800])} planes={[
    [poly([690, 830], [770, 640], [800, 440], [896, 560]), FOX[0]], [poly([690, 830], [896, 560], [996, 620], [890, 800]), FOX[2]], [poly([800, 440], [976, 420], [996, 620], [896, 560]), FOX[1]],
    [poly([800, 440], [868, 250], [884, 496]), WHITE[0]], [poly([868, 250], [976, 420], [884, 496]), WHITE[1]],
  ]} />
</g>

const paperDog = <g transform="translate(796 330) rotate(12)"><g className="dca-origami-peek">
  <Facets outline={poly([-104, -124], [104, -124], [124, 10], [70, 130], [-70, 130], [-124, 10])} planes={[[poly([-104, -124], [0, -124], [0, 130], [-70, 130], [-124, 10]), KRAFT[0]], [poly([0, -124], [104, -124], [124, 10], [70, 130], [0, 130]), KRAFT[1]]]} />
  <path d={poly([-58, 130], [0, 30], [58, 130])} fill={WHITE[0]} />
  <path d={poly([-26, 38], [26, 38], [0, 70])} fill={INK} />
  <g className="dca-origami-wink" style={origin(0, -14)}><circle cx="-50" cy="-14" r="15" fill={INK} /><circle cx="50" cy="-14" r="15" fill={INK} /></g>
  {[1, -1].map(side => <g key={side} transform={`scale(${side} 1)`}><g className="dca-origami-dog-ear" style={origin(-84, -124)}><Facets outline={poly([-112, -130], [-24, -130], [-142, 44])} planes={[[poly([-112, -130], [-24, -130], [-142, 44]), KRAFT[2]]]} /></g></g>)}
</g></g>

const foxMask = <FaceplateSurface id="paper-fox-mask" fill="#ee8a3c">
  <path d={poly([300, 470], [512, 470], [512, 774], [300, 774])} fill="#f29a4f" />
  <path d={poly([512, 470], [724, 470], [724, 774], [512, 774])} fill="#dd7429" />
  <path d={poly([430, 470], [594, 470], [512, 600])} fill="#f8b777" />
  <path d={poly([300, 470], [396, 470], [300, 580])} fill="#8f431a" /><path d={poly([724, 470], [628, 470], [724, 580])} fill="#7c3814" />
  <path d={poly([300, 650], [512, 774], [300, 774])} fill={WHITE[0]} /><path d={poly([724, 650], [512, 774], [724, 774])} fill={WHITE[1]} />
  <path d={poly([462, 706], [562, 706], [512, 774])} fill={INK} />
  <g className="dca-origami-flap" style={origin(512, 464)}>
    <path d={poly([290, 464], [512, 464], [512, 790], [290, 640])} fill={WHITE[0]} /><path d={poly([734, 464], [512, 464], [512, 790], [734, 640])} fill={WHITE[1]} />
    <path d={poly([512, 560], [556, 612], [512, 664], [468, 612])} fill={RED[1]} />
  </g>
</FaceplateSurface>
const foxEyes = <g className="dca-origami-fox-eyes">
  <FaceplateLayer expression="neutral">{mirrored(<path d={poly([416, 578], [452, 628], [424, 674], [388, 620])} fill={INK} />)}</FaceplateLayer>
  <FaceplateLayer expression="happy">{mirrored(<path d={poly([368, 660], [420, 590], [472, 660], [448, 660], [420, 626], [392, 660])} fill={INK} />)}</FaceplateLayer>
  <FaceplateLayer expression="operator">{mirrored(<path d={poly([372, 612], [466, 628], [460, 654], [376, 644])} fill={INK} />)}</FaceplateLayer>
  <FaceplateLayer expression="sleep"><g className="dca-fx-breathe">{mirrored(<path d={poly([376, 626], [420, 646], [464, 626], [464, 644], [420, 666], [376, 644])} fill={INK} />)}</g></FaceplateLayer>
</g>

const paperPlane = <g className="dca-origami-flight" style={origin(512, 560)}>
  <path className="dca-fx dca-origami-trail" d="M214 690A326 326 0 0 0 512 886" stroke={BLUE[0]} strokeWidth="22" strokeLinecap="round" strokeDasharray="2 46" fill="none" />
  <g transform="translate(192 590)"><g className="dca-origami-plane">
    <Facets outline={poly([0, -190], [134, 92], [34, 56], [0, 130], [-34, 56], [-134, 92])} planes={[
      [poly([0, -190], [-34, 56], [-134, 92]), BLUE[0]], [poly([0, -190], [0, 130], [-34, 56]), BLUE[2]],
      [poly([0, -190], [34, 56], [0, 130]), '#24558f'], [poly([0, -190], [134, 92], [34, 56]), BLUE[1]],
    ]} />
  </g></g>
</g>

const windmill = <g transform="translate(206 560)">
  <path d="M0 0L34 268" stroke="#fff" strokeWidth="46" strokeLinecap="round" /><path d="M0 0L34 268" stroke="#b98553" strokeWidth="26" strokeLinecap="round" />
  <g className="dca-origami-spin">{[RED, YELLOW, GREEN, BLUE].map((paper, i) => <g key={i} transform={`rotate(${i * 90})`}>
    <Facets outline={poly([0, 0], [0, -166], [112, -112], [66, -44])} planes={[[poly([0, 0], [0, -166], [112, -112]), paper[1]], [poly([0, 0], [112, -112], [66, -44]), paper[2]], [poly([0, 0], [0, -166], [44, -94]), paper[0]]]} />
  </g>)}</g>
  <circle r="20" fill={WHITE[0]} stroke={WHITE[2]} strokeWidth="8" />
</g>

const tulip = <g transform="translate(214 650)"><g className="dca-origami-tulip">
  <Facets outline={poly([-15, -170], [15, -170], [15, 170], [-15, 170])} planes={[[poly([-15, -170], [0, -170], [0, 170], [-15, 170]), GREEN[1]], [poly([0, -170], [15, -170], [15, 170], [0, 170]), GREEN[2]]]} />
  <Facets outline={poly([0, 150], [-110, 40], [-116, -86], [-30, 10])} planes={[[poly([0, 150], [-110, 40], [-116, -86]), GREEN[1]], [poly([0, 150], [-116, -86], [-30, 10]), GREEN[0]]]} />
  <Facets outline={poly([0, -140], [-96, -204], [-104, -344], [-46, -290], [0, -372], [46, -290], [104, -344], [96, -204])} planes={[
    [poly([0, -140], [-60, -270], [0, -372], [60, -270]), PINK[2]], [poly([0, -140], [-96, -204], [-104, -344], [0, -236]), PINK[0]], [poly([0, -140], [96, -204], [104, -344], [0, -236]), PINK[1]],
  ]} />
</g></g>

const CELL = 196, ROW = 160
const creases: { x: number; y: number; flip: boolean }[] = []
for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) creases.push({ x: 120 + col * CELL, y: 380 + row * ROW, flip: (row + col) % 2 === 1 })
const square = ({ x, y, flip }: (typeof creases)[number], [light, base, dark]: Paper, i: number) => {
  const a: Pt = [x, y], b: Pt = [x + CELL, y], c: Pt = [x + CELL, y + ROW], d: Pt = [x, y + ROW]
  const [upper, lower] = flip ? [poly(a, b, d), poly(b, c, d)] : [poly(a, b, c), poly(a, c, d)]
  const tones = [[light, base], [base, dark], [light, dark]][i % 3]!
  return <><path d={upper} fill={tones[0]} stroke={tones[0]} strokeWidth="3" /><path d={lower} fill={tones[1]} stroke={tones[1]} strokeWidth="3" /></>
}
const TEAL: Paper = ['#8fe0d6', '#45bdb2', '#2a9a92'], CORAL: Paper = ['#ffc0a3', '#ff8f6e', '#e56c50']
const foldedPaper = <>
  <rect width="1024" height="1024" fill={CORAL[1]} />
  {creases.map((cell, i) => <g key={i}>{square(cell, CORAL, i)}</g>)}
  {creases.map((cell, i) => <g key={i} className="dca-origami-cell" style={{ ...origin(cell.x + CELL / 2, cell.y + ROW / 2), animationDelay: `${((cell.x - 120) / CELL * 16 + (cell.y - 380) / ROW * 7) / 100}s` }}>{square(cell, TEAL, i)}</g>)}
</>

const VIOLET: Paper = ['#cdbcf7', '#a48ceb', '#7659c4']
const bellows = <g className="dca-origami-bellows" style={origin(512, 621)}>{Array.from({ length: 22 }, (_, i) => <path key={i} d={`M${-16 + i * 48} 340H${34 + i * 48}V900H${-16 + i * 48}Z`} fill={i % 2 ? VIOLET[2] : i % 4 ? VIOLET[1] : VIOLET[0]} />)}</g>

export function OrigamiHeadDecoration({ id }: { id: HeadId }) {
  return id === 'paper-whale' ? paperWhale : id === 'paper-ears' ? bunnyEars : null
}

export function OrigamiFaceDecoration({ id }: { id: FaceId }) {
  return id === 'paper-butterfly' ? butterfly : null
}

export function OrigamiFaceplatePlate({ id }: { id: FaceId }) {
  return id === 'paper-fox-mask' ? foxMask : null
}

export function OrigamiFaceplateEyes({ id }: { id: FaceId }) {
  return id === 'paper-fox-mask' ? foxEyes : null
}

export function OrigamiHandDecoration({ id }: { id: HandId }) {
  switch (id) {
    case 'paper-plane': return paperPlane
    case 'windmill': return windmill
    case 'paper-tulip': return tulip
    default: return null
  }
}

export function OrigamiBackDecoration({ id }: { id: BackId }) {
  return id === 'paper-fox-tail' ? foxTail : id === 'paper-dog' ? paperDog : null
}

const gradient = ([light, , dark]: Paper) => (paintId: string) => <linearGradient id={paintId} x1="279" y1="766" x2="736" y2="334" gradientUnits="userSpaceOnUse">
  <stop offset="0" stopColor={dark} /><stop offset="1" stopColor={light} />
</linearGradient>

export function origamiSkinPaint(id: SkinId): BodyPaint | undefined {
  switch (id) {
    case 'folded-paper': return { shadow: paintMaterials[id].shadow, render: gradient(TEAL) }
    case 'bellows': return { shadow: paintMaterials[id].shadow, render: gradient(VIOLET) }
    default: return undefined
  }
}

export function OrigamiSkinPaintSurface({ id }: { id: SkinId }) {
  return id === 'folded-paper' ? foldedPaper : id === 'bellows' ? bellows : null
}
