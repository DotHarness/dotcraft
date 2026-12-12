import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react'
import { Infinity as InfinityIcon } from 'lucide-react'
import { mountCharge, readColor, type ChargeHandle } from './modelPickerCharge'

export interface EffortStop<T extends string> {
  value: T
  label: string
}

const burstParticles = Array.from({ length: 12 }, (_, index) => index)

function reducedMotion(): boolean {
  const configured = document.documentElement.dataset.reduceMotion
  return configured === 'on' || (configured !== 'off' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true)
}

function readChargeColors(slider: HTMLDivElement): {
  accent: [number, number, number]
  hue: [number, number, number]
} {
  return {
    accent: readColor(slider, '--model-picker-charge-start', [0.27, 0.4, 0.8]),
    hue: readColor(slider, '--model-picker-charge-end', [0.6, 0.45, 0.9])
  }
}

function Charge({ host, active, fast, charged, colorKey }: {
  host: React.RefObject<HTMLDivElement | null>
  active: boolean
  fast: boolean
  charged: boolean
  colorKey: string
}): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const handle = useRef<ChargeHandle | null>(null)
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    const element = canvas.current
    const slider = host.current
    if (!active || !element || !slider) return undefined
    const mounted = mountCharge(element, readChargeColors(slider), { reducedMotion: reducedMotion() })
    handle.current = mounted
    setDrawn(Boolean(mounted))
    return () => {
      mounted?.dispose()
      handle.current = null
      setDrawn(false)
    }
  }, [active, host])
  useEffect(() => {
    const slider = host.current
    if (!slider) return
    handle.current?.set({ fast, charged, colors: readChargeColors(slider) })
  }, [active, charged, colorKey, fast, host])
  return <canvas className="model-picker-slider__gl" ref={canvas} data-drawn={drawn || undefined} aria-hidden />
}

export function EffortSlider<T extends string>({
  active,
  stops,
  orbitStop = null,
  value,
  ariaLabel,
  fast = false,
  highlighted = false,
  onChange
}: {
  active: boolean
  stops: Array<EffortStop<T>>
  orbitStop?: EffortStop<T> | null
  value: T
  ariaLabel: string
  fast?: boolean
  highlighted?: boolean
  onChange: (value: T) => void
}): JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const isOrbit = orbitStop !== null && value === orbitStop.value
  const rawIndex = stops.findIndex((stop) => stop.value === value)
  const current = isOrbit ? Math.max(0, stops.length - 1) : Math.max(0, rawIndex)
  const top = !isOrbit && stops.length > 1 && current === stops.length - 1
  const [burst, setBurst] = useState(0)
  const wasTop = useRef(top)
  useEffect(() => {
    if (top && !wasTop.current) setBurst((count) => count + 1)
    wasTop.current = top
  }, [top])
  const fraction = isOrbit ? 1 : (stops.length > 1 ? current / (stops.length - 1) : 0)
  const chargeKey = isOrbit ? 'orbit' : highlighted ? 'highlighted' : top ? 'top' : 'default'

  return (
    <div
      className="model-picker-slider"
      style={{ '--model-picker-fraction': fraction } as CSSProperties}
      data-charged={top || undefined}
      data-fast={fast || undefined}
      data-highlighted={(!isOrbit && highlighted) || undefined}
      data-orbit={isOrbit || undefined}
      data-has-orbit={orbitStop ? 'true' : undefined}
      ref={root}
    >
      {stops.length > 0 && (
        <div className="model-picker-slider__scale">
          <span className="model-picker-slider__track" aria-hidden>
            <span className="model-picker-slider__fill">
              <Charge host={root} active={active} fast={fast} charged={top || highlighted || isOrbit} colorKey={chargeKey} />
            </span>
          </span>
          <span className="model-picker-slider__dots" aria-hidden>
            {stops.map((stop, index) => <i className={index <= current ? 'is-reached' : undefined} key={stop.value} />)}
          </span>
          <input
            className="model-picker-slider__input"
            type="range"
            min={0}
            max={stops.length - 1}
            step={1}
            value={current}
            aria-label={ariaLabel}
            aria-valuetext={isOrbit ? orbitStop.label : stops[current].label}
            onChange={(event) => onChange(stops[Number(event.target.value)].value)}
            onClick={(event) => {
              if (!isOrbit) return
              onChange(stops[Number(event.currentTarget.value)].value)
            }}
            onKeyDown={(event) => {
              if (!orbitStop || isOrbit) return
              if ((event.key === 'ArrowRight' || event.key === 'ArrowUp') && current === stops.length - 1) {
                event.preventDefault()
                onChange(orbitStop.value)
              }
            }}
          />
          {!isOrbit && (
            <span className="model-picker-slider__thumb" aria-hidden>
              {burst > 0 && top ? (
                <span className="model-picker-slider__burst" key={burst}>
                  {burstParticles.map((index) => <i key={index} />)}
                </span>
              ) : null}
            </span>
          )}
        </div>
      )}
      {orbitStop && (
        <button
          type="button"
          className="model-picker-slider__orbit"
          aria-pressed={isOrbit}
          aria-label={orbitStop.label}
          title={orbitStop.label}
          data-active={isOrbit || undefined}
          onClick={() => onChange(orbitStop.value)}
          onKeyDown={(event) => {
            if ((event.key === 'ArrowLeft' || event.key === 'ArrowDown') && stops.length > 0) {
              event.preventDefault()
              onChange(stops[stops.length - 1].value)
            }
          }}
        >
          <InfinityIcon size={15} strokeWidth={2.2} aria-hidden />
        </button>
      )}
    </div>
  )
}
