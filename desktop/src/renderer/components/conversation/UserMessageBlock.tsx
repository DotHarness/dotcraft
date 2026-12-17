import { projectInputParts } from '../../utils/inputPresentation'
import { SentContextAttachments } from './SentContextAttachments'
import css from './UserMessageBlock.module.css'
import { displayAsyncQuestionReply, parseAsyncQuestionReply } from '../../utils/asyncQuestions'
import { useContext, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Copy, Image as ImageIcon, Pencil, Plug } from 'lucide-react'
import { Textarea } from '../ui/Input'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { useThreadStore } from '../../stores/threadStore'
import { useUIStore } from '../../stores/uiStore'
import { attachmentImageScope, ImageReadScopeContext, loadScopedImageDataUrl, userImageKeys, type GalleryImage } from './imagePreview/galleryImages'
import { useImagePreview } from './imagePreview/useImagePreview'
import { MessageCopyButton } from './MessageCopyButton'
import {
  MessageOriginLine,
  SentAsGoalMarker
} from './MessageOriginMarkers'
import { parseUserMessageSegments, segmentsFromNativeInputParts } from './parseUserMessageSegments'
import type { ConversationItem, InputPart, UserMessageImageRef } from '../../types/conversation'
import { openImagePathInViewer } from '../../utils/conversationDeepLink'
import { stripSystemReminderBlocks } from '../../utils/systemReminderText'
import { splitMessageComments } from '../../../shared/messageComments'
import { formatMessageTime } from '../../utils/messageTime'
import { resolveSkillReferencePath } from '../../utils/referencePaths'
import { addToast } from '../../stores/toastStore'
import { ActionTooltip } from '../ui/ActionTooltip'
import { IconButton } from '../ui/IconButton'
import { ReferencePathContextMenu } from './ReferencePathContextMenu'
import { FileRefChip } from './FileRefChip'
import { BROWSER_LOGO_URLS } from '../ui/browserLogos'
import { BROWSER_MENTION_NAMES } from '../../utils/browserMentions'
import { usePluginStore } from '../../stores/pluginStore'
import { pluginIconUrl } from '../plugins/PluginCatalogItem'
import { SkillRefIcon } from './SkillRefIcon'
import { InlineReferenceLink } from './InlineReferenceLink'
import { openThread } from '../sidebar/projectConnectionActions'
import { ContextMenu, type ContextMenuPosition } from '../ui/ContextMenu'
import { MessageHoverTray } from './MessageHoverTray'
import { Button } from '../ui/Button'
import { useUserMessageEntrance, type UserMessageEntranceMode } from '../../utils/userMessageEntrance'

interface UserMessageBlockProps {
  messageId?: string
  entranceId?: string
  entranceMode?: UserMessageEntranceMode
  text: string
  nativeInputParts?: InputPart[]
  imageDataUrls?: string[]
  images?: UserMessageImageRef[]
  createdAt?: string
  triggerKind?: ConversationItem['triggerKind']
  triggerLabel?: string
  triggerRefId?: string
  sentAsGoal?: boolean
  editable?: boolean
  onEdit?: () => void
  editing?: boolean
  editText?: string
  editSubmitting?: boolean
  editSubmitDisabled?: boolean
  onEditTextChange?: (text: string) => void
  onCancelEdit?: () => void
  onSubmitEdit?: () => void
  /** `chat` floats the actions beside the bubble instead of reserving a row under it. */
  presentation?: 'chat'
}

/**
 * Plain text only — no Markdown except local file links and web links. `@relative/path` tokens (from
 * RichInputArea) and `[label](path)` file links render as compact file chips.
 */
