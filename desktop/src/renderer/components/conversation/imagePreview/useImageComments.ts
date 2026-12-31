import { useState } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { addToast } from '../../../stores/toastStore'
import type { ComposerDockHandle } from './composerDock'
import { attachmentImageScope, resolveGalleryImageSrc, type GalleryImage } from './galleryImages'
import { blobToDataUrl, imageSourceToBlob } from './imageData'

const savedPaths = new Map<string, string>()

function isSvg({ src }: GalleryImage): boolean {
  return src?.startsWith('data:image/svg') === true
}

export interface ImageComments {
  path: string | undefined
  available: boolean
  preparing: boolean
  prepare: () => Promise<boolean>
}

export function fileComments(path: string, available: boolean): ImageComments {
  return { path, available, preparing: false, prepare: async () => true }
}

export function useImageComments(image: GalleryImage, dock: Pick<ComposerDockHandle, 'threadId' | 'workspacePath' | 'remoteWorkspace'> | null): ImageComments {
  const t = useT()
  const [preparing, setPreparing] = useState(false)
  const path = image.revealPath ?? image.localPath ?? savedPaths.get(image.key)

  const prepare = async (): Promise<boolean> => {
    if (path) return true
    if (!dock) return false
    setPreparing(true)
    try {
      const blob = await imageSourceToBlob(await resolveGalleryImageSrc(image))
      const source = image.scope?.source ?? attachmentImageScope(dock.threadId, dock.workspacePath).source
      const saved = await window.api.workspace.saveImageToTemp({
        dataUrl: await blobToDataUrl(blob),
        fileName: image.title?.trim() || undefined,
        source
      })
      savedPaths.set(image.key, saved.path)
      return true
    } catch (error) {
      addToast(t('input.saveImageFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
      return false
    } finally {
      setPreparing(false)
    }
  }

  return { path, available: dock !== null && (path !== undefined || (!dock.remoteWorkspace && !isSvg(image))), preparing, prepare }
}
