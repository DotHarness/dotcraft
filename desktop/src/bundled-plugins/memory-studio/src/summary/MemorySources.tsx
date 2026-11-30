import { SummaryRow, type DesktopPluginSurfaceProps } from '@dotcraft/plugin'
import { useEffect, useRef, useState, type JSX } from 'react'
import { useT, type MessageKey } from '../i18n'
import { MemoryIcon } from '../MemoryIcon'
import { openMemoryDialog } from '../state/memoryDialog'
import { collectThreadMemories, readThreadMemoryItems, type ThreadMemory } from './threadMemories'

export const MEMORY_VIEW_ID = 'memory'

function usageKey(memory: ThreadMemory): MessageKey {
  if (memory.recalled && memory.updated) return 'summary.recalledAndUpdated'
  return memory.updated ? 'summary.updated' : 'summary.recalled'
}

export function MemorySources({ host, context }: DesktopPluginSurfaceProps<'summary.sources'>): JSX.Element {
  const { threadId, workspacePath, busy } = context
  const t = useT()
  const [memories, setMemories] = useState<ThreadMemory[]>([])
  const loadedFor = useRef<string | null>(null)

  // Reads on mount, even mid-turn, and again when a turn ends, since its memory operations are recorded by then.
  useEffect(() => {
    const key = `${threadId}|${workspacePath ?? ''}`
    if (busy && loadedFor.current === key) return
    let cancelled = false
    readThreadMemoryItems(host.appServer, threadId).then(
      (items) => {
        if (cancelled) return
        loadedFor.current = key
        setMemories(collectThreadMemories(items, workspacePath))
      },
      () => { if (!cancelled) setMemories([]) }
    )
    return () => { cancelled = true }
  }, [host, threadId, workspacePath, busy])

  return (
    <>
      {memories.map((memory) => (
        <SummaryRow
          key={`${memory.store?.id ?? ''}|${memory.path}`}
          leading={<MemoryIcon size={16} strokeWidth={1.75} />}
          label={memory.fileName}
          detail={t(usageKey(memory))}
          title={memory.path}
          onClick={() => openMemoryDialog({
            mode: 'existing',
            fileName: memory.fileName,
            path: memory.path,
            storeId: memory.store?.id ?? null,
            workspacePath
          })}
        />
      ))}
    </>
  )
}
