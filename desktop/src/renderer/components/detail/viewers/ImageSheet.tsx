import { useState, type ComponentProps, type RefObject } from 'react'
import type { FileRevealRequest } from '../../../../shared/viewer/types'
import type { ImageComments } from '../../conversation/imagePreview/useImageComments'
import { useImagePan } from '../../conversation/imagePreview/useImagePan'
import { CommentToggle, useCommentMode } from './spots/CommentToggle'
import { SheetScroller, type SheetSize } from './spots/SheetScroller'
import { SpotLayer } from './spots/SpotLayer'
import styles from './spots/spots.module.css'

const UNSIZED: SheetSize = { width: 300, height: 150 }

function SheetImage({ scroller, canPan, ...props }: ComponentProps<'img'> & {
  scroller: RefObject<HTMLDivElement | null>
  canPan: boolean
}): JSX.Element {
  const { panning, panHandlers } = useImagePan(scroller, canPan)
  return <img {...props} {...panHandlers} draggable={false} data-pan={canPan ? (panning ? 'active' : 'ready') : undefined} />
}

export function ImageSheet({ path = '', src, alt, comments, reveal = null, onRevealed = () => {}, onError }: {
  path?: string
  src: string
  alt: string
  comments: ImageComments
  reveal?: FileRevealRequest | null
  onRevealed?: (revision: number) => void
  onError: () => void
}): JSX.Element {
  const [size, setSize] = useState<SheetSize | null>(null)
  const mode = useCommentMode(comments)
  return (
    <div className={styles.viewer} onKeyDown={mode.onKeyDown}>
      <SheetScroller size={size} tools={comments.available && <CommentToggle mode={mode} disabled={comments.preparing || !size} />}>
        {(scale, scroller, overflowing) => (
          <div
            className={styles.sheet}
            style={size
              ? { width: size.width * scale, height: size.height * scale, imageRendering: scale > 2 ? 'pixelated' : undefined }
              : { visibility: 'hidden' }}
          >
            <SheetImage
              scroller={scroller}
              canPan={overflowing && !mode.active}
              src={src}
              alt={alt}
              data-viewer-image={path}
              onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setSize(naturalWidth && naturalHeight
                ? { width: naturalWidth, height: naturalHeight }
                : UNSIZED)}
              onError={onError}
            />
            {size && comments.available && comments.path && (
              <SpotLayer path={comments.path} scroller={scroller} commenting={mode.active} reveal={reveal} onRevealed={onRevealed} />
            )}
          </div>
        )}
      </SheetScroller>
    </div>
  )
}
