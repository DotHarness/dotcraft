import type { BrowserPageImage } from '../../shared/viewer/browserFeedback'
import type { ComposerImageAttachmentRequest } from '../stores/uiStore'

const ATTACHABLE = /^data:(image\/(png|jpeg|gif|webp));base64,/

async function rasterize(dataUrl: string): Promise<string> {
  const image = new Image()
  image.src = dataUrl
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas is unavailable.')
  context.drawImage(image, 0, 0)
  return canvas.toDataURL('image/png')
}

export async function pageImageAttachment({ dataUrl, name }: BrowserPageImage): Promise<ComposerImageAttachmentRequest> {
  const accepted = ATTACHABLE.test(dataUrl) ? dataUrl : await rasterize(dataUrl)
  const [, mimeType, subtype] = ATTACHABLE.exec(accepted)!
  const extension = subtype === 'jpeg' ? 'jpg' : subtype
  return { dataUrl: accepted, mimeType, fileName: `${name.replace(/\.[^.]*$/, '') || 'image'}.${extension}` }
}
