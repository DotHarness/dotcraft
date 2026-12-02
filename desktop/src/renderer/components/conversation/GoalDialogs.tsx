import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Target } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import type { ThreadGoal } from '../../types/thread'
import { Button } from '../ui/Button'
import { Textarea } from '../ui/Input'
import { ModalHeader } from '../ui/ModalHeader'
import styles from './GoalDialogs.module.css'

function useDialogEscape(visible: boolean, busy: boolean, onDismiss: () => void): void {
  useEffect(() => {
    if (!visible) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) onDismiss()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onDismiss, visible])
}

export interface GoalEditDialogProps {
  visible: boolean
  goal: ThreadGoal | null
  busy?: boolean
  onSave: (objective: string) => Promise<boolean> | boolean
  onDismiss: () => void
}

export function GoalEditDialog({
  visible,
  goal,
  busy = false,
  onSave,
  onDismiss
}: GoalEditDialogProps): JSX.Element | null {
  const t = useT()
  const [objective, setObjective] = useState('')
  const inputRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    if (!visible) return
    setObjective(goal?.objective ?? '')
    window.setTimeout(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }, 0)
  }, [goal, visible])

  useDialogEscape(visible, busy, onDismiss)

  if (!visible) return null

  const trimmed = objective.trim()
  const unchanged = goal != null && trimmed === goal.objective.trim()
  const canSubmit = trimmed.length > 0 && !unchanged && !busy

  const handleSubmit = async (): Promise<void> => {
    if (!canSubmit) return
    const ok = await onSave(trimmed)
    if (ok) onDismiss()
  }

  return createPortal(
    <div
      className="dc-modal-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onDismiss()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="goal-edit-title"
        className={`dc-modal ${styles.editModal}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <form
          className="dc-modal__form"
          onSubmit={(event) => {
            event.preventDefault()
            void handleSubmit()
          }}
        >
          <div className="dc-modal__inset">
            <ModalHeader
              icon={<Target size={18} aria-hidden />}
              title={goal ? t('goal.edit.title') : t('goal.action.set')}
              titleId="goal-edit-title"
              onClose={() => { if (!busy) onDismiss() }}
              closeLabel={t('goal.action.dismiss')}
            />
          </div>
          <div className="dc-modal__body">
            <Textarea
              ref={inputRef}
              frameless
              value={objective}
              disabled={busy}
              onChange={(event) => setObjective(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                  void handleSubmit()
                }
              }}
              placeholder={t('goal.objective.placeholder')}
              rows={4}
              aria-label={t('goal.panel.title')}
              className={styles.textarea}
            />
          </div>
          <div className={`dc-modal__inset dc-modal__footer ${styles.footer}`}>
            <Button type="button" variant="secondary" disabled={busy} onClick={onDismiss}>
              {t('goal.action.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={!canSubmit}>
              {goal ? t('goal.edit.save') : t('goal.action.set')}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}

export interface GoalReplaceConfirmDialogProps {
  visible: boolean
  nextObjective: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function GoalReplaceConfirmDialog({
  visible,
  nextObjective,
  busy = false,
  onConfirm,
  onCancel
}: GoalReplaceConfirmDialogProps): JSX.Element | null {
  const t = useT()
  useDialogEscape(visible, busy, onCancel)

  if (!visible) return null

  return createPortal(
    <div
      className="dc-modal-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="goal-replace-title"
        className={`dc-modal ${styles.compactModal}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <form
          className="dc-modal__form"
          onSubmit={(event) => {
            event.preventDefault()
            onConfirm()
          }}
        >
          <div className="dc-modal__inset">
            <ModalHeader
              icon={<Target size={18} aria-hidden />}
              title={t('goal.replaceConfirm.title')}
              titleId="goal-replace-title"
              onClose={() => { if (!busy) onCancel() }}
              closeLabel={t('goal.action.dismiss')}
            />
            <p className={styles.subtitle}>{t('goal.replaceConfirm.subtitle')}</p>
          </div>
          <div className="dc-modal__body">
            <div className={styles.previewCard}>{nextObjective}</div>
          </div>
          <div className={`dc-modal__inset dc-modal__footer ${styles.footer}`}>
            <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
              {t('goal.action.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {t('goal.replaceConfirm.confirm')}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}

export interface GoalResumeConfirmDialogProps {
  visible: boolean
  goal: ThreadGoal | null
  busy?: boolean
  onResume: () => void
  onDismiss: () => void
}

export function GoalResumeConfirmDialog({
  visible,
  goal,
  busy = false,
  onResume,
  onDismiss
}: GoalResumeConfirmDialogProps): JSX.Element | null {
  const t = useT()
  useDialogEscape(visible, busy, onDismiss)

  if (!visible || !goal) return null

  const isPaused = goal.status === 'paused'

  return createPortal(
    <div
      className="dc-modal-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onDismiss()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="goal-resume-title"
        className={`dc-modal ${styles.compactModal}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <form
          className="dc-modal__form"
          onSubmit={(event) => {
            event.preventDefault()
            onResume()
          }}
        >
          <div className="dc-modal__inset">
            <ModalHeader
              icon={<Target size={18} aria-hidden />}
              title={t(isPaused ? 'goal.resumeConfirm.title' : 'goal.resumeConfirm.resumableTitle')}
              titleId="goal-resume-title"
              onClose={() => { if (!busy) onDismiss() }}
              closeLabel={t('goal.action.dismiss')}
            />
            <p className={styles.subtitle}>{t('goal.resumeConfirm.subtitle')}</p>
          </div>
          <div className="dc-modal__body">
            <div className={styles.previewCard}>{goal.objective}</div>
          </div>
          <div className={`dc-modal__inset dc-modal__footer ${styles.footer}`}>
            <Button type="button" variant="secondary" disabled={busy} onClick={onDismiss}>
              {t(isPaused ? 'goal.resumeConfirm.keepPaused' : 'goal.resumeConfirm.notNow')}
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {t('goal.resumeConfirm.resume')}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}
