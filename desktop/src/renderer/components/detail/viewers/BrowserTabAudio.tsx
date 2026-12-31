import { Volume2, VolumeX } from 'lucide-react'
import type { BrowserViewerTab } from '../../../../shared/viewer/types'
import { useT } from '../../../contexts/LocaleContext'

export function BrowserTabAudio({ tab: { audible, audioMuted } }: { tab: Pick<BrowserViewerTab, 'audible' | 'audioMuted'> }): JSX.Element | null {
  const t = useT()
  if (!audible && !audioMuted) return null
  const Icon = audioMuted ? VolumeX : Volume2
  return (
    <span className="dotcraft-detail-panel-tab__audio" role="img" aria-label={audioMuted ? t('viewer.browser.audioMuted') : t('viewer.browser.playingAudio')}>
      <Icon size={14} strokeWidth={2} aria-hidden />
    </span>
  )
}
