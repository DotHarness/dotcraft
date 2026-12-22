import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { AvatarOutfitProvider } from '@dotcraft/avatar/react'
import { CONDUCTOR_GUIDE_MIN_PROJECTS, countRecentlyOpenedProjects } from '../../../shared/featureGuides'
import { useT } from '../../contexts/LocaleContext'
import { CONDUCTOR_OUTFIT } from '../conductor/conductorOutfit'
import { useConductor } from '../conductor/conductorThread'
import { DesktopPluginPersonalMascot } from '../desktopPlugins/DesktopPluginPersonalMascot'
import { useConnectionStore } from '../../stores/connectionStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { enterSpace } from '../../stores/spaceStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { FeatureGuideCoachmark, FeatureGuideMedia } from './FeatureGuide'
import styles from './FeatureGuide.module.css'
import { useSidebarGuide } from './useSidebarGuide'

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
  const visible = useSidebarGuide(GUIDE_ID, ready, !opened)

  useEffect(() => {
    if (opened) useFeatureGuideStore.getState().settle(GUIDE_ID)
  }, [opened])

  if (!visible) return null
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
