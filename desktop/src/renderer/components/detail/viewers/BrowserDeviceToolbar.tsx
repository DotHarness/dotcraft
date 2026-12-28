import { type JSX, type PointerEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { RotateCwSquare, X } from 'lucide-react'
import type { BrowserDeviceState, BrowserPageSize } from '../../../../shared/viewer/browserFeedback'
import { fitBrowserPage } from '../../../browser/browserGuestLayout'
import { useT } from '../../../contexts/LocaleContext'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { Select } from '../../ui/Select'
import { DEVICE_PRESETS, RESPONSIVE_SIZE, matchingPreset } from './browserDevices'

const RESPONSIVE = 'responsive'

export function BrowserDeviceToolbar({ device, onResize, onClose }: {
  device: BrowserDeviceState
  onResize: (size: BrowserPageSize) => void
  onClose: () => void
}): JSX.Element | null {
  const t = useT()
  const size = device.agentSize ?? device.size
  if (!size || !device.size) return null
  const locked = device.agentSize !== undefined
  return (
    <div className="dc-browser-device" role="toolbar" aria-label={t('viewer.browser.device')}>
      <div className="dc-browser-device__preset">
        <Select
          appearance="frameless"
          ariaLabel={t('viewer.browser.device')}
          value={matchingPreset(size) ?? RESPONSIVE}
          disabled={locked}
          options={[
            { value: RESPONSIVE, label: t('viewer.browser.device.responsive') },
            ...DEVICE_PRESETS.map(({ name }) => ({ value: name as string, label: name }))
          ]}
          onValueChange={(value) => {
            const { width, height } = DEVICE_PRESETS.find(({ name }) => name === value) ?? RESPONSIVE_SIZE
            onResize({ width, height })
          }}
        />
      </div>
      <div className="dc-browser-device__size">
        <DimensionField label={t('viewer.browser.device.width')} value={size.width} disabled={locked}
          onCommit={(width) => onResize({ ...size, width })} />
        <span aria-hidden>×</span>
        <DimensionField label={t('viewer.browser.device.height')} value={size.height} disabled={locked}
          onCommit={(height) => onResize({ ...size, height })} />
      </div>
      <IconButton icon={<RotateCwSquare size={14} aria-hidden />} label={t('viewer.browser.device.rotate')}
        tooltipLabel={t('viewer.browser.device.rotate')} tooltipPlacement="bottom" disabled={locked}
        onClick={() => onResize({ width: size.height, height: size.width })} />
      <span className="dc-browser-device__close">
        <IconButton icon={<X size={14} aria-hidden />} label={t('viewer.browser.hideDeviceToolbar')}
          tooltipLabel={t('viewer.browser.hideDeviceToolbar')} tooltipPlacement="bottom" onClick={onClose} />
      </span>
    </div>
  )
}

function DimensionField({ label, value, disabled, onCommit }: {
  label: string
  value: number
  disabled: boolean
  onCommit: (value: number) => void
}): JSX.Element {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  function commit(): void {
    const next = Number.parseInt(text, 10)
    if (next > 0 && next !== value) onCommit(next)
    setText(String(value))
  }
  return (
    <Input size="toolbar" className="dc-browser-device__dimension" inputMode="numeric" aria-label={label} value={text} disabled={disabled}
      onChange={(event) => setText(event.target.value.replace(/\D/g, '').slice(0, 4))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
        else if (event.key === 'Escape') setText(String(value))
      }} />
  )
}

type Edge = { name: string; x: -1 | 0 | 1; y: 0 | 1 }

const EDGES: readonly Edge[] = [
  { name: 'left', x: -1, y: 0 },
  { name: 'right', x: 1, y: 0 },
  { name: 'bottom', x: 0, y: 1 },
  { name: 'bottom-left', x: -1, y: 1 },
  { name: 'bottom-right', x: 1, y: 1 }
]

export function BrowserDeviceHandles({ body, size, onResize }: {
  body: RefObject<HTMLDivElement | null>
  size: BrowserPageSize
  onResize: (size: BrowserPageSize) => void
}): JSX.Element | null {
  const [bounds, setBounds] = useState<BrowserPageSize | null>(null)
  const drag = useRef<{ edge: Edge; x: number; y: number; scale: number; size: BrowserPageSize } | null>(null)
  useLayoutEffect(() => {
    const element = body.current
    if (!element) return
    const measure = (): void => setBounds({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [body])
  if (!bounds) return null
  const page = fitBrowserPage({ x: 0, y: 0, ...bounds }, size)

  function move(event: PointerEvent): void {
    const start = drag.current
    if (!start) return
    const { edge, scale } = start
    // The page stays centered, so its width changes by twice the pointer's travel.
    const width = start.size.width + edge.x * 2 * (event.clientX - start.x) / scale
    const height = start.size.height + edge.y * (event.clientY - start.y) / scale
    onResize({ width: Math.round(width), height: Math.round(height) })
  }

  return (
    <div className="dc-browser-device-frame" style={{ left: page.left, top: page.top, width: page.width, height: page.height }}>
      {EDGES.map((edge) => (
        <div key={edge.name} aria-hidden className="dc-browser-device-handle" data-edge={edge.name}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { edge, x: event.clientX, y: event.clientY, scale: page.scale, size }
          }}
          onPointerMove={move}
          onLostPointerCapture={() => { drag.current = null }} />
      ))}
    </div>
  )
}
