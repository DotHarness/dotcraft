import type { ComponentType, ReactNode } from 'react'
import { Waypoints } from 'lucide-react'
import type { ReleaseFeature } from '../../../shared/featureGuides'
import { enterSpace } from '../../stores/spaceStore'
import { useUIStore } from '../../stores/uiStore'
import { MemoryIcon } from '../memory/MemoryIcon'
import { ConductorScene } from './ConductorScene'
import { MemoryJournalScene } from './MemoryJournalScene'

interface ReleaseFeatureContent {
  titleKey: string
  pointKey: string
  bodyKey: string
  icon: ReactNode
  Scene: ComponentType
  open: () => void
}

export const RELEASE_FEATURES: Record<ReleaseFeature, ReleaseFeatureContent> = {
  conductor: {
    titleKey: 'featureGuides.conductor.action',
    pointKey: 'featureGuides.conductor.title',
    bodyKey: 'featureGuides.conductor.body',
    icon: <Waypoints size={18} strokeWidth={1.8} />,
    Scene: ConductorScene,
    open: () => enterSpace()
  },
  memoryJournal: {
    titleKey: 'featureGuides.memoryJournal.title',
    pointKey: 'featureGuides.memoryJournal.point',
    bodyKey: 'featureGuides.memoryJournal.body',
    icon: <MemoryIcon size={18} strokeWidth={1.8} />,
    Scene: MemoryJournalScene,
    open: () => useUIStore.getState().openMemoryJournal()
  }
}
