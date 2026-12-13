import { useId, useMemo, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { CornerDownRight, GripVertical, MessagesSquare, Pause, Pencil, Play, Send, Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { Spinner } from '../ui/Spinner'
import { useTransientOverlay } from '../../hooks/useTransientOverlay'
import { useT } from '../../contexts/LocaleContext'
import type { QueuedTurnInput } from '../../types/conversation'
import { isOptimisticQueuedInput } from '../../stores/optimisticMessages'
import { ActionTooltip } from '../ui/ActionTooltip'
import { IconButton } from '../ui/IconButton'
import { MoreActionsButton } from '../ui/MoreActionsButton'
import { ContextMenu, type ContextMenuEntry, type ContextMenuPosition } from '../ui/ContextMenu'
import { RunningShimmer } from '../ui/RunningShimmer'
import { projectInputParts } from '../../utils/inputPresentation'
import { parseAsyncQuestionReply } from '../../utils/asyncQuestions'
import type { GalleryImage } from './imagePreview/galleryImages'
import { QueuedImageThumbnails } from './QueuedImageThumbnails'
import styles from './QueuedInputDock.module.css'

const EMPTY_QUEUED_INPUTS: QueuedTurnInput[] = []
const PREVIEW_OPEN_DELAY_MS = 450
const PREVIEW_CLOSE_DELAY_MS = 140

interface QueuedPresentation {
  singleLine: string
  fullText: string
  images: GalleryImage[]
}

interface QueuedInputDockProps {
  queuedInputs?: QueuedTurnInput[]
  onQueueSteer?: (id: string) => void
  onQueueRemove?: (id: string) => void
  onQueueEdit?: (id: string) => void
  onQueueReorder?: (orderedQueuedInputIds: string[]) => void
  onQueueSideChat?: (id: string) => void
  onQueueSendNow?: (id: string) => void
  onQueueResume?: () => void
  editingQueuedInputId?: string | null
  paused?: boolean
  attachedAbove?: boolean
}

export function QueuedInputDock({
  queuedInputs = EMPTY_QUEUED_INPUTS,
  onQueueSteer,
  onQueueRemove,
  onQueueEdit,
  onQueueReorder,
  onQueueSideChat,
  onQueueSendNow,
  onQueueResume,
  editingQueuedInputId = null,
  paused = false,
  attachedAbove = false
}: QueuedInputDockProps): JSX.Element | null {
  const t = useT()
  const dockAnchor = `--queue-dock-${useId()}`
  const queuedIds = useMemo(() => queuedInputs.map((item) => item.id), [queuedInputs])
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
  )

  if (queuedInputs.length === 0) return null

  const canReorderList = Boolean(onQueueReorder) && queuedInputs.length > 1

  const handleDragEnd = (event: DragEndEvent): void => {
    if (!onQueueReorder) return
    const activeId = String(event.active.id)
    const overId = event.over?.id ? String(event.over.id) : ''
    if (!overId || activeId === overId) return
    const oldIndex = queuedInputs.findIndex((item) => item.id === activeId)
    const newIndex = queuedInputs.findIndex((item) => item.id === overId)
    if (oldIndex < 0 || newIndex < 0) return
    onQueueReorder(arrayMove(queuedIds, oldIndex, newIndex))
  }

  const moveQueuedInput = (queuedInputId: string, delta: -1 | 1): void => {
    if (!onQueueReorder) return
    const oldIndex = queuedInputs.findIndex((item) => item.id === queuedInputId)
    const newIndex = oldIndex + delta
    if (oldIndex < 0 || newIndex < 0 || newIndex >= queuedInputs.length) return
    onQueueReorder(arrayMove(queuedIds, oldIndex, newIndex))
  }

  return (
    <div
      data-queued-input-dock
      style={{ anchorName: dockAnchor }}
      className={attachedAbove ? `${styles.frame} ${styles.attachedAbove}` : styles.frame}
    >
      <div className={styles.scrollArea}>
        {paused && (
          <>
            <div className={styles.pausedBanner}>
              <span className={styles.pausedTitle}>
                <Pause size={13} strokeWidth={1.9} className={styles.pausedIcon} aria-hidden="true" />
                <span>{t('composer.queuePausedBanner')}</span>
              </span>
              {onQueueResume && (
                <Button
                  variant="ghost"
                  size="sm"
                  iconLeft={<Play size={13} strokeWidth={1.9} />}
                  onClick={onQueueResume}
                >
                  {t('composer.queueResume')}
                </Button>
              )}
            </div>
            <div className={styles.separator} aria-hidden="true" />
          </>
        )}

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={queuedIds} strategy={verticalListSortingStrategy}>
            <div className={styles.rows}>
              {queuedInputs.map((item) => (
                <QueuedInputDockRow
                  key={item.id}
                  dockAnchor={dockAnchor}
                  item={item}
                  presentation={presentQueuedInput(item, t)}
                  canReorderList={canReorderList}
                  onSteer={onQueueSteer}
                  onRemove={onQueueRemove}
                  onEdit={onQueueEdit}
                  onSideChat={onQueueSideChat}
                  onSendNow={onQueueSendNow}
                  onKeyboardMove={moveQueuedInput}
                  editing={editingQueuedInputId === item.id}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      </div>
    </div>
  )
}

function FollowUpIcon(): JSX.Element {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 20 20"
      fill="none"
      className={styles.followUpIcon}
      aria-hidden="true"
    >
      <path
        d="M3.17 2.73c.36 0 .66.3.66.67v9.3c0 1 .81 1.8 1.81 1.8h9.59l-1.23-1.23a.66.66 0 0 1 0-.94.66.66 0 0 1 .94 0l2.2 2.19c.34.36.34.94 0 1.3l-2.2 2.2a.66.66 0 0 1-.94 0 .66.66 0 0 1 0-.94l1.23-1.25H5.64A3.13 3.13 0 0 1 2.5 12.7V3.4c0-.37.3-.67.67-.67Z"
        fill="currentColor"
      />
      <path
        d="M11.67 9.38c.36 0 .66.3.66.67 0 .36-.3.65-.66.65H7.42a.66.66 0 0 1-.67-.65c0-.37.3-.67.67-.67h4.25ZM14.25 5.09c.36 0 .67.3.67.66 0 .37-.31.67-.67.67H7.42a.66.66 0 0 1-.67-.67c0-.36.3-.66.67-.66h6.83Z"
        fill="currentColor"
      />
    </svg>
  )
}

function QueuedInputDockRow({
  dockAnchor,
  item,
  presentation,
  canReorderList,
  onSteer,
  onRemove,
  onEdit,
  onSideChat,
  onSendNow,
  onKeyboardMove,
  editing
}: {
  dockAnchor: string
  item: QueuedTurnInput
  presentation: QueuedPresentation
  canReorderList: boolean
  onSteer?: (id: string) => void
  onRemove?: (id: string) => void
  onEdit?: (id: string) => void
  onSideChat?: (id: string) => void
  onSendNow?: (id: string) => void
  onKeyboardMove?: (id: string, delta: -1 | 1) => void
  editing: boolean
}): JSX.Element {
  const t = useT()
  const isGuidancePending = item.status === 'guidancePending'
  const isLocalEcho = isOptimisticQueuedInput(item)
  const isReorderable = canReorderList && !isGuidancePending && !isLocalEcho
  const canEdit = (item.status === 'queued' || isGuidancePending) && !item.triggerKind && item.sentAsGoal !== true && Boolean(onEdit) && !isLocalEcho
    && !parseAsyncQuestionReply(item.displayText)

  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id: item.id, disabled: !isReorderable })

  const [menuPosition, setMenuPosition] = useState<ContextMenuPosition | null>(null)
  const { anchorRef, overlayRef, visible, scheduleOpen, scheduleClose, open, cancelClose } =
    useTransientOverlay<HTMLSpanElement, HTMLDivElement>({
      disabled: isDragging || !presentation.fullText,
      interactive: true,
      openDelayMs: PREVIEW_OPEN_DELAY_MS,
      closeDelayMs: PREVIEW_CLOSE_DELAY_MS
    })
  const labelAnchor = `--queue-label-${useId()}`

  function isPreviewable(label: HTMLSpanElement): boolean {
    return presentation.fullText !== presentation.singleLine || label.scrollWidth > label.clientWidth + 1
  }

  const menuEntries: ContextMenuEntry[] = []
  if (onSendNow) {
    menuEntries.push({
      label: t('composer.queueSendNow'),
      icon: <Send size={14} aria-hidden />,
      disabled: item.status !== 'queued' || isLocalEcho,
      onClick: () => { setMenuPosition(null); onSendNow(item.id) }
    })
  }
  if (onEdit) {
    menuEntries.push({
      label: t('composer.queueEdit'),
      icon: <Pencil size={14} aria-hidden />,
      disabled: !canEdit,
      onClick: () => { setMenuPosition(null); onEdit(item.id) }
    })
  }
  if (onSideChat) {
    menuEntries.push({
      label: t('composer.queueSideChat'),
      icon: <MessagesSquare size={14} aria-hidden />,
      disabled: item.status !== 'queued' || Boolean(item.triggerKind) || item.sentAsGoal === true || isLocalEcho,
      onClick: () => { setMenuPosition(null); onSideChat(item.id) }
    })
  }

  const rowDragStyle: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition
  }

  return (
    <div
      ref={setNodeRef}
      className={styles.row}
      data-pending={isLocalEcho ? 'true' : undefined}
      data-dragging={isDragging ? 'true' : undefined}
      style={rowDragStyle}
    >
      {isLocalEcho ? (
        <span className={styles.leadingSlot} aria-busy="true">
          <Spinner size={13} />
        </span>
      ) : isReorderable ? (
        <ActionTooltip label={t('composer.queueReorderAria')} placement="top">
          <button
            type="button"
            ref={setActivatorNodeRef}
            aria-label={t('composer.queueReorderAria')}
            className={styles.dragActivator}
            {...attributes}
            {...listeners}
            onKeyDown={(event) => {
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                onKeyboardMove?.(item.id, -1)
                return
              }
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                onKeyboardMove?.(item.id, 1)
              }
            }}
          >
            <GripVertical size={12} strokeWidth={1.9} className={styles.dragGrip} aria-hidden="true" />
            <FollowUpIcon />
          </button>
        </ActionTooltip>
      ) : (
        <span className={styles.leadingSlot} aria-hidden="true">
          <FollowUpIcon />
        </span>
      )}

      <div className={styles.content}>
        {presentation.images.length > 0 && (
          <QueuedImageThumbnails images={presentation.images} threadId={item.threadId} />
        )}
        <span
          ref={anchorRef}
          data-queued-input-text
          style={{ anchorName: labelAnchor }}
          className={styles.labelTrigger}
          onMouseEnter={(event) => { if (isPreviewable(event.currentTarget)) scheduleOpen() }}
          onMouseLeave={scheduleClose}
          onClick={(event) => { if (isPreviewable(event.currentTarget)) open() }}
        >
          {presentation.singleLine}
        </span>
      </div>

      <div className={styles.actions}>
        <ActionTooltip
          label={isGuidancePending ? t('composer.queueGuidancePending') : t('composer.queueGuide')}
          placement="top"
        >
          <Button
            variant="ghost"
            size="sm"
            iconLeft={<CornerDownRight size={13} strokeWidth={1.9} />}
            onClick={() => onSteer?.(item.id)}
            disabled={!onSteer || isLocalEcho}
            aria-pressed={isGuidancePending}
            aria-label={isGuidancePending ? t('composer.queueGuidancePending') : t('composer.queueGuide')}
          >
            <RunningShimmer active={isGuidancePending} className={styles.guideLabel}>
              {isGuidancePending ? t('composer.queueGuidancePending') : t('composer.queueGuide')}
            </RunningShimmer>
          </Button>
        </ActionTooltip>
        <IconButton
          icon={<Trash2 size={14} aria-hidden />}
          label={t('composer.queueRemove')}
          tooltipLabel={t('composer.queueRemove')}
          tooltipPlacement="top"
          size={24}
          radius={6}
          onClick={() => onRemove?.(item.id)}
          disabled={!onRemove || isLocalEcho}
        />
        {editing ? (
          <span className={styles.busySpinner} aria-busy>
            <Spinner size={14} testId={`queued-editing-${item.id}`} />
          </span>
        ) : (
          <MoreActionsButton
            label={t('composer.queueActions')}
            size={24}
            radius={6}
            iconSize={14}
            tooltipPlacement="top"
            open={menuPosition != null}
            disabled={menuEntries.length === 0}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              setMenuPosition({ x: rect.right - 200, y: rect.bottom + 4 })
            }}
          />
        )}
      </div>

      {visible && createPortal(
        <div
          ref={overlayRef}
          role="dialog"
          aria-label={t('composer.queuePreviewAria')}
          className={styles.previewPopover}
          style={{ positionAnchor: dockAnchor, '--queue-preview-label': labelAnchor } as CSSProperties}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          {presentation.fullText}
        </div>,
        document.body
      )}

      {menuPosition && (
        <ContextMenu position={menuPosition} onClose={() => setMenuPosition(null)} items={menuEntries} />
      )}
    </div>
  )
}

