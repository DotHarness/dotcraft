import type { DreamsStatusResult } from '@dotcraft/sdk/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { addToast, showToast } from '../../../stores/toastStore'
import { errorMessage, type MemoryClient } from '../data/client'
import { onConfigRegion } from '../useMemoryData'

const POLL_MS = 1500
const RUN_REGIONS = /^(dreams|memory)/i

export interface TidyMemory {
  running: boolean
  run(): Promise<void>
}

export function useTidyMemory(client: MemoryClient | null, onSettled: () => void): TidyMemory {
  const t = useT()
  const [status, setStatus] = useState<DreamsStatusResult | null>(null)
  const [starting, setStarting] = useState(false)
  const wasRunning = useRef(false)
  const reportOutcome = useRef(false)
  const running = status?.running === true

  useEffect(() => {
    wasRunning.current = false
    reportOutcome.current = false
    setStatus(null)
  }, [client])

  useEffect(() => {
    if (!client) return
    let live = true
    const load = (): void => {
      client.request('dreams/status', {}).then((next) => { if (live) setStatus(next) }, () => undefined)
    }
    if (!running) load()
    const timer = running ? window.setInterval(load, POLL_MS) : undefined
    const stop = onConfigRegion(RUN_REGIONS, load)
    return () => {
      live = false
      window.clearInterval(timer)
      stop()
    }
  }, [client, running])

  useEffect(() => {
    if (!status) return
    const settled = wasRunning.current && !status.running
    wasRunning.current = status.running === true
    if (!settled) return
    onSettled()
    if (!reportOutcome.current) return
    reportOutcome.current = false
    const outcome = status.lastRun?.status
    if (outcome === 'failed') showToast({ type: 'error', message: t('memory.journal.runFailed'), description: status.lastRun?.message })
    else if (outcome === 'skipped') addToast(t('memory.journal.runSkipped'))
    else if (outcome === 'succeeded') addToast(t('memory.journal.runDone'), 'success')
  }, [onSettled, status, t])

  const run = useCallback(async (): Promise<void> => {
    if (!client || starting) return
    setStarting(true)
    try {
      const next = await client.request('dreams/run', {})
      reportOutcome.current = next.running === true
      setStatus(next)
      if (!next.running) onSettled()
    } catch (error) {
      showToast({ type: 'error', message: t('memory.journal.runFailed'), description: errorMessage(error) })
    } finally {
      setStarting(false)
    }
  }, [client, onSettled, starting, t])

  return { running: starting || running, run }
}
