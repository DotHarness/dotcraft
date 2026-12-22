import { useEffect, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../contexts/LocaleContext'
import { useConnectionStore } from '../../stores/connectionStore'
import { useConversationStore } from '../../stores/conversationStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useUIStore } from '../../stores/uiStore'
import type { ConversationTurn } from '../../types/conversation'
import { collectMemoryFileNames } from '../../utils/memoryToolDisplay'
import { isToolExecutionFailure } from '../../utils/toolCallDisplay'
import { resolveMemoryOperation } from '../../utils/toolKind'
import { memoryName } from '../memory/data/memoryFile'
import { JournalArt } from '../memory/journal/JournalArt'
import serif from '../memory/memorySerif.module.css'
import { FeatureGuideCoachmark, FeatureGuideMedia } from './FeatureGuide'
import styles from './FeatureGuide.module.css'
import { useSidebarGuide } from './useSidebarGuide'

const GUIDE_ID = 'memoryJournal'

function savedMemories(turn: ConversationTurn): string[] {
  return collectMemoryFileNames(turn.items.filter((item) =>
    resolveMemoryOperation(item) === 'update' && !isToolExecutionFailure(item))).map(memoryName)
}

function useJustSavedMemories(): readonly string[] {
  const [names, setNames] = useState<readonly string[]>([])
  useEffect(() => useConversationStore.subscribe((state, previous) => {
    if (state.turnStatus !== 'idle' || previous.turnStatus === 'idle') return
    const turn = state.turns.at(-1)
    if (!turn || turn.id !== previous.turns.at(-1)?.id) return
    const saved = savedMemories(turn)
    if (saved.length > 0) setNames(saved)
  }), [])
  return names
}

export function MemoryJournalGuideCard({ names, onPrimary, onClose, style, className }: {
  names: readonly string[]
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
          <div className={`${serif.serif} ${styles.spaceMedia}`} inert>
            <JournalArt letter={{ date: new Date(), text: '', names: [...names] }} running={false} />
          </div>
        </FeatureGuideMedia>
      )}
      title={t('featureGuides.memoryJournal.point')}
      body={t('featureGuides.memoryJournal.body')}
      primaryLabel={t('featureGuides.memoryJournal.action')}
      onPrimary={onPrimary}
      onClose={onClose}
    />
  )
}

export function MemoryJournalFeatureGuide({ anchorName }: { anchorName: string }): JSX.Element | null {
  const names = useJustSavedMemories()
  const available = useConnectionStore((state) => state.capabilities?.memoryManagement === true)
  const visible = useSidebarGuide(GUIDE_ID, names.length > 0, available)

  if (!visible) return null
  const close = (acted: boolean): void => useFeatureGuideStore.getState().close(GUIDE_ID, acted)
  return createPortal(
    <MemoryJournalGuideCard
      names={names}
      className={styles.anchoredSpace}
      style={{ positionAnchor: anchorName }}
      onPrimary={() => { close(true); useUIStore.getState().openMemoryJournal() }}
      onClose={() => close(false)}
    />,
    document.body
  )
}
