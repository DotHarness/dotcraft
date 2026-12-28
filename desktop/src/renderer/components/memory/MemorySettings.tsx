import { useEffect, useLayoutEffect, useMemo, useRef, type JSX, type ReactNode } from 'react'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useUIStore } from '../../stores/uiStore'
import type { DreamsSettings } from '../settings/panels/memory/useDreamsSettings'
import { useMemoryProjects } from './data/memoryProjects'
import { JournalCard } from './journal/JournalCard'
import { JournalPage } from './journal/JournalPage'
import { isScopeLoading, journalSources } from './journal/journalScope'
import { useTidyMemory } from './journal/useTidyMemory'
import serif from './memorySerif.module.css'
import { useProjectMemories } from './useMemoryData'
import styles from './MemorySettings.module.css'

export function MemorySettings({ memoryAvailable, dreamsAvailable, configAvailable, memoryEnabled, dreams, workspacePath, children }: {
  memoryAvailable: boolean
  dreamsAvailable: boolean
  configAvailable: boolean
  memoryEnabled: boolean
  dreams: DreamsSettings
  workspacePath: string
  children: ReactNode
}): JSX.Element {
  const projects = useMemoryProjects()
  const memories = useProjectMemories(projects)
  const tidying = useTidyMemory(projects, memories.reload)
  const sources = useMemo(() => journalSources(projects, memories.values, 'all'), [projects, memories.values])
  const journalOpen = useUIStore((state) => state.memoryJournalOpen) && memoryAvailable
  const rootRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const scroller = rootRef.current?.closest('main')
    if (scroller) scroller.scrollTop = 0
  }, [journalOpen])

  useEffect(() => {
    if (journalOpen) useFeatureGuideStore.getState().settle('memoryJournal')
  }, [journalOpen])

  const content = (): JSX.Element => {
    if (journalOpen) {
      return (
        <JournalPage
          projects={projects}
          memories={memories}
          tidying={tidying}
          settings={dreams}
          memoryEnabled={memoryEnabled}
          workspacePath={workspacePath}
          canTurnOn={dreamsAvailable && configAvailable && memoryEnabled}
          onBack={() => useUIStore.setState({ memoryJournalOpen: false })}
        />
      )
    }
    return (
      <div className={styles.stack}>
        {memoryAvailable && !isScopeLoading(projects, memories.values, 'all') ? <JournalCard sources={sources} running={projects.some(({ key }) => tidying.isRunning(key))} onOpen={() => useUIStore.setState({ memoryJournalOpen: true })} /> : null}
        {children}
      </div>
    )
  }

  return <div ref={rootRef} className={serif.serif}>{content()}</div>
}
