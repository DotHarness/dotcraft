import { useState, type JSX } from 'react'
import { translate } from '../../../shared/locales'
import { useLocale } from '../../contexts/LocaleContext'
import type { ConversationItem } from '../../types/conversation'
import { collectMemoryFileNames, formatMemoryUpdatedLabel } from '../../utils/memoryToolDisplay'
import { getToolRowIcon } from '../../utils/toolCallDisplay'
import { RunningShimmer } from '../ui/RunningShimmer'
import { FileToolDiff, hasRenderableDiff } from './DeferredFileDiff'
import { FileDiffStats } from './FileDiffStats'
import { ToolDisclosure } from './ToolDisclosure'
import { useTranscriptItemDiffs } from './transcriptDiffs'
import styles from './MemoryUpdateCard.module.css'
import type { ToolRowIcon } from './ToolRowGlyph'

interface MemoryUpdateCardProps {
  items: readonly ConversationItem[]
  running: boolean
}

export function MemoryUpdateCard({ items, running }: MemoryUpdateCardProps): JSX.Element {
  const locale = useLocale()
  const icon = items[0] ? getToolRowIcon(items[0]) : undefined
  if (!running) return <MemoryUpdatedRow items={items} icon={icon} />
  return (
    <ToolDisclosure
      expanded={false}
      onToggle={() => {}}
      expandable={false}
      icon={icon}
      title={(
        <RunningShimmer className="dc-tool-row-running-label">
          {translate(locale, 'toolCall.memory.updating')}
        </RunningShimmer>
      )}
    />
  )
}

function MemoryUpdatedRow({ items, icon }: { items: readonly ConversationItem[]; icon: ToolRowIcon | undefined }): JSX.Element {
  const locale = useLocale()
  const itemDiffs = useTranscriptItemDiffs()
  const [expanded, setExpanded] = useState(false)
  const [hovered, setHovered] = useState(false)
  const diffs = items.map(item => itemDiffs.get(item.id)).filter(hasRenderableDiff)
  const additions = diffs.reduce((sum, diff) => sum + diff.additions, 0)
  const deletions = diffs.reduce((sum, diff) => sum + diff.deletions, 0)

  return (
    <ToolDisclosure
      expanded={expanded}
      onToggle={() => setExpanded((value) => !value)}
      expandable={diffs.length > 0}
      onHoverChange={setHovered}
      icon={icon}
      title={formatMemoryUpdatedLabel(collectMemoryFileNames(items).length, locale)}
      accessory={diffs.length > 0 && !expanded
        ? <FileDiffStats additions={additions} deletions={deletions} tone={hovered ? 'semantic' : 'inherit'} />
        : undefined}
    >
      <div className={styles.diffs}>
        {diffs.map((diff, index) => (
          <div key={index} className="dc-tool-panel-surface" data-padded="false">
            <FileToolDiff diff={diff} expanded={expanded} />
          </div>
        ))}
      </div>
    </ToolDisclosure>
  )
}
