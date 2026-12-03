import type { DesktopPluginHost } from '@dotcraft/plugin'
import type { DreamsStatusResult } from '@dotcraft/sdk/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '../data/rpc'
import { useT } from '../i18n'

const POLL_MS = 1500

export interface DreamsRun {
  enabled: boolean
  running: boolean
  run(): Promise<void>
}

export function useDreamsRun(host: DesktopPluginHost, workspacePath: string | null, onSettled: () => void): DreamsRun {
  const t = useT()
  const [status, setStatus] = useState<DreamsStatusResult | null>(null)
  const [starting, setStarting] = useState(false)
  const wasRunning = useRef(false)
  const reportOutcome = useRef(false)

  useEffect(() => {
    let live = true
    wasRunning.current = false
    reportOutcome.current = false
    setStatus(null)
    const load = (): void => {
      host.appServer.request('dreams/status', {}).then((next) => { if (live) setStatus(next) }, () => undefined)
    }
    load()
    const stop = host.appServer.onNotification('config/changed', (params) => {
      if ((params.regions ?? []).some((region) => /^(dreams|memory)/i.test(region))) load()
    })
    return () => { live = false; stop() }
  }, [host, workspacePath])

  const running = status?.running === true
  useEffect(() => {
    if (!running) return
    let live = true
    const timer = window.setInterval(() => {
      host.appServer.request('dreams/status', {}).then((next) => { if (live) setStatus(next) }, () => undefined)
    }, POLL_MS)
    return () => { live = false; window.clearInterval(timer) }
  }, [host, workspacePath, running])

  useEffect(() => {
    if (!status) return
    const settled = wasRunning.current && !status.running
    wasRunning.current = status.running === true
    if (!settled) return
    onSettled()
    if (!reportOutcome.current) return
    reportOutcome.current = false
    const outcome = status.lastRun?.status
    if (outcome === 'failed') host.ui.showToast({ tone: 'error', message: t('dreams.runFailed'), description: status.lastRun?.message ?? undefined })
    else if (outcome === 'skipped') host.ui.showToast({ tone: 'neutral', message: t('dreams.runSkipped') })
    else if (outcome === 'succeeded') host.ui.showToast({ tone: 'success', message: t('dreams.runDone') })
  }, [host, onSettled, status, t])

  const run = useCallback(async (): Promise<void> => {
    if (starting) return
    setStarting(true)
    try {
      const next = await host.appServer.request('dreams/run', {})
      reportOutcome.current = next.running === true
      setStatus(next)
      if (!next.running) onSettled()
    } catch (error) {
      host.ui.showToast({ tone: 'error', message: t('dreams.runFailed'), description: errorMessage(error) })
    } finally {
      setStarting(false)
    }
  }, [host, onSettled, starting, t])

  return { enabled: status?.enabled === true, running: starting || running, run }
}
