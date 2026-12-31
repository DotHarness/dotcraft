import { Download } from 'lucide-react'
import type { ViewerImage } from '../../../shared/viewer/types'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { downloadImage, imageContextMenuEntries } from '../conversation/imagePreview/imageActions'
import { HeaderMenuPill } from '../ui/HeaderMenuPill'
import pill from '../ui/HeaderPill.module.css'
import { IconButton } from '../ui/IconButton'
import { ViewerHeaderBar } from './ViewerHeader'

export function ImageTabHeader({ image, label, threadId, slotRef }: {
  image: ViewerImage
  label: string
  threadId: string
  slotRef: (slot: HTMLElement | null) => void
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  return (
    <ViewerHeaderBar
      slotRef={slotRef}
      leading={(
        <HeaderMenuPill
          label={t('imagePreview.actions', { title: label })}
          items={imageContextMenuEntries(image, { t, locale, addToChatThreadId: threadId })}
        >
          {label}
        </HeaderMenuPill>
      )}
    >
      <IconButton
        size={28}
        radius={14}
        className={pill.pill}
        label={t('imagePreview.download')}
        tooltipLabel={t('imagePreview.download')}
        tooltipPlacement="bottom"
        onClick={() => { void downloadImage(image, t, locale) }}
        icon={<Download size={16} aria-hidden />}
      />
    </ViewerHeaderBar>
  )
}
