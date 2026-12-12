import { useEffect, useRef, useState, type JSX } from 'react'
import { Infinity as InfinityIcon } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import type { ModelCatalogItem } from '../../stores/modelCatalogStore'
import {
  MentionPopoverSurface,
  MentionRowIcon,
  MentionSectionHeader,
  mentionEmptyStyle,
  mentionRowDescStyle,
  mentionRowNameStyle,
  mentionRowStyle
} from './mentionPopoverUi'

interface PersistentModelPickerPopoverProps {
  visible: boolean
  models: readonly ModelCatalogItem[]
  onPick: (modelId: string) => void
  onDismiss: () => void
}

export function PersistentModelPickerPopover({
  visible,
  models,
  onPick,
  onDismiss
}: PersistentModelPickerPopoverProps): JSX.Element | null {
  const t = useT()
  const popupRef = useRef<HTMLDivElement | null>(null)
  const [highlight, setHighlight] = useState(0)

  useEffect(() => {
    if (visible) setHighlight(0)
  }, [visible, models.length])

  useEffect(() => {
    if (!visible) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onDismiss()
        return
      }
      if (models.length === 0) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopPropagation()
        setHighlight((prev) => (prev + 1) % models.length)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        setHighlight((prev) => (prev - 1 + models.length) % models.length)
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        onPick(models[highlight].id)
      }
    }
    const onMouseDown = (event: MouseEvent): void => {
      if (popupRef.current && !popupRef.current.contains(event.target as Node)) onDismiss()
    }
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('mousedown', onMouseDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('mousedown', onMouseDown, true)
    }
  }, [highlight, models, onDismiss, onPick, visible])

  if (!visible) return null

  return (
    <MentionPopoverSurface
      popupRef={popupRef}
      open={visible}
      role="listbox"
      ariaLabel={t('composer.persistentPicker.title')}
      maxHeight={260}
    >
      <MentionSectionHeader label={t('composer.persistentPicker.title')} />
      {models.length === 0 ? (
        <div style={mentionEmptyStyle}>{t('composer.persistentPicker.empty')}</div>
      ) : (
        models.map((model, index) => {
          const active = index === highlight
          const title = model.displayName ?? model.id
          return (
            <button
              key={model.id}
              type="button"
              role="option"
              aria-selected={active}
              style={mentionRowStyle(active)}
              onMouseEnter={() => setHighlight(index)}
              onMouseDown={(event) => {
                event.preventDefault()
                onPick(model.id)
              }}
            >
              <MentionRowIcon tint="var(--model-picker-persistent-text)">
                <InfinityIcon size={15} strokeWidth={2.1} aria-hidden />
              </MentionRowIcon>
              <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, textAlign: 'left' }}>
                <span style={mentionRowNameStyle}>{title}</span>
                {model.displayName && model.displayName !== model.id && (
                  <span style={mentionRowDescStyle}>{model.id}</span>
                )}
              </span>
            </button>
          )
        })
      )}
    </MentionPopoverSurface>
  )
}
