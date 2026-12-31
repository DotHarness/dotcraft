import { createContext, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { HeaderMenuPill } from '../../ui/HeaderMenuPill'
import { ZOOM_PRESETS } from './viewerZoom'

export const ViewerHeaderSlotContext = createContext<HTMLElement | null>(null)

export function ImageZoomPill({ percent, fit, onZoom }: {
  percent: number
  fit: boolean
  onZoom: (percent: number | null) => void
}): JSX.Element {
  const t = useT()
  const shown = Math.round(percent)
  return (
    <HeaderMenuPill
      label={t('viewer.zoom.label', { percent: shown })}
      width={160}
      items={[
        ...ZOOM_PRESETS.map((preset) => ({
          label: t('imagePreview.zoomPercent', { percent: preset * 100 }),
          selection: 'radio' as const,
          checked: !fit && shown === preset * 100,
          onClick: () => onZoom(preset * 100)
        })),
        { type: 'separator' as const },
        { label: t('viewer.zoom.fit'), selection: 'radio' as const, checked: fit, onClick: () => onZoom(null) }
      ]}
    >
      {fit ? t('imagePreview.fit') : t('imagePreview.zoomPercent', { percent: shown })}
    </HeaderMenuPill>
  )
}
