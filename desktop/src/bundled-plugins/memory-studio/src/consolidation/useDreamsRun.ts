import type { DesktopPluginHost } from '@dotcraft/plugin'
import type { DreamsStatusResult } from '@dotcraft/sdk/contracts'
import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '../data/rpc'
import { useT } from '../i18n'

const POLL_MS = 1500
const POLL_LIMIT = 12

export interface DreamsRun {
  enabled: boolean
  running: boolean
  run(): Promise<void>
}

export function useDreamsRun(host: DesktopPluginHost, workspacePath: string | null, onSettled: () => void): DreamsRun {
  const t = useT()
  const [status, setStatus] = useState<DreamsStatusResult | null>(null)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    let live = true
    const load = (): void => {
      host.appServer.request('dreams/status', {}).then((next) => { if (live) setStatus(next) }, () => undefined)
    }
    load()
    const stop = host.appServer.onNotification('config/changed', (params) => {
      if ((params.regions ?? []).some((region) => /^(dreams|memory)/i.test(region))) load()
    })
    return () => { live = false; stop() }
  }, [host, workspacePath])

  const run = useCallback(async (): Promise<void> => {
    if (starting) return
    setStarting(true)
    try {
      let next = await host.appServer.request('dreams/run', {})
      setStatus(next)
      for (let attempt = 0; next.running && attempt < POLL_LIMIT; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
        next = await host.appServer.request('dreams/status', {})
        setStatus(next)
      }
      const outcome = next.lastRun?.status
      if (outcome === 'failed') host.ui.showToast({ tone: 'error', message: t('dreams.runFailed'), description: next.lastRun?.message ?? undefined })
      else if (outcome === 'skipped') host.ui.showToast({ tone: 'neutral', message: t('dreams.runSkipped') })
      else if (outcome === 'succeeded') host.ui.showToast({ tone: 'success', message: t('dreams.runDone') })
    } catch (error) {
      host.ui.showToast({ tone: 'error', message: t('dreams.runFailed'), description: errorMessage(error) })
    } finally {
      setStarting(false)
      onSettled()
    }
  }, [host, onSettled, starting, t])

  return { enabled: status?.enabled === true, running: starting || status?.running === true, run }
}
