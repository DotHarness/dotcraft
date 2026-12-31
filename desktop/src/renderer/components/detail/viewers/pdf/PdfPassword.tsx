import { useId, useRef, type FormEvent } from 'react'
import { LockKeyhole } from 'lucide-react'
import { useT } from '../../../../contexts/LocaleContext'
import { Button } from '../../../ui/Button'
import { Input } from '../../../ui/Input'
import type { PdfLock } from './pdfDocument'
import styles from './PdfPassword.module.css'

export function PdfPassword({ lock }: { lock: PdfLock }): JSX.Element {
  const t = useT()
  const field = useRef<HTMLInputElement>(null)
  const fieldId = useId()
  const errorId = useId()
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const password = field.current!.value
    field.current!.value = ''
    lock.unlock(password)
  }
  return (
    <form className={styles.form} onSubmit={submit}>
      <LockKeyhole size={24} strokeWidth={1.5} aria-hidden />
      <h2 className={styles.title}>{t('viewer.pdf.lockedTitle')}</h2>
      <label htmlFor={fieldId} className={styles.label}>{t('viewer.pdf.passwordLabel')}</label>
      <Input
        ref={field}
        id={fieldId}
        className={styles.field}
        type="password"
        autoComplete="off"
        autoFocus
        required
        placeholder={t('viewer.pdf.password')}
        invalid={lock.incorrect}
        aria-describedby={lock.incorrect ? errorId : undefined}
      />
      {lock.incorrect && <span id={errorId} role="alert" className={styles.error}>{t('viewer.pdf.incorrectPassword')}</span>}
      <Button type="submit" variant="primary">{t('viewer.pdf.unlock')}</Button>
    </form>
  )
}