export function UserMessageBlock({
  messageId,
  entranceId,
  entranceMode = 'rise',
  text,
  nativeInputParts,
  imageDataUrls: persistedImageDataUrls,
  images: persistedImages,
  createdAt,
  triggerKind,
  triggerLabel,
  triggerRefId,
  sentAsGoal = false,
  editable = false,
  onEdit,
  editing = false,
  editText,
  editSubmitting = false,
  editSubmitDisabled = false,
  onEditTextChange,
  onCancelEdit,
  onSubmitEdit,
  presentation
}: UserMessageBlockProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  useUserMessageEntrance(containerRef, entranceId, entranceMode)
  const projected = useMemo(() => nativeInputParts ? projectInputParts(nativeInputParts) : null, [nativeInputParts])
  const images = projected?.images ?? persistedImages
  const imageDataUrls = projected?.imageDataUrls ?? persistedImageDataUrls
  const t = useT()
  const editAreaRef = useRef<HTMLTextAreaElement | null>(null)
  const imagePreview = useImagePreview()
  const [hovered, setHovered] = useState(false)
  const [focusedWithin, setFocusedWithin] = useState(false)
  const [hydratedImages, setHydratedImages] = useState<Array<{ url: string; absolutePath?: string; fileName?: string }>>(
    (imageDataUrls ?? []).map((url) => ({ url }))
  )
  const [failedImages, setFailedImages] = useState<UserMessageImageRef[]>([])
  const workspacePath = useConversationStore((s) => s.workspacePath)
  const remoteWorkspaceActive = useConversationStore((s) => s.remoteWorkspaceActive)
  const activeThreadId = useThreadStore((s) => s.activeThreadId)
  const suppliedImageScope = useContext(ImageReadScopeContext)
  const imageScope = useMemo(() => suppliedImageScope ?? attachmentImageScope(activeThreadId ?? undefined, workspacePath),
    [suppliedImageScope, activeThreadId, workspacePath, remoteWorkspaceActive])
  const hasImages = hydratedImages.length > 0
  const galleryImages = useMemo<GalleryImage[]>(() => {
    const keys = userImageKeys(messageId ?? '', hydratedImages.map((image) => image.absolutePath ?? image.url))
    return hydratedImages.map((image, index) => ({
      key: keys[index],
      src: image.url,
      localPath: image.absolutePath,
      title: image.fileName,
      revealPath: remoteWorkspaceActive ? undefined : image.absolutePath,
      scope: imageScope
    }))
  }, [hydratedImages, messageId, remoteWorkspaceActive, imageScope])
  const questionReplies = useMemo(() => parseAsyncQuestionReply(text), [text])
  const sentText = useMemo(() => splitMessageComments(stripSystemReminderBlocks(text)), [text])
  const displayText = questionReplies ? displayAsyncQuestionReply(text) : sentText.text
  const contexts = questionReplies ? [] : projected && nativeInputParts?.length ? projected.contexts : sentText.comments
  const segments = questionReplies
    ? []
    : nativeInputParts != null && nativeInputParts.length > 0
    ? segmentsFromNativeInputParts(projected!.parts)
    : displayText.length > 0
      ? parseUserMessageSegments(displayText)
      : []
  const textSegments = editing
    ? nativeInputParts?.length
      ? segmentsFromNativeInputParts(projected!.parts.filter((part) => part.type !== 'text'))
      : []
    : segments
  const sentTime = formatMessageTime(createdAt)
  const [chatMenu, setChatMenu] = useState<ContextMenuPosition | null>(null)
  const actionsVisible = hovered || focusedWithin || chatMenu !== null
  const chat = presentation === 'chat'

  useEffect(() => {
    if (!editing) return
    const el = editAreaRef.current
    if (!el) return
    el.style.height = 'auto'
    const lineHeight = parseInt(getComputedStyle(el).lineHeight) || 20
    const maxHeight = lineHeight * 8 + 24
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
    el.focus()
  }, [editing, editText])

  useEffect(() => {
    let cancelled = false

    const hydrateImages = async (): Promise<void> => {
      const loaded: Array<{ url: string; absolutePath?: string; fileName?: string }> = (imageDataUrls ?? []).map(url => ({ url }))
      if (!Array.isArray(images) || images.length === 0) {
        if (cancelled) return
        setHydratedImages(loaded)
        setFailedImages([])
        return
      }
      const failed: UserMessageImageRef[] = []
      for (const image of images) {
        try {
          loaded.push({ url: await loadScopedImageDataUrl(image.path, imageScope), absolutePath: image.path, fileName: image.fileName })
        } catch {
          failed.push(image)
        }
      }
      if (cancelled) return
      setHydratedImages(loaded)
      setFailedImages(failed)
    }

    void hydrateImages()
    return () => {
      cancelled = true
    }
  }, [imageDataUrls, images, imageScope])

  return (
    <>
      <div
        ref={containerRef}
        data-user-message-id={messageId}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocusCapture={() => setFocusedWithin(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            setFocusedWithin(false)
          }
        }}
        onContextMenu={chat ? (event) => {
          if (event.defaultPrevented || window.getSelection()?.toString()) return
          event.preventDefault()
          setChatMenu({ x: event.clientX, y: event.clientY })
        } : undefined}
        style={{
          position: 'relative',
          alignSelf: 'flex-end',
          width: editing ? 'min(100%, var(--conversation-reading-width))' : undefined,
          maxWidth: editing
            ? 'var(--conversation-reading-width)'
            : 'min(82%, var(--conversation-reading-width))',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end'
        }}
      >
        {!editing && triggerKind && (
          <MessageOriginLine kind={triggerKind} label={triggerLabel} refId={triggerRefId} />
        )}
        <div
          data-user-message-bubble=""
          style={{
            width: editing ? '100%' : undefined,
            backgroundColor: 'var(--user-message-bg)',
            borderRadius: '12px',
            padding: '9px 13px',
            fontFamily: 'var(--font-body)',
            fontSize: 'var(--text-body-size)',
            fontWeight: 'var(--conversation-font-weight)',
            lineHeight: 'var(--text-body-line-height)',
            color: 'var(--text-primary)',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            userSelect: 'text'
          }}
        >
          <SentContextAttachments contexts={contexts} />
          {(hasImages || failedImages.length > 0) && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: '8px'
            }}
          >
            {hydratedImages.map((imageItem, idx) => (
              <button
                key={`${idx}-${imageItem.url.slice(0, 32)}`}
                type="button"
                onClick={() => imagePreview.open(galleryImages[idx], galleryImages)}
                onContextMenu={(event) => imagePreview.openMenu(event, galleryImages[idx], galleryImages)}
                style={{
                  padding: 0,
                  border: 'none',
                  background: 'transparent',
                  borderRadius: '6px',
                  overflow: 'hidden',
                  lineHeight: 0
                }}
                aria-label={t('conversation.viewAttachedImageAria', { index: idx + 1 })}
              >
                <img
                  src={imageItem.url}
                  alt=""
                  style={{
                    maxHeight: '80px',
                    maxWidth: '120px',
                    objectFit: 'cover',
                    display: 'block'
                  }}
                />
              </button>
            ))}
            {failedImages.map((imageItem, idx) => {
              const label = imageItem.fileName || basename(imageItem.path)
              return (
                <ActionTooltip key={`failed-image-${imageItem.path}-${idx}`} label={imageItem.path}>
                <button
                  type="button"
                  onClick={() => {
                    if (remoteWorkspaceActive || !workspacePath || !activeThreadId) return
                    void openImagePathInViewer({
                      absolutePath: imageItem.path,
                      workspacePath,
                      threadId: activeThreadId,
                      t
                    })
                  }}
                  disabled={remoteWorkspaceActive || !workspacePath || !activeThreadId}
                  aria-label={t('conversation.openImageAttachmentAria', { file: label })}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    maxWidth: '180px',
                    padding: '6px 8px',
                    border: '1px solid var(--border-default)',
                    borderRadius: '6px',
                    background: 'var(--bg-secondary)',
                    color: 'var(--text-secondary)',
                    cursor: !remoteWorkspaceActive && workspacePath && activeThreadId ? 'var(--cursor-interaction)' : 'default',
                    font: 'inherit',
                    fontSize: 'var(--conversation-secondary-size)',
                    lineHeight: 1.2
                  }}
                >
                  <ImageIcon size={14} strokeWidth={1.9} aria-hidden style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {label}
                  </span>
                </button>
                </ActionTooltip>
              )
            })}
          </div>
        )}
        {questionReplies && (
          <div className={css.questionReplies} data-find-segment={messageId}>
            {questionReplies.map((reply, index) => (
              <div key={index} className={css.questionReply}>
                <span className={css.questionReplyQuestion}>{reply.question}</span>
                <span>{reply.answer}</span>
              </div>
            ))}
          </div>
        )}
        {!questionReplies && textSegments.length > 0 && (
          <span data-find-segment={editing ? undefined : messageId}>
            {textSegments.map((seg, idx) =>
              seg.type === 'text' ? (
                <span key={`t-${idx}`}>{seg.value}</span>
              ) : seg.type === 'fileRef' ? (
                <FileRefChip
                  key={`f-${idx}-${seg.relativePath}`}
                  className="dc-message-ref"
                  displayPath={seg.relativePath}
                  targetPath={seg.targetPath ?? seg.relativePath}
                  workspacePath={workspacePath}
                  activeThreadId={activeThreadId}
                  remoteWorkspaceActive={remoteWorkspaceActive}
                />
              ) : seg.type === 'urlRef' ? (
                <InlineReferenceLink
                  key={`u-${idx}-${seg.url}`}
                  href={seg.url}
                  workspacePath={workspacePath}
                  remoteWorkspaceActive={remoteWorkspaceActive}
                  activeThreadId={activeThreadId}
                  linkMode="conversation"
                  labelMode="verbatim"
                  variant="message"
                  t={t}
                >
                  {seg.label}
                </InlineReferenceLink>
              ) : seg.type === 'threadRef' ? (
                <ThreadRefChip key={`r-${idx}-${seg.threadId}`} threadId={seg.threadId} title={seg.title} projectId={seg.projectId} />
              ) : seg.type === 'projectRef' ? (
                <span key={`p-${idx}-${seg.projectId}`} className="dc-ref dc-ref-project dc-message-ref">
                  @{seg.name}
                </span>
              ) : seg.type === 'browserRef' ? (
                <span key={`b-${idx}-${seg.family}`} className="dc-ref dc-ref-plugin dc-message-ref">
                  <img className="dc-ref-skill-image" src={BROWSER_LOGO_URLS[seg.family]} alt="" />
                  {BROWSER_MENTION_NAMES[seg.family]}
                </span>
              ) : seg.type === 'pluginRef' ? (
                <PluginRefChip key={`pl-${idx}-${seg.pluginKey}`} pluginKey={seg.pluginKey} name={seg.name} />
              ) : (
                <SkillRefChip key={`s-${idx}-${seg.skillName}`} skillName={seg.skillName} />
              )
            )}
          </span>
        )}
          {editing ? (
            <>
              <Textarea
                ref={editAreaRef}
                value={editText ?? displayText}
                aria-label={t('conversation.editTextarea')}
                disabled={editSubmitting}
                onChange={(e) => onEditTextChange?.(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    onCancelEdit?.()
                    return
                  }
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault()
                    if (!editSubmitDisabled) {
                      onSubmitEdit?.()
                    }
                  }
                }}
                bare
                style={{
                  minHeight: '72px',
                  maxHeight: '184px',
                  resize: 'none',
                  overflowY: 'auto',
                  font: 'inherit',
                  lineHeight: 'inherit'
                }}
              />
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  alignItems: 'center',
                  gap: '8px'
                }}
              >
                <Button
                  variant="secondary"
                  onClick={onCancelEdit}
                  disabled={editSubmitting}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="primary"
                  onClick={onSubmitEdit}
                  disabled={editSubmitDisabled}
                  loading={editSubmitting}
                  aria-label={t('conversation.editSend')}
                >
                  {editSubmitting ? t('conversation.editSending') : t('conversation.editSend')}
                </Button>
              </div>
            </>
          ) : null}
        </div>
        {chat && !editing && (
          <MessageHoverTray visible={actionsVisible && displayText.length > 0} beside>
            <MessageCopyButton getText={() => displayText} visible={actionsVisible} size={20} wrapperStyle={{ position: 'static', display: 'inline-flex' }} />
          </MessageHoverTray>
        )}
        {chat && sentAsGoal && <div style={{ marginTop: '8px', alignSelf: 'flex-end' }}><SentAsGoalMarker /></div>}
        {!chat && !editing && (
          <div
            style={{
              minHeight: '24px',
              marginTop: '8px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: '6px',
              color: 'var(--text-tertiary)',
              fontSize: 'var(--conversation-meta-size)',
              lineHeight: 1,
              userSelect: 'none'
            }}
          >
            {sentTime && (
              <ActionTooltip label={sentTime.title}>
                <span
                  style={{
                    padding: '0 2px',
                    opacity: actionsVisible ? 1 : 0,
                    transition: 'opacity 120ms ease'
                  }}
                >
                  {sentTime.label}
                </span>
              </ActionTooltip>
            )}
            {editable && onEdit && (
              <IconButton
                size={24}
                radius={6}
                icon={<Pencil size={14} aria-hidden />}
                label={t('conversation.editMessage')}
                tooltipLabel={t('conversation.editMessage')}
                tooltipPlacement="top"
                tooltipWrapperStyle={{
                  display: 'inline-flex',
                  opacity: actionsVisible ? 1 : 0,
                  pointerEvents: actionsVisible ? 'auto' : 'none',
                  transition: 'opacity 120ms ease'
                }}
                onClick={onEdit}
              />
            )}
            <MessageCopyButton
              getText={() => displayText}
              visible={actionsVisible && displayText.length > 0}
              disabled={displayText.length === 0}
              wrapperStyle={{
                position: 'static',
                display: 'inline-flex',
                opacity: actionsVisible && displayText.length > 0 ? 1 : 0,
                pointerEvents: actionsVisible && displayText.length > 0 ? 'auto' : 'none',
                transition: 'opacity 120ms ease'
              }}
            />
            {/* State is information, so it stays put while the actions fade in. */}
            {sentAsGoal && <SentAsGoalMarker />}
          </div>
        )}
      </div>
      {chatMenu && (
        <ContextMenu
          position={chatMenu}
          onClose={() => setChatMenu(null)}
          items={[{
            label: t('conversation.copyMessage'),
            icon: <Copy size={14} aria-hidden />,
            onClick: () => {
              setChatMenu(null)
              void navigator.clipboard.writeText(displayText)
            }
          }]}
        />
      )}
      {imagePreview.overlay}
    </>
  )
}

