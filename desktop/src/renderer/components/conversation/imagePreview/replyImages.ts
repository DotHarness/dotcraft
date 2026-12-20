import { fromMarkdown } from 'mdast-util-from-markdown'
import { isAbsoluteLocalPathTarget, resolveConversationLink } from '../../../../shared/viewer/linkResolver'
import { isRemoteProjectKey } from '../../../../shared/workspaceProjectKey'
import { buildViewerUrlRenderer } from '../../../utils/viewerUrl'
import type { GalleryImage, ImageReadScope } from './galleryImages'

export interface ReplyImage extends GalleryImage {
  src: string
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
    return { key: replyImageKey(src), src, title, address: src }
  }
  if (!scope?.workspacePath || (scope.remoteWorkspace ?? remoteWorkspace) ||
    isRemoteProjectKey(scope.source?.connectionKey) || isRemoteProjectKey(scope.projectId)) return null

  const { workspacePath, effectiveWorkspacePath } = scope
  const resolved = resolveConversationLink({ target: src, workspacePath: effectiveWorkspacePath || workspacePath })
  if (resolved.kind !== 'file') return null
  const path = resolved.absolutePath
  let owner = scope
  if (!scope.threadId && !isWorkspaceImagePath(path, workspacePath)) {
    if (!scope.reportSources || !isAbsoluteLocalPathTarget(src)) return null
    const [report, ...others] = scope.reportSources.filter(({ roots }) => roots.some(root => isWorkspaceImagePath(path, root)))
    if (!report || others.some(other => other.projectId !== report.projectId)) return null
    if (isRemoteProjectKey(report.source.connectionKey) || isRemoteProjectKey(report.projectId)) return null
    owner = report
  }
  if (owner.threadId) {
    const { source, threadId, projectId } = owner
    if (!source || !owner.workspacePath) return null
    const query = new URLSearchParams({ workspaceImage: owner.workspacePath, ...source, threadId })
    if (projectId) query.set('projectId', projectId)
    const url = `${buildViewerUrlRenderer(path)}?${query}`
    return { key: replyImageKey(url), src: url, revealPath: path, title }
  }
  return {
    key: replyImageKey(path),
    src: `${buildViewerUrlRenderer(path)}?workspaceImage=${encodeURIComponent(workspacePath)}`,
    revealPath: path,
    title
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
      if (resolved && !failedReplyImages.has(resolved.key)) images.push(resolved)
    }
    for (const child of node.children ?? []) visit(child as typeof node)
  }
  visit(fromMarkdown(text))
  return images
}

function replyImageKey(target: string): string {
  return `reply-image:${target}`
}

export function isWorkspaceImagePath(path: string, workspacePath: string): boolean {
  const file = path.replace(/\\/g, '/')
  const root = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '') + '/'
  return /^(?:[a-z]:\/|\/\/)/i.test(root)
    ? file.toLowerCase().startsWith(root.toLowerCase())
    : file.startsWith(root)
}
