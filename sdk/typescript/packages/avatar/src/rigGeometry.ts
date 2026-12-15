const round = (value: number) => Math.round(value * 10) / 10

function squirclePath(x: number, y: number, w: number, h: number, rx: number, smooth = 0.6): string {
  const r = Math.min(Math.max(4, rx), w * 0.48, h * 0.48)
  const s = Math.min(r * (1 + smooth * 0.28), w * 0.48, h * 0.48)
  const c = r * 0.36
  const x0 = x
  const x1 = x + w
  const y0 = y
  const y1 = y + h
  return [
    `M ${round(x0 + s)} ${round(y0)}`,
    `L ${round(x1 - s)} ${round(y0)}`,
    `C ${round(x1 - c)} ${round(y0)} ${round(x1)} ${round(y0 + c)} ${round(x1)} ${round(y0 + s)}`,
    `L ${round(x1)} ${round(y1 - s)}`,
    `C ${round(x1)} ${round(y1 - c)} ${round(x1 - c)} ${round(y1)} ${round(x1 - s)} ${round(y1)}`,
    `L ${round(x0 + s)} ${round(y1)}`,
    `C ${round(x0 + c)} ${round(y1)} ${round(x0)} ${round(y1 - c)} ${round(x0)} ${round(y1 - s)}`,
    `L ${round(x0)} ${round(y0 + s)}`,
    `C ${round(x0)} ${round(y0 + c)} ${round(x0 + c)} ${round(y0)} ${round(x0 + s)} ${round(y0)}`,
    'Z',
  ].join(' ')
}

export function antennaNeckPath(topY: number): string {
  const cx = 512
  const bottomY = 434
  const halfT = 26
  const halfB = 38
  const capR = 20
  const fillet = 18
  return [
    `M ${round(cx - halfB - fillet)} ${round(bottomY)}`,
    `Q ${round(cx - halfB)} ${round(bottomY)} ${round(cx - halfB + 3)} ${round(bottomY - fillet)}`,
    `L ${round(cx - halfT)} ${round(topY + capR)}`,
    `C ${round(cx - halfT)} ${round(topY)} ${round(cx - halfT * 0.4)} ${round(topY)} ${round(cx)} ${round(topY)}`,
    `C ${round(cx + halfT * 0.4)} ${round(topY)} ${round(cx + halfT)} ${round(topY)} ${round(cx + halfT)} ${round(topY + capR)}`,
    `L ${round(cx + halfB - 3)} ${round(bottomY - fillet)}`,
    `Q ${round(cx + halfB)} ${round(bottomY)} ${round(cx + halfB + fillet)} ${round(bottomY)}`,
    'Z',
  ].join(' ')
}

export const BODY_SHELL_PATH = squirclePath(201, 365, 622, 513, 164, 0.6)
export const BODY_PATH = squirclePath(243, 408, 538, 426, 124, 0.6)
export const VISOR_PATH = squirclePath(295, 464, 434, 315, 76, 0.58)
export const FACEPLATE_PATH = squirclePath(307, 476, 410, 291, 65, 0.58)
