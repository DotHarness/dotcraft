import { fromMarkdown } from 'mdast-util-from-markdown'
import { resolveConversationLink } from '../../../../shared/viewer/linkResolver'
import { isRemoteProjectKey } from '../../../../shared/workspaceProjectKey'
import { buildViewerUrlRenderer } from '../../../utils/viewerUrl'
import type { GalleryImage, ImageReadScope } from './galleryImages'

export interface ReplyImage {
  displaySrc: string
  image: GalleryImage
}

const WEB_IMAGE = /^(?:https?:\/\/|\/\/)/i

const failedReplyImages = new Set<string>()

export function markReplyImageFailed(key: string): void {
  failedReplyImages.add(key)
}

export function resolveReplyImage(
  src: string,
  alt: string,
  { scope, remoteWorkspace }: { scope: ImageReadScope | null; remoteWorkspace: boolean }
): ReplyImage | null {
  const title = alt.trim() || undefined
  if (WEB_IMAGE.test(src)) {
    return { displaySrc: src, image: { key: replyImageKey(src), src, title, address: src } }
  }
  const local = !remoteWorkspace && !isRemoteProjectKey(scope?.source?.connectionKey)
  const workspacePath = scope?.workspacePath
  if (!local || !workspacePath) return null
  const path = workspaceImagePath(src, workspacePath)
  if (!path) return null
  return {
    displaySrc: `${buildViewerUrlRenderer(path)}?workspaceImage=${encodeURIComponent(workspacePath)}`,
    image: { key: replyImageKey(path), localPath: path, scope: scope ?? undefined, revealPath: path, title }
  }
}

export function replyMessageImages(
  text: string,
  options: { scope: ImageReadScope | null; remoteWorkspace: boolean }
): GalleryImage[] {
  if (!text.includes('![')) return []
  const images: GalleryImage[] = []
  const visit = (node: { type: string; url?: string; alt?: string | null; children?: unknown[] }): void => {
    if (node.type === 'image' && node.url) {
      const resolved = resolveReplyImage(node.url, node.alt ?? '', options)
      if (resolved && !failedReplyImages.has(resolved.image.key)) images.push(resolved.image)
    }
    for (const child of node.children ?? []) visit(child as typeof node)
  }
  visit(fromMarkdown(text))
  return images
}

function replyImageKey(target: string): string {
  return `reply-image:${target}`
}

function workspaceImagePath(target: string, workspacePath: string): string | null {
  const normalized = workspacePath.replace(/\\/g, '/')
  const root = normalized.replace(/\/+$/, '')
  const windowsPath = /^(?:[a-z]:\/|\/\/)/i.test(normalized)
  const resolved = resolveConversationLink({ target, workspacePath })
  if (resolved.kind !== 'file') return null
  const path = resolved.absolutePath
  const inside = windowsPath
    ? path.toLowerCase().startsWith(root.toLowerCase() + '/')
    : path.startsWith(root + '/')
  return inside ? path : null
}
