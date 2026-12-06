import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { AvatarOutfitProvider } from '@dotcraft/avatar/react'
import { CONDUCTOR_GUIDE_MIN_PROJECTS, countRecentlyOpenedProjects } from '../../../shared/featureGuides'
import { useT } from '../../contexts/LocaleContext'
import { CONDUCTOR_OUTFIT } from '../conductor/conductorOutfit'
import { useConductor } from '../conductor/conductorThread'
import { DesktopPluginPersonalMascot } from '../desktopPlugins/DesktopPluginPersonalMascot'
import { useConnectionStore } from '../../stores/connectionStore'
import { useConversationStore } from '../../stores/conversationStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { enterSpace } from '../../stores/spaceStore'
import { useTransientOverlayStore } from '../../stores/transientOverlayStore'
import { useUIStore } from '../../stores/uiStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { FeatureGuideCoachmark, FeatureGuideMedia } from './FeatureGuide'
import styles from './FeatureGuide.module.css'

const GUIDE_ID = 'conductor'

// A project switch arms the check, which runs once the new workspace has settled.
function useConductorGuideReady(): boolean {
  const foreground = useWorkspaceProjectsStore((state) => state.foregroundWorkspacePath)
  const recentProjects = useWorkspaceProjectsStore((state) => countRecentlyOpenedProjects(
    state.projects.filter((project) => project.kind === 'local').map((project) => project.lastOpenedAt),
    Date.now()
  ))
  const connected = useConnectionStore((state) => state.status === 'connected')
  const previous = useRef('')
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    if (previous.current !== '' && foreground !== '' && foreground !== previous.current) setArmed(true)
    if (foreground) previous.current = foreground
  }, [foreground])

  return armed && connected && recentProjects >= CONDUCTOR_GUIDE_MIN_PROJECTS
}

export function ConductorGuideCard({ onPrimary, onClose, style, className }: {
  onPrimary: () => void
  onClose: () => void
  style?: CSSProperties
  className?: string
}): JSX.Element {
  const t = useT()
  return (
    <FeatureGuideCoachmark
      className={className}
      style={style}
      media={(
        <FeatureGuideMedia focus="90% 60%" height={168}>
          <div className={styles.spaceMedia} inert>
            <AvatarOutfitProvider {...CONDUCTOR_OUTFIT}>
              <DesktopPluginPersonalMascot size={120} />
            </AvatarOutfitProvider>
          </div>
        </FeatureGuideMedia>
      )}
      title={t('featureGuides.conductor.title')}
      body={t('featureGuides.conductor.body')}
      primaryLabel={t('featureGuides.conductor.action')}
      onPrimary={onPrimary}
      onClose={onClose}
    />
  )
}

export function ConductorFeatureGuide({ anchorName }: { anchorName: string }): JSX.Element | null {
  const ready = useConductorGuideReady()
  const opened = useConductor() !== null
  const enabled = useFeatureGuideStore((state) => state.settings?.enabled === true)
  const active = useFeatureGuideStore((state) => state.active)
  const idle = useConversationStore((state) => state.turnStatus === 'idle')
  const sidebarAvailable = useUIStore((state) => !state.sidebarCollapsed && !state.settingsOpen)
  const overlayOpen = useTransientOverlayStore((state) => state.topDepth > 0)
  const eligible = enabled && idle && sidebarAvailable && !overlayOpen && !opened && (active === GUIDE_ID || (active === null && ready))

  useEffect(() => {
    if (opened) useFeatureGuideStore.getState().settle(GUIDE_ID)
  }, [opened])

  useEffect(() => {
    if (!eligible) return
    const closeIfActive = (): void => {
      const state = useFeatureGuideStore.getState()
      if (state.active === GUIDE_ID) state.close(GUIDE_ID, false)
    }
    const sync = (): void => {
      if (document.hidden) closeIfActive()
      else useFeatureGuideStore.getState().request(GUIDE_ID)
    }
    let mounted = true
    queueMicrotask(() => { if (mounted) sync() })
    document.addEventListener('visibilitychange', sync)
    return () => {
      mounted = false
      document.removeEventListener('visibilitychange', sync)
      closeIfActive()
    }
  }, [eligible])

  if (!eligible || active !== GUIDE_ID) return null
  const close = (acted: boolean): void => useFeatureGuideStore.getState().close(GUIDE_ID, acted)
  return createPortal(
    <ConductorGuideCard
      className={styles.anchoredSpace}
      style={{ positionAnchor: anchorName }}
      onPrimary={() => { close(true); enterSpace() }}
      onClose={() => close(false)}
    />,
    document.body
  )
}
