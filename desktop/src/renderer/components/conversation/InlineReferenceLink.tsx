import { useContext, useMemo, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react'
import { Copy, Link2, Mail } from 'lucide-react'
import { FileTypeIcon } from '../ui/FileTypeIcon'
import { openConversationLink, openFileViewer } from '../../utils/conversationDeepLink'
import { isHtmlFilePath } from '../../utils/viewerUrlAddress'
import { basename } from '../../utils/path'
import { referenceLocation } from '../../utils/referencePaths'
import { copyLinkText, isWebUrl, linkClickDestination, openWebLink, shortenUrlForDisplay } from '../../utils/webLinks'
import type { OpenTargetLocation } from '../../../shared/openTargets'
import { forgeRefShortLabel, parseForgeRefUrl } from '../../../shared/forgeReferences'
import { isPreviewableUrl } from '../../../shared/linkPreviews'
import { resolveConversationLink, type LinkNavigationHint } from '../../../shared/viewer/linkResolver'
import { ActionTooltip } from '../ui/ActionTooltip'
import { ContextMenu, type ContextMenuPosition } from '../ui/ContextMenu'
import { useHostFilesUnavailable } from '../../hooks/useHostFilesUnavailable'
import { ConversationFilesContext } from './conversationFiles'
import { useLinkContextMenu } from './LinkContextMenu'
import { LinkFavicon } from './LinkFavicon'
import { ReferencePathContextMenu } from './ReferencePathContextMenu'
import { extractText } from './markdownText'
import { ForgeReferenceChip } from './forgeReferences/ForgeReferenceChip'
import { WebLinkPreviewAnchor } from './linkPreviews/WebLinkPreview'

type InlineReferenceKind = 'file' | 'browser' | 'external'

const REFERENCE_TOOLTIP_DELAY_MS = 200

export function InlineReferenceLink({
  href,
  children,
  workspacePath: openWorkspacePath,
  remoteWorkspaceActive,
  activeThreadId,
  linkMode,
  labelMode = 'short',
  enablePreview = true,
  variant = 'reference',
  t,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  workspacePath: string
  remoteWorkspaceActive: boolean
  activeThreadId: string | null
  linkMode: 'conversation' | 'external'
  labelMode?: 'short' | 'verbatim'
  enablePreview?: boolean
  variant?: 'reference' | 'message'
  t: (key: string, vars?: Record<string, string | number>) => string
}): JSX.Element {
  const [contextMenu, setContextMenu] = useState<{ position: ContextMenuPosition; targetPath: string; location: OpenTargetLocation | null; copyOnly: boolean } | null>(null)
  const linkMenu = useLinkContextMenu()
  const files = useContext(ConversationFilesContext)
  const workspacePath = files?.workspacePath ?? openWorkspacePath
  const openHostFilesUnavailable = useHostFilesUnavailable()
  const hostFilesUnavailable = files ? !files.open : openHostFilesUnavailable
  const presentation = useMemo(
    () => getInlineReferencePresentation(href, workspacePath, extractText(children), labelMode, t),
    [children, href, labelMode, t, workspacePath]
  )
  const forgeTarget = useMemo(() => (linkMode === 'conversation' ? parseForgeRefUrl(href) : null), [href, linkMode])
  const previewed = enablePreview && linkMode === 'conversation' && !forgeTarget && presentation.kind === 'browser' && isPreviewableUrl(href)

  const browserThreadId = linkMode === 'conversation' && workspacePath ? activeThreadId : null
  const menuUrl = href ? resolveExternalMarkdownUrl(href) : null
  const linkMenuOptions = menuUrl
    ? { url: menuUrl, threadId: browserThreadId, ...(forgeTarget ? { reference: forgeRefShortLabel(forgeTarget, null) } : {}) }
    : null
  const draggableLink = presentation.kind === 'browser' && menuUrl !== null

  async function openLink(target: string, event: MouseEvent<HTMLElement>): Promise<void> {
    if (linkMode === 'conversation' && event.detail !== 0 && selectionOverlapsReference(event.currentTarget)) return
    if (linkMode === 'external') {
      const externalUrl = resolveExternalMarkdownUrl(target)
      if (!externalUrl) return
      await window.api.shell.openExternal(externalUrl).catch(() => undefined)
      return
    }
    if (!workspacePath || !activeThreadId) {
      if (isWebUrl(target)) await openWebLink({ url: target, destination: 'systemBrowser', threadId: null, t })
      return
    }
    if (hostFilesUnavailable && presentation.kind === 'file') return
    await openConversationLink({
      target,
      workspacePath,
      threadId: activeThreadId,
      forceNew: event.ctrlKey || event.metaKey || event.button === 1,
      destination: files?.webDestination ?? linkClickDestination(event),
      remoteWorkspace: remoteWorkspaceActive,
      openFile: files?.open,
      t
    })
  }

  function handleClick(event: MouseEvent<HTMLAnchorElement>): void {
    event.preventDefault()
    if (href) void openLink(href, event)
  }

  function handleAuxClick(event: MouseEvent<HTMLAnchorElement>): void {
    if (event.button !== 1) return
    event.preventDefault()
    if (href) void openLink(href, event)
  }

  function handleContextMenu(event: MouseEvent<HTMLAnchorElement>): void {
    if (presentation.kind === 'file') {
      if (linkMode !== 'conversation' || !presentation.absolutePath) return
      event.preventDefault()
      event.stopPropagation()
      setContextMenu({
        position: { x: event.clientX, y: event.clientY },
        targetPath: presentation.absolutePath,
        location: presentation.location ?? null,
        copyOnly: files ? !files.open : remoteWorkspaceActive
      })
      return
    }
    if (linkMenuOptions) linkMenu.openFromEvent(event, linkMenuOptions)
  }

  const linkProps: AnchorHTMLAttributes<HTMLAnchorElement> & Record<`data-${string}`, string | undefined> = {
    href,
    onClick: handleClick,
    onAuxClick: handleAuxClick,
    onContextMenu: handleContextMenu,
    draggable: linkMode === 'conversation' ? draggableLink : undefined,
    onDragStart: linkMode === 'conversation' && !draggableLink ? (event) => event.preventDefault() : undefined,
    'data-conversation-reference': linkMode === 'conversation' ? '' : undefined,
    'data-inline-reference-kind': presentation.kind,
    ...props
  }

  const ExternalIcon = menuUrl?.startsWith('mailto:') ? Mail : Link2
  const anchorClassName = `dc-ref ${presentation.kind === 'file' ? 'dc-ref-file' : 'dc-ref-link'}${variant === 'message' ? ' dc-ref-message' : ''}`
  const anchorStyle = {
    cursor: href ? 'var(--cursor-interaction)' : 'default'
  }
  const anchorContent = (
    <>
      {presentation.kind === 'file'
        ? <FileTypeIcon path={presentation.absolutePath ?? presentation.label} size={12} style={{ display: 'inline-block' }} />
        : presentation.kind === 'browser' && menuUrl
          ? <LinkFavicon url={menuUrl} />
          : <ExternalIcon size={12} strokeWidth={2.1} aria-hidden />}
      <span className="dc-ref-label">{presentation.label}</span>
    </>
  )

  const anchor = forgeTarget ? (
    <ForgeReferenceChip
      target={forgeTarget}
      href={href ?? ''}
      text={extractText(children)}
      linkProps={linkProps}
      onOpenLink={(url, event) => { void openLink(url, event) }}
    />
  ) : previewed && href ? (
    <WebLinkPreviewAnchor
      href={href}
      className={anchorClassName}
      style={anchorStyle}
      linkProps={linkProps}
      onOpenLink={(url, event) => { void openLink(url, event) }}
      onMoreActions={linkMenuOptions ? (element) => linkMenu.openBelow(element, linkMenuOptions) : undefined}
    >
      {anchorContent}
    </WebLinkPreviewAnchor>
  ) : (
    <a className={anchorClassName} style={anchorStyle} {...linkProps}>
      {anchorContent}
    </a>
  )

  return (
    <>
      {presentation.title && !forgeTarget && !previewed ? (
        <ActionTooltip
          label={presentation.title}
          wrapperClassName={
            variant === 'message'
              ? 'dc-message-link-tooltip'
              : linkMode === 'conversation'
                ? 'dc-conversation-reference-tooltip'
                : undefined
          }
          openDelayMs={REFERENCE_TOOLTIP_DELAY_MS}
        >
          {anchor}
        </ActionTooltip>
      ) : (
        anchor
      )}
      {contextMenu && (contextMenu.copyOnly ? (
        <ContextMenu
          position={contextMenu.position}
          items={[{
            label: t('conversation.reference.copyPath'),
            icon: <Copy size={16} />,
            onClick: () => { void copyLinkText(contextMenu.targetPath, t) }
          }]}
          onClose={() => setContextMenu(null)}
        />
      ) : (
        <ReferencePathContextMenu
          position={contextMenu.position}
          targetPath={contextMenu.targetPath}
          location={contextMenu.location}
          onViewSource={
            !remoteWorkspaceActive && !files?.open && !contextMenu.location && isHtmlFilePath(contextMenu.targetPath) && activeThreadId && workspacePath
              ? () => {
                  void openFileViewer({
                    threadId: activeThreadId,
                    workspacePath,
                    absolutePath: contextMenu.targetPath,
                    forceNew: false,
                    hint: { source: true },
                    t
                  })
                }
              : undefined
          }
          onClose={() => setContextMenu(null)}
        />
      ))}
      {linkMenu.menu}
    </>
  )
}

function selectionOverlapsReference(anchor: Element): boolean {
  const selection = anchor.ownerDocument.getSelection()
  if (!selection || selection.isCollapsed) return false
  for (let index = 0; index < selection.rangeCount; index++) {
    if (selection.getRangeAt(index).intersectsNode(anchor)) return true
  }
  return false
}

function resolveExternalMarkdownUrl(href: string): string | null {
  try {
    const parsed = new URL(href)
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:' ||
      parsed.protocol === 'tel:'
    ) {
      return parsed.href
    }
  } catch {
    return null
  }
  return null
}

