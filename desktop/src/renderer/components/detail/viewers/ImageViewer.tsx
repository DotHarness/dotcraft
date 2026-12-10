import { useState } from 'react'
import { basename } from '../../../utils/path'
import { buildVersionedViewerUrl } from '../../../utils/viewerUrl'
import { FileChangedNotice } from './FileChangedNotice'
import { formatPreviewSize, type FilePreviewProps } from './filePreview'
import { SheetScroller, type SheetSize } from './spots/SheetScroller'
import { SpotLayer } from './spots/SpotLayer'
import styles from './spots/spots.module.css'
import { UnavailableNotice } from './UnavailableNotice'
import { useViewerFileVersion } from './useViewerFileVersion'
import { useFileReveal } from './viewerChat'

const UNSIZED: SheetSize = { width: 300, height: 150 }

export function ImageViewer({ absolutePath, relativePath, tabId, sizeBytes }: FilePreviewProps): JSX.Element {
  const { version, stale, refresh } = useViewerFileVersion(absolutePath)
  const { reveal, onRevealed } = useFileReveal(tabId)
  const [size, setSize] = useState<SheetSize | null>(null)
  const [failed, setFailed] = useState(false)

  if (failed) {
    const retry = (): void => {
      setFailed(false)
      refresh()
    }
    return <UnavailableNotice absolutePath={absolutePath} relativePath={relativePath} reason={{ kind: 'load', onRetry: retry }} />
  }

  const info = [size && `${size.width} × ${size.height}`, sizeBytes !== undefined && formatPreviewSize(sizeBytes)].filter(Boolean).join(' · ')
  return (
    <>
      {stale && <FileChangedNotice onRefresh={refresh} />}
      <SheetScroller size={size} info={info}>
        {(scale, scroller) => (
          <div
            className={styles.sheet}
            style={size
              ? { width: size.width * scale, height: size.height * scale, imageRendering: scale > 2 ? 'pixelated' : undefined }
              : { visibility: 'hidden' }}
          >
            <img
              src={buildVersionedViewerUrl(absolutePath, version)}
              alt={basename(absolutePath)}
              draggable={false}
              onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setSize(naturalWidth && naturalHeight
                ? { width: naturalWidth, height: naturalHeight }
                : UNSIZED)}
              onError={() => setFailed(true)}
            />
            {size && <SpotLayer path={absolutePath} scroller={scroller} reveal={reveal} onRevealed={onRevealed} />}
          </div>
        )}
      </SheetScroller>
    </>
  )
}
