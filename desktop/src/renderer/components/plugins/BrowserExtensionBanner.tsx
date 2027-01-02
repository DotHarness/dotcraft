import { useEffect, useState, type JSX } from 'react'
import type { BrowserFamily } from '../../../shared/chromeSetup'
import { useT } from '../../contexts/LocaleContext'
import { BROWSER_MENTION_NAMES } from '../../utils/browserMentions'
import { BrowserExtensionCard } from '../browserExtension/BrowserExtensionCard'
import { useFreshBrowserSetup } from '../browserExtension/useFreshBrowserSetup'
import { useChromeSetup } from '../settings/panels/computerUse/useChromeSetup'
import styles from './BrowserExtensionBanner.module.css'

export function BrowserExtensionBanner(): JSX.Element | null {
  const t = useT()
  const [family, setFamily] = useState<BrowserFamily | null>(null)
  const status = useFreshBrowserSetup(family !== null)?.[family ?? 'chrome']
  const setup = useChromeSetup()

  useEffect(() => {
    let current = true
    void Promise.all([window.api.settings.get(), window.api.chrome.defaultBrowser()]).then(([settings, browser]) => {
      if (current && settings.browserExtensionBannerDismissed !== true) setFamily(browser)
    }).catch(() => {})
    return () => { current = false }
  }, [])

  if (!family || status?.installed.ok !== true || status.extension.code !== 'extensionMissing') return null
  return (
    <BrowserExtensionCard
      className={styles.banner}
      family={family}
      title={t('browserExtensionBanner.title', { browser: BROWSER_MENTION_NAMES[family] })}
      description={t('browserExtensionBanner.description')}
      busy={setup.busy !== null}
      onInstall={() => void setup.installExtension(family)}
      onDismiss={() => {
        setFamily(null)
        void window.api.settings.set({ browserExtensionBannerDismissed: true }).catch(() => {})
      }}
    />
  )
}