function presentQueuedInput(
  item: QueuedTurnInput,
  t: (key: string, vars?: Record<string, string | number>) => string
): QueuedPresentation {
  const parts = item.nativeInputParts ?? []
  const decoded = projectInputParts(parts)
  const replies = parseAsyncQuestionReply(item.displayText)

  const images: GalleryImage[] = []
  parts.forEach((part, index) => {
    if (part.type === 'image' && part.url) {
      images.push({ key: `img-${index}-${part.url.slice(0, 24)}`, src: part.url })
    } else if (part.type === 'localImage' && part.path) {
      images.push({ key: `local-${index}-${part.path}`, localPath: part.path, title: part.fileName })
    }
  })
  decoded.contexts.forEach((context, cIndex) => {
    if (context.kind !== 'pageReference' || !context.image) return
    const ctxImage = context.image
    if (ctxImage.dataUrl || ctxImage.tempPath) {
      images.push({
        key: `ctx-${cIndex}-${ctxImage.tempPath ?? 'inline'}`,
        src: ctxImage.dataUrl,
        localPath: ctxImage.dataUrl ? undefined : ctxImage.tempPath
      })
    }
  })

  const rawText = replies
    ? replies.map((reply) => reply.answer).join('\n\n').trim()
    : decoded.contexts.length
      ? decoded.parts.filter((part) => part.type === 'text').map((part) => part.text).join('').trim()
      : item.displayText?.trim() ?? ''

  if (rawText) {
    return {
      singleLine: rawText.replace(/\s+/g, ' ').trim(),
      fullText: rawText,
      images
    }
  }

  const files = parts.filter((part) => part.type === 'fileRef').length
  const imageCount = images.length || parts.filter((part) => part.type === 'image' || part.type === 'localImage').length
  const labels: string[] = []
  if (decoded.contexts.some((context) => context.kind === 'pastedText')) labels.push(t('composer.context.pastedText'))
  if (decoded.contexts.some((context) => context.kind !== 'pastedText')) labels.push(t('composer.context.comment'))
  if (files > 0) {
    labels.push(t(files === 1 ? 'composer.queueFileCountOne' : 'composer.queueFileCountMany', { count: files }))
  }
  if (imageCount > 0) {
    labels.push(t(imageCount === 1 ? 'composer.queueImageCountOne' : 'composer.queueImageCountMany', { count: imageCount }))
  }
  const fallback = labels.length > 0 ? labels.join(', ') : t('composer.queueFallbackLabel')
  return {
    singleLine: fallback,
    fullText: '',
    images
  }
}
