import type { DreamsStatusResult } from '@dotcraft/sdk/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { addToast, showToast } from '../../../stores/toastStore'
import { errorMessage } from '../data/client'
import { connectionSignature, memoryProjectLabel, type MemoryProject } from '../data/memoryProjects'
import { memoryClient, onConfigRegion } from '../useMemoryData'

const POLL_MS = 1500
const RUN_REGIONS = /^(dreams|memory)/i

export interface TidyMemory {
  isEnabled(key: string): boolean
  isRunning(key: string): boolean
  run(keys: readonly string[]): Promise<void>
}

interface Outcome {
  key: string
  status: string
  message?: string
}

interface Batch {
  size: number
  outcomes: Outcome[]
}

export function useTidyMemory(projects: readonly MemoryProject[], onSettled: (key: string) => void): TidyMemory {
  const t = useT()
  const [statuses, setStatuses] = useState<ReadonlyMap<string, DreamsStatusResult>>(() => new Map())
  const [starting, setStarting] = useState<ReadonlySet<string>>(() => new Set())
  const known = useRef<ReadonlyMap<string, DreamsStatusResult>>(statuses)
  const batches = useRef(new Map<string, Batch>())
  const connected = useRef(new Map<string, MemoryProject>())
  const settled = useRef(onSettled)
  settled.current = onSettled
  connected.current = new Map(projects.filter(({ dreams }) => dreams).map((project) => [project.key, project]))
  const signature = JSON.stringify([...connected.current].map(([key, project]) => [key, connectionSignature(project)]))

  const report = useCallback((outcomes: readonly Outcome[]): void => {
    const failed = outcomes.filter(({ status }) => status === 'failed')
    if (failed.length > 0) {
      const description = failed.map(({ key, message }) => {
        const project = outcomes.length > 1 ? connected.current.get(key) : undefined
        return [project && memoryProjectLabel(project.summary, t), message].filter(Boolean).join(': ')
      }).filter(Boolean).join('\n')
      showToast({ type: 'error', message: t('memory.journal.runFailed'), description: description || undefined })
    } else if (outcomes.some(({ status }) => status === 'succeeded')) addToast(t('memory.journal.runDone'), 'success')
    else if (outcomes.some(({ status }) => status === 'skipped')) addToast(t('memory.journal.runSkipped'))
  }, [t])

  const finish = useCallback((outcome: Outcome): void => {
    const batch = batches.current.get(outcome.key)
    if (!batch) return
    batches.current.delete(outcome.key)
    batch.outcomes.push(outcome)
    if (batch.outcomes.length === batch.size) report(batch.outcomes)
  }, [report])

  const apply = useCallback((key: string, next: DreamsStatusResult): void => {
    const wasRunning = known.current.get(key)?.running === true
    known.current = new Map(known.current).set(key, next)
    setStatuses(known.current)
    if (!wasRunning || next.running) return
    settled.current(key)
    finish({ key, status: next.lastRun?.status ?? 'skipped', message: next.lastRun?.message ?? undefined })
  }, [finish])

  const refresh = useCallback((keys: Iterable<string>): void => {
    for (const key of keys) {
      const scope = connected.current.get(key)?.scope
      if (scope) memoryClient(scope).request('dreams/status', {}).then((next) => apply(key, next), () => undefined)
    }
  }, [apply])

  useEffect(() => {
    known.current = new Map([...known.current].filter(([key]) => connected.current.has(key)))
    setStatuses(known.current)
    for (const [key, batch] of batches.current) {
      if (connected.current.has(key)) continue
      batches.current.delete(key)
      batch.size -= 1
      if (batch.size > 0 && batch.outcomes.length === batch.size) report(batch.outcomes)
    }
    refresh(connected.current.keys())
  }, [signature, refresh, report])

  useEffect(() => onConfigRegion(RUN_REGIONS, (connectionKey) => {
    refresh([...connected.current].filter(([, { scope }]) => !connectionKey || scope.connectionKey === connectionKey).map(([key]) => key))
  }), [refresh])

  const running = [...statuses].filter(([, status]) => status.running).map(([key]) => key)
  const polled = JSON.stringify(running)
  useEffect(() => {
    const keys = JSON.parse(polled) as string[]
    if (keys.length === 0) return
    const timer = window.setInterval(() => refresh(keys), POLL_MS)
    return () => window.clearInterval(timer)
  }, [polled, refresh])

  const run = useCallback(async (keys: readonly string[]): Promise<void> => {
    const targets = keys.filter((key) => connected.current.has(key) && !batches.current.has(key))
    if (targets.length === 0) return
    const batch: Batch = { size: targets.length, outcomes: [] }
    for (const key of targets) batches.current.set(key, batch)
    setStarting(new Set(targets))
    await Promise.all(targets.map(async (key) => {
      try {
        const next = await memoryClient(connected.current.get(key)!.scope).request('dreams/run', {})
        apply(key, next)
        if (next.running) return
        settled.current(key)
        finish({ key, status: next.enabled ? next.lastRun?.status ?? 'skipped' : 'disabled', message: next.lastRun?.message ?? undefined })
      } catch (error) {
        finish({ key, status: 'failed', message: errorMessage(error) })
      }
    }))
    setStarting(new Set())
  }, [apply, finish])

  return {
    isEnabled: (key) => statuses.get(key)?.enabled === true,
    isRunning: (key) => starting.has(key) || statuses.get(key)?.running === true,
    run
  }
}
