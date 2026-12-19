import { useEffect, type CSSProperties, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { Pause, Plus } from 'lucide-react'
import { isAllProjectsConductor } from '../../../shared/ownedThreads'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useOwnedChannelStore } from '../../stores/ownedChannelStore'
import { useTransientOverlayStore } from '../../stores/transientOverlayStore'
import { useConductor, useConductors } from '../conductor/conductorThread'
import { openNewSpace } from '../conductor/spaceDialogs'
import { FeatureGuideCoachmark, FeatureGuideMedia } from './FeatureGuide'
import styles from './FeatureGuide.module.css'

const GUIDE_ID = 'spaces'

export function SpacesGuideCard({ onPrimary, onClose, className, style }: {
  onPrimary: () => void
  onClose: () => void
  className?: string
  style?: CSSProperties
}): JSX.Element {
  const t = useT()
  return (
    <FeatureGuideCoachmark
      className={className}
      style={style}
      media={(
        <FeatureGuideMedia height={128}>
          <div className={styles.modelStage} inert>
            <div className={styles.menuSample}>
              <span className={styles.menuSampleActive}><Plus size={14} aria-hidden />{t('conductor.space.new')}</span>
              <hr />
              <span><Pause size={14} aria-hidden />{t('conductor.pause')}</span>
            </div>
          </div>
        </FeatureGuideMedia>
      )}
      title={t('featureGuides.spaces.title')}
      body={t('featureGuides.spaces.body')}
      primaryLabel={t('conductor.space.new')}
      onPrimary={onPrimary}
      onClose={onClose}
    />
  )
}

export function SpacesFeatureGuide({ threadId, anchorName }: { threadId: string; anchorName: string }): JSX.Element | null {
  const conductor = useConductor()
  const hasSpaces = useConductors().some((record) => !isAllProjectsConductor(record))
  const onConductor = conductor?.threadId === threadId && !conductor.paused
  const greeted = useOwnedChannelStore((state) => (state.byThreadId[threadId]?.messages.length ?? 0) > 0)
  const enabled = useFeatureGuideStore((state) => state.settings?.enabled === true && !state.settings.guides[GUIDE_ID]?.settled)
  const active = useFeatureGuideStore((state) => state.active)
  const idle = useConversationStore((state) => state.turnStatus === 'idle')
  const overlayOpen = useTransientOverlayStore((state) => state.topDepth > 0)
  const eligible = enabled && onConductor && greeted && idle && !overlayOpen && !hasSpaces

  useEffect(() => {
    if (hasSpaces) useFeatureGuideStore.getState().settle(GUIDE_ID)
  }, [hasSpaces])

  useEffect(() => {
    if (!eligible) return
    useFeatureGuideStore.getState().request(GUIDE_ID)
    return () => {
      const state = useFeatureGuideStore.getState()
      if (state.active === GUIDE_ID) state.close(GUIDE_ID, false)
    }
  }, [eligible])

  if (!eligible || active !== GUIDE_ID) return null
  const close = (acted: boolean): void => useFeatureGuideStore.getState().close(GUIDE_ID, acted)
  return createPortal(
    <SpacesGuideCard
      className={styles.anchoredBelow}
      style={{ positionAnchor: anchorName }}
      onPrimary={() => { close(true); openNewSpace() }}
      onClose={() => close(false)}
    />,
    document.body
  )
}
