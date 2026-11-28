import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core'
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Circle, CircleCheck, GripVertical } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import type { AddTabMenuAction } from '../../../shared/addTabMenu'
import type { AddTabItem } from './addTabItems'
import styles from './DetailPanelLauncher.module.css'

interface NewTabCustomizeGridProps {
  items: AddTabItem[]
  pinned: ReadonlySet<AddTabMenuAction>
  onToggle: (action: AddTabMenuAction) => void
  onReorder: (order: AddTabMenuAction[]) => void
}

export function NewTabCustomizeGrid({ items, pinned, onToggle, onReorder }: NewTabCustomizeGridProps): JSX.Element {
  const ids = items.map((item) => item.action)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  const handleDragEnd = ({ active, over }: DragEndEvent): void => {
    if (!over || active.id === over.id) return
    const from = ids.indexOf(active.id as AddTabMenuAction)
    const to = ids.indexOf(over.id as AddTabMenuAction)
    if (from >= 0 && to >= 0) onReorder(arrayMove(ids, from, to))
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <ul className={styles.tiles}>
          {items.map((item) => (
            <CustomizeTile key={item.action} item={item} checked={pinned.has(item.action)} onToggle={onToggle} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

function CustomizeTile({ item, checked, onToggle }: {
  item: AddTabItem
  checked: boolean
  onToggle: (action: AddTabMenuAction) => void
}): JSX.Element {
  const t = useT()
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.action })
  const Mark = checked ? CircleCheck : Circle
  return (
    <li
      ref={setNodeRef}
      className={styles.tileItem}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={item.label}
        className={styles.tile}
        onClick={() => onToggle(item.action)}
      >
        <span className={styles.tileIcon} data-checked={checked || undefined}><Mark size={16} aria-hidden /></span>
        <span className={styles.tileLabel}>{item.label}</span>
      </button>
      <button
        type="button"
        ref={setActivatorNodeRef}
        className={styles.tileHandle}
        aria-label={t('detailPanel.newTabMove', { tab: item.label })}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={14} aria-hidden />
      </button>
    </li>
  )
}
