import { useEffect, useState } from 'react'
import type { BrowserSetupResult } from '../../../shared/chromeSetup'
import { useBrowserControlStore } from '../../stores/browserControlStore'

export function useFreshBrowserSetup(enabled: boolean): BrowserSetupResult | null {
  const setup = useBrowserControlStore((s) => s.setup)
  const loadSetup = useBrowserControlStore((s) => s.loadSetup)
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    if (!enabled) return
    let current = true
    const check = (): void => {
      void loadSetup().then(() => { if (current) setChecked(true) }).catch(() => {})
    }
    check()
    window.addEventListener('focus', check)
    return () => {
      current = false
      window.removeEventListener('focus', check)
    }
  }, [enabled, loadSetup])

  return enabled && checked ? setup : null
}
