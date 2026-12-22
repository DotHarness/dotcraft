import { useEffect, useId, useState } from 'react'
import { RELEASE_SPOTLIGHT, type ReleaseFeature } from '../../../shared/featureGuides'
import { releaseNotesUrl } from '../../../shared/appUpdate'
import { parseDotCraftVersion } from '../../../shared/sshMachineRemote'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useTransientOverlayStore } from '../../stores/transientOverlayStore'
import { useUIStore } from '../../stores/uiStore'
import { useDocumentThemeMode } from '../../utils/theme'
import { Button } from '../ui/Button'
import { ModalDialog } from '../ui/ModalDialog'
import { MediaCloseButton, useEscape } from './FeatureGuide'
import { RELEASE_FEATURES } from './releaseFeatures'
import fieldDark from '../../assets/featureGuides/field-dark.webp'
import fieldLight from '../../assets/featureGuides/field-light.webp'
import styles from './FeatureGuide.module.css'

function useAppVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    let disposed = false
    void window.api.updates.getState()
      .then((state) => { if (!disposed) setVersion(state.currentVersion) })
      .catch(() => {})
    return () => { disposed = true }
  }, [])
  return version
}

export function WhatsNewFeatureGuide({ revealed }: { revealed: boolean }): JSX.Element | null {
  const version = useAppVersion()
  const enabled = useFeatureGuideStore((state) => state.settings?.enabled === true)
  const active = useFeatureGuideStore((state) => state.active === 'release')
  const idle = useConversationStore((state) => state.turnStatus === 'idle')
  const settingsOpen = useUIStore((state) => state.settingsOpen)
  const overlayOpen = useTransientOverlayStore((state) => state.topDepth > 0)
  const eligible = revealed && version !== null && enabled && idle && !settingsOpen && !overlayOpen

  useEffect(() => window.api.window.onOpenWhatsNew(() => {
    useFeatureGuideStore.getState().openRelease()
  }), [])

  useEffect(() => {
    if (!eligible) return
    const sync = (): void => { useFeatureGuideStore.getState().requestRelease(version) }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [eligible, version])

  if (!revealed || !active) return null
  const close = (): void => useFeatureGuideStore.getState().closeRelease()
  const { feature } = RELEASE_SPOTLIGHT
  return <WhatsNewDialog feature={feature} version={version} onTry={() => { close(); RELEASE_FEATURES[feature].open() }} onClose={close} />
}

export function WhatsNewDialog({ feature, version, onTry, onClose }: {
  feature: ReleaseFeature
  version: string | null
  onTry: () => void
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const titleId = useId()
  const theme = useDocumentThemeMode()
  const { titleKey, pointKey, bodyKey, icon, Scene } = RELEASE_FEATURES[feature]
  const releaseVersion = version && parseDotCraftVersion(version) ? version : RELEASE_SPOTLIGHT.version
  useEscape(onClose)
  return (
    <ModalDialog titleId={titleId} onDismiss={onClose} className={styles.release} bodyClassName={styles.releaseBody}>
      <div className={styles.releaseText}>
        <span className={styles.releaseBadge}>{t('featureGuides.whatsNew.badge')}</span>
        <h2 id={titleId} className={styles.releaseTitle}>{t(titleKey)}</h2>
        <div className={styles.releasePoint}>
          <span className={styles.pointIcon} aria-hidden>{icon}</span>
          <span className={styles.releasePointText}>
            <strong>{t(pointKey)}</strong>
            <span>{t(bodyKey)}</span>
          </span>
        </div>
        <p className={styles.releaseNote}>{t('featureGuides.whatsNew.note')}</p>
        <div className={styles.releaseActions}>
          <Button variant="primary" onClick={onTry}>{t('featureGuides.whatsNew.tryIt')}</Button>
          <Button variant="ghost" onClick={() => { void window.api.shell.openExternal(releaseNotesUrl(releaseVersion)) }}>
            {t('featureGuides.whatsNew.releaseNotes')}
          </Button>
        </div>
      </div>
      <div className={styles.releaseMedia} aria-hidden style={{ backgroundImage: `url(${theme === 'dark' ? fieldDark : fieldLight})` }}>
        <Scene />
        <MediaCloseButton onClose={onClose} />
      </div>
    </ModalDialog>
  )
}
