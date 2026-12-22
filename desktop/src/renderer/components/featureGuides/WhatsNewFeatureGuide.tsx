import { useEffect, useId, useRef, useState } from 'react'
import { Waypoints } from 'lucide-react'
import { AppearanceAvatar, AvatarOutfitProvider } from '@dotcraft/avatar/react'
import { RELEASE_SPOTLIGHT } from '../../../shared/featureGuides'
import { releaseNotesUrl } from '../../../shared/appUpdate'
import { parseDotCraftVersion } from '../../../shared/sshMachineRemote'
import { useT } from '../../contexts/LocaleContext'
import { usePetStore } from '../../pet/petStore'
import { useConversationStore } from '../../stores/conversationStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { enterSpace } from '../../stores/spaceStore'
import { useTransientOverlayStore } from '../../stores/transientOverlayStore'
import { useUIStore } from '../../stores/uiStore'
import { useDocumentThemeMode } from '../../utils/theme'
import { CONDUCTOR_OUTFIT } from '../conductor/conductorOutfit'
import { Button } from '../ui/Button'
import { ModalDialog } from '../ui/ModalDialog'
import { FeatureGuideCapture, MediaCloseButton, useEscape } from './FeatureGuide'
import fieldDark from '../../assets/featureGuides/field-dark.webp'
import fieldLight from '../../assets/featureGuides/field-light.webp'
import conductorDark1x from '../../assets/featureGuides/whats-new-conductor-dark@1x.webp'
import conductorDark125x from '../../assets/featureGuides/whats-new-conductor-dark@1.25x.webp'
import conductorDark15x from '../../assets/featureGuides/whats-new-conductor-dark@1.5x.webp'
import conductorDark2x from '../../assets/featureGuides/whats-new-conductor-dark@2x.webp'
import conductorLight1x from '../../assets/featureGuides/whats-new-conductor-light@1x.webp'
import conductorLight125x from '../../assets/featureGuides/whats-new-conductor-light@1.25x.webp'
import conductorLight15x from '../../assets/featureGuides/whats-new-conductor-light@1.5x.webp'
import conductorLight2x from '../../assets/featureGuides/whats-new-conductor-light@2x.webp'
import styles from './FeatureGuide.module.css'

const CONDUCTOR_CAPTURE = { light: conductorLight1x, dark: conductorDark1x }
const CONDUCTOR_CAPTURE_SRCSET = {
  light: `${conductorLight1x} 1x, ${conductorLight125x} 1.25x, ${conductorLight15x} 1.5x, ${conductorLight2x} 2x`,
  dark: `${conductorDark1x} 1x, ${conductorDark125x} 1.25x, ${conductorDark15x} 1.5x, ${conductorDark2x} 2x`
}
// The mascot's conduct story holds its fermata here: baton raised, the clef above it.
const FERMATA_MS = 16480
// The Composer mascot's place in the capture, where the live mascot is mounted.
const COMPOSER_MASCOT = { left: 344, top: 357, size: 44 }

function ConductingMascot(): JSX.Element {
  const frame = useRef<HTMLDivElement>(null)
  const appearance = usePetStore((state) => state.appearance)
  useEffect(() => {
    let raf = 0
    let attempts = 0
    const freeze = (): void => {
      const story = frame.current?.getAnimations({ subtree: true }).filter((animation) => animation.id === 'dca-work-story') ?? []
      if (story.length === 0) {
        if (++attempts < 120) raf = requestAnimationFrame(freeze)
        return
      }
      for (const animation of story) {
        animation.currentTime = FERMATA_MS
        animation.pause()
      }
    }
    raf = requestAnimationFrame(freeze)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div ref={frame} className={styles.releaseMascot} style={{ left: COMPOSER_MASCOT.left, top: COMPOSER_MASCOT.top }} inert>
      <AvatarOutfitProvider {...CONDUCTOR_OUTFIT}>
        <AppearanceAvatar appearance={appearance} size={COMPOSER_MASCOT.size} state="working" expression="operator" motion="system" />
      </AvatarOutfitProvider>
    </div>
  )
}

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

  return revealed && active ? <WhatsNewDialog version={version} /> : null
}

function WhatsNewDialog({ version }: { version: string | null }): JSX.Element {
  const t = useT()
  const titleId = useId()
  const theme = useDocumentThemeMode()
  const close = (): void => useFeatureGuideStore.getState().closeRelease()
  const releaseVersion = version && parseDotCraftVersion(version) ? version : RELEASE_SPOTLIGHT.version
  useEscape(close)
  return (
    <ModalDialog titleId={titleId} onDismiss={close} className={styles.release} bodyClassName={styles.releaseBody}>
      <div className={styles.releaseText}>
        <span className={styles.releaseBadge}>{t('featureGuides.whatsNew.badge')}</span>
        <h2 id={titleId} className={styles.releaseTitle}>{t('featureGuides.conductor.action')}</h2>
        <div className={styles.releasePoint}>
          <span className={styles.pointIcon} aria-hidden><Waypoints size={18} strokeWidth={1.8} /></span>
          <span className={styles.releasePointText}>
            <strong>{t('featureGuides.conductor.title')}</strong>
            <span>{t('featureGuides.conductor.body')}</span>
          </span>
        </div>
        <p className={styles.releaseNote}>{t('featureGuides.whatsNew.note')}</p>
        <div className={styles.releaseActions}>
          <Button variant="primary" onClick={() => { close(); enterSpace() }}>{t('featureGuides.whatsNew.tryIt')}</Button>
          <Button variant="ghost" onClick={() => { void window.api.shell.openExternal(releaseNotesUrl(releaseVersion)) }}>
            {t('featureGuides.whatsNew.releaseNotes')}
          </Button>
        </div>
      </div>
      <div className={styles.releaseMedia} aria-hidden style={{ backgroundImage: `url(${theme === 'dark' ? fieldDark : fieldLight})` }}>
        <div className={styles.releaseScene}>
          <FeatureGuideCapture source={CONDUCTOR_CAPTURE} srcSet={CONDUCTOR_CAPTURE_SRCSET} style={{ left: 0, top: 0, width: '100%' }} />
          <div className={styles.releaseStage}>
            <ConductingMascot />
          </div>
        </div>
        <MediaCloseButton onClose={close} />
      </div>
    </ModalDialog>
  )
}
