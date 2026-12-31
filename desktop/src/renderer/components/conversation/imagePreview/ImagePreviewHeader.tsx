import type { JSX } from 'react'
import { Download, PanelRight, X } from 'lucide-react'
import { useLocale, useT } from '../../../contexts/LocaleContext'
import { HeaderMenuPill } from '../../ui/HeaderMenuPill'
import pill from '../../ui/HeaderPill.module.css'
import { IconButton } from '../../ui/IconButton'
import { ImageZoomPill } from '../../detail/viewers/ImageZoomPill'
import { OpenTargetButton } from '../OpenTargetButton'
import type { GalleryImage } from './galleryImages'
import { downloadImage, imageContextMenuEntries } from './imageActions'
import styles from './ImagePreview.module.css'

interface ImagePreviewHeaderProps {
  image: GalleryImage
  zoom: number | null
  percent: number
  workspacePath?: string
  addToChatThreadId?: string
  onZoom: (percent: number | null) => void
  onOpenInPanel?: () => void
  onClose: () => void
}

export function ImagePreviewHeader({
  image, zoom, percent, workspacePath, addToChatThreadId, onZoom, onOpenInPanel, onClose
}: ImagePreviewHeaderProps): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const title = image.title?.trim() || t('imagePreview.untitled')
  const { platform, titleBarOverlayRightReserve } = window.api
  const captionReserve = platform === 'darwin' ? 0 : titleBarOverlayRightReserve

  return (
    <div className={styles.header} data-mac={platform === 'darwin' || undefined} style={{ paddingRight: captionReserve + 12 }}>
      <HeaderMenuPill
        label={t('imagePreview.actions', { title })}
        items={imageContextMenuEntries(image, { t, locale, addToChatThreadId })}
      >
        {title}
      </HeaderMenuPill>
      <div role="toolbar" aria-label={t('imagePreview.label')} className={styles.actions}>
        <ImageZoomPill percent={percent} fit={zoom === null} onZoom={onZoom} />
        {image.revealPath && (
          <div className={pill.group}>
            <OpenTargetButton
              targetPath={image.revealPath}
              projectRoot={workspacePath ?? image.scope?.workspacePath ?? ''}
              rememberChoice
              tooltipLabel={t('detailPanel.openFileTitle', { path: image.revealPath })}
              menuAriaLabel={t('detailPanel.openFileMenuAria')}
              showPrimaryLabel
              variant="ghost"
            />
          </div>
        )}
        {onOpenInPanel && (
          <IconButton
            size={32}
            radius={16}
            className={pill.pill}
            label={t('imagePreview.openInPanel')}
            tooltipLabel={t('imagePreview.openInPanel')}
            tooltipPlacement="bottom"
            onClick={onOpenInPanel}
            icon={<PanelRight size={16} aria-hidden />}
          />
        )}
        <IconButton
          size={32}
          radius={16}
          className={pill.pill}
          label={t('imagePreview.download')}
          tooltipLabel={t('imagePreview.download')}
          tooltipPlacement="bottom"
          onClick={() => { void downloadImage(image, t, locale) }}
          icon={<Download size={16} aria-hidden />}
        />
        <IconButton
          size={32}
          radius={16}
          className={pill.pill}
          label={t('imagePreview.close')}
          tooltipLabel={t('imagePreview.close')}
          tooltipPlacement="bottom"
          onClick={onClose}
          icon={<X size={16} aria-hidden />}
        />
      </div>
    </div>
  )
}