function PluginRefChip({ pluginKey, name }: { pluginKey: string; name: string }): JSX.Element {
  const iconUrl = usePluginStore((s) => {
    const plugin = s.plugins.find((entry) => entry.key === pluginKey)
    return plugin ? pluginIconUrl(plugin) : null
  })
  return (
    <span className="dc-ref dc-ref-plugin dc-message-ref" title={`@${name}`}>
      {iconUrl
        ? <img className="dc-ref-skill-image" src={iconUrl} alt="" />
        : <Plug size={12} strokeWidth={2.25} aria-hidden />}
      {name}
    </span>
  )
}

function SkillRefChip({ skillName }: { skillName: string }): JSX.Element {
  const t = useT()
  const remoteWorkspaceActive = useConversationStore((s) => s.remoteWorkspaceActive)
  const [contextMenu, setContextMenu] = useState<{ position: ContextMenuPosition; targetPath: string } | null>(null)

  async function handleContextMenu(event: MouseEvent<HTMLSpanElement>): Promise<void> {
    event.preventDefault()
    event.stopPropagation()
    if (remoteWorkspaceActive) {
      addToast(t('skillDetail.openFolderRemoteUnavailable'), 'warning')
      return
    }
    const targetPath = await resolveSkillReferencePath(skillName)
    if (!targetPath) {
      addToast(t('conversation.reference.skillPathUnavailable'), 'warning')
      return
    }
    setContextMenu({
      position: { x: event.clientX, y: event.clientY },
      targetPath
    })
  }

  return (
    <>
      <ActionTooltip label={`$${skillName}`}>
      <span
        className="dc-ref dc-ref-skill"
        onContextMenu={(event) => { void handleContextMenu(event) }}
        style={{
          margin: '0 4px',
          maxWidth: 'var(--inline-reference-max-width)'
        }}
      >
        <SkillRefIcon name={skillName} />
        <span>{skillName}</span>
      </span>
      </ActionTooltip>
      {contextMenu && (
        <ReferencePathContextMenu
          position={contextMenu.position}
          targetPath={contextMenu.targetPath}
          onClose={() => setContextMenu(null)}
        />
      )}
    </>
  )
}

function ThreadRefChip({ threadId, title, projectId }: { threadId: string; title: string; projectId?: string }): JSX.Element {
  const setActiveMainView = useUIStore((s) => s.setActiveMainView)
  return (
    <button
      type="button"
      className="dc-ref dc-ref-thread dc-message-ref"
      onClick={() => {
        if (projectId) {
          void openThread(threadId, projectId)
          return
        }
        useThreadStore.getState().setActiveThreadId(threadId)
        setActiveMainView('conversation')
      }}
    >
      @{title}
    </button>
  )
}

function basename(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath
}
