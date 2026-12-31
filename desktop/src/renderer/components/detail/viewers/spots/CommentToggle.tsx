import { useCallback, useState, type KeyboardEvent } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { useT } from '../../../../contexts/LocaleContext'
import type { ImageComments } from '../../../conversation/imagePreview/useImageComments'
import pill from '../../../ui/HeaderPill.module.css'
import styles from './spots.module.css'

interface CommentMode {
  active: boolean
  toggle: () => Promise<void>
  leave: () => void
  onKeyDown: (event: KeyboardEvent) => void
}

export function useCommentMode({ available, path, prepare }: ImageComments): CommentMode {
  const [on, setOn] = useState(false)
  const active = on && available && path !== undefined
  const leave = useCallback(() => setOn(false), [])
  return {
    active,
    toggle: async () => {
      if (active) setOn(false)
      else if (await prepare()) setOn(true)
    },
    leave,
    onKeyDown: (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !active) return
      event.preventDefault()
      event.stopPropagation()
      leave()
    }
  }
}

export function CommentToggle({ mode, disabled }: { mode: CommentMode; disabled: boolean }): JSX.Element {
  const t = useT()
  return (
    <button
      type="button"
      className={`${pill.pill} ${styles.toggle}`}
      aria-pressed={mode.active}
      disabled={disabled}
      onClick={() => { void mode.toggle() }}
    >
      <MessageSquarePlus size={16} aria-hidden />
      {t('lineComment.comment')}
    </button>
  )
}
