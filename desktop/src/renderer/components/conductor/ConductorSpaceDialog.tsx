import { useId, useRef, useState, type JSX } from 'react'
import { CONDUCTOR_SPACE_NAME_LIMIT } from '../../../shared/ownedThreads'
import type { ProjectAppearance } from '../../../shared/projectAppearance'
import { useT } from '../../contexts/LocaleContext'
import { ProjectAppearanceButton } from '../projects/ProjectAppearanceButton'
import { useImportDialogFocus } from '../settings/panels/useImportDialogFocus'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { ModalDialog, ModalFooter } from '../ui/ModalDialog'
import { ModalHeader } from '../ui/ModalHeader'
import { ConductorIcon } from './ConductorIcon'
import { createConductorSpace } from './conductorThread'
import styles from './ConductorSpaceDialog.module.css'

export function ConductorSpaceDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const t = useT()
  const titleId = useId()
  const nameId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [name, setName] = useState('')
  const [appearance, setAppearance] = useState<ProjectAppearance | null>(null)
  const [busy, setBusy] = useState(false)

  useImportDialogFocus(dialogRef, onClose, busy)

  const ready = name.trim().length > 0

  async function submit(): Promise<void> {
    if (!ready || busy) return
    setBusy(true)
    const created = await createConductorSpace(name.trim(), appearance ?? undefined)
    if (created) onClose()
    else setBusy(false)
  }

  return (
    <ModalDialog
      ref={dialogRef}
      titleId={titleId}
      width={400}
      onDismiss={busy ? undefined : onClose}
      onSubmit={() => void submit()}
      bodyClassName={styles.body}
      header={(
        <ModalHeader
          icon={<ConductorIcon size={18} strokeWidth={2} aria-hidden />}
          title={t('conductor.space.newTitle')}
          titleId={titleId}
          description={t('conductor.space.description')}
          onClose={busy ? undefined : onClose}
        />
      )}
      footer={(
        <ModalFooter>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!ready} data-testid="conductor-space-submit">
            {t('conductor.space.create')}
          </Button>
        </ModalFooter>
      )}
    >
      <div className={styles.field}>
        <label htmlFor={nameId} className={styles.label}>{t('conductor.space.name')}</label>
        <div className={`dc-input-with-action ${styles.nameField}`} data-disabled={busy ? '' : undefined}>
          <ProjectAppearanceButton
            appearance={appearance}
            projectName={name.trim()}
            disabled={busy}
            fallback={<ConductorIcon size={16} strokeWidth={2} aria-hidden />}
            onChange={setAppearance}
          />
          <Input
            id={nameId}
            bare
            className="dc-input-with-action__input"
            value={name}
            autoFocus
            maxLength={CONDUCTOR_SPACE_NAME_LIMIT}
            placeholder={t('conductor.space.namePlaceholder')}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
            data-testid="conductor-space-name"
          />
        </div>
      </div>
    </ModalDialog>
  )
}
