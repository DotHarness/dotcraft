import type { JSX } from 'react'
import { X } from 'lucide-react'
import type { BrowserFamily } from '../../../shared/chromeSetup'
import { useT } from '../../contexts/LocaleContext'
import { BROWSER_LOGO_URLS } from '../ui/browserLogos'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import styles from './BrowserExtensionCard.module.css'

export function BrowserExtensionCard({ family, title, description, className, busy = false, onInstall, onDismiss }: {
  family: BrowserFamily
  title: string
  description: string
  className?: string
  busy?: boolean
  onInstall: () => void
  onDismiss: () => void
}): JSX.Element {
  const t = useT()
  return (
    <div className={className ? `${styles.card} ${className}` : styles.card} role="group" aria-label={title}>
      <img className={styles.logo} src={BROWSER_LOGO_URLS[family]} alt="" />
      <div className={styles.text}>
        <p className={styles.title}>{title}</p>
        <p className={styles.description}>{description}</p>
      </div>
      <div className={styles.actions}>
        <Button variant="secondary" size="sm" disabled={busy} onClick={onInstall}>{t('browserExtensionSuggestion.install')}</Button>
        <IconButton icon={<X size={14} aria-hidden />} label={t('common.close')} size={24} radius={6} onClick={onDismiss} />
      </div>
    </div>
  )
}
