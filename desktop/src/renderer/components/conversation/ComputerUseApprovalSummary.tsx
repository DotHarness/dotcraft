import { useEffect, useState, type JSX } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { DesktopAppMark } from '../ui/DesktopAppMark'
import styles from './ComputerUseApprovalSummary.module.css'

export function acknowledgeComputerUseNotice(): void {
  void window.api.settings.set({ computerUseNoticeSeen: true }).catch(() => {})
}

export function ComputerUseApprovalSummary({ appId, appName }: { appId: string; appName: string }): JSX.Element {
  const t = useT()
  const [firstUse, setFirstUse] = useState(false)
  useEffect(() => {
    let current = true
    void window.api.settings.get()
      .then((settings) => { if (current) setFirstUse(settings.computerUseNoticeSeen !== true) })
      .catch(() => {})
    return () => { current = false }
  }, [])

  return (
    <div className={styles.summary}>
      <div className={styles.app}>
        <DesktopAppMark appId={appId} size={32} />
        <div className={styles.text}>
          <div className={styles.question}>{t('approval.question.computerUse', { app: appName })}</div>
          {appId !== appName && <div className={styles.identity}>{appId}</div>}
        </div>
      </div>
      {firstUse && <p className={styles.notice}>{t('approval.computerUse.notice')}</p>}
    </div>
  )
}