function getInlineReferencePresentation(
  href: string | undefined,
  workspacePath: string,
  childrenText: string,
  labelMode: 'short' | 'verbatim',
  t: (key: string, vars?: Record<string, string | number>) => string
): { kind: InlineReferenceKind; label: string; title: string; absolutePath?: string; location?: OpenTargetLocation | null } {
  const rawHref = href?.trim() ?? ''
  const childLabel = childrenText.trim()
  const hasCustomLabel = childLabel.length > 0 && childLabel !== rawHref
  const resolution = rawHref
    ? resolveConversationLink({ target: rawHref, workspacePath: workspacePath || '' })
    : { kind: 'reject' as const }

  if (resolution.kind === 'file') {
    return {
      kind: 'file',
      label: hasCustomLabel ? childLabel : basename(resolution.absolutePath),
      title: fileReferenceTitle(rawHref || resolution.absolutePath, resolution.hint, t),
      ...(isAbsoluteLocalPath(resolution.absolutePath)
        ? { absolutePath: resolution.absolutePath, location: referenceLocation(resolution.hint) }
        : {})
    }
  }

  if (resolution.kind === 'browser') {
    return {
      kind: 'browser',
      label: hasCustomLabel ? childLabel : labelMode === 'verbatim' ? rawHref : shortenUrlForDisplay(resolution.url),
      title: rawHref || resolution.url
    }
  }

  if (resolution.kind === 'external') {
    return {
      kind: 'external',
      label: hasCustomLabel ? childLabel : labelMode === 'verbatim' ? rawHref : shortenUrlForDisplay(resolution.url),
      title: rawHref || resolution.url
    }
  }

  return {
    kind: 'external',
    label: childLabel || rawHref,
    title: rawHref || childLabel
  }
}

function fileReferenceTitle(
  path: string,
  hint: LinkNavigationHint | undefined,
  t: (key: string, vars?: Record<string, string | number>) => string
): string {
  if (!hint?.line) return path
  const written = path.replace(/(?:#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|:\d+(?::\d+|-\d+)?)$/, '')
  const parts = [
    hint.endLine && hint.endLine !== hint.line
      ? t('conversation.reference.lines', { start: hint.line, end: hint.endLine })
      : t('conversation.reference.line', { line: hint.line })
  ]
  if (hint.column) parts.push(t('conversation.reference.column', { column: hint.column }))
  return `${written} (${parts.join(', ')})`
}

function isAbsoluteLocalPath(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\')
}

