import { CircleAlert } from 'lucide-react'
import type { JSX } from 'react'
import type { BrowserLoadError } from '../../../../shared/viewer/types'
import { useT } from '../../../contexts/LocaleContext'
import { formatBrowserAddress } from '../../../utils/viewerUrlAddress'
import { Button } from '../../ui/Button'
import { BrowserPageState } from './BrowserPageState'

type LoadErrorReason = 'dns' | 'offline' | 'refused' | 'timeout' | 'certificate' | 'proxy' | 'other'

function loadErrorReason(code: string | undefined): LoadErrorReason {
  if (!code) return 'other'
  if (code.startsWith('ERR_CERT_')) return 'certificate'
  if (code.startsWith('ERR_NAME_')) return 'dns'
  if (code.startsWith('ERR_PROXY_') || code === 'ERR_TUNNEL_CONNECTION_FAILED') return 'proxy'
  if (code === 'ERR_INTERNET_DISCONNECTED') return 'offline'
  if (code === 'ERR_CONNECTION_REFUSED') return 'refused'
  return code.endsWith('TIMED_OUT') ? 'timeout' : 'other'
}

function siteName(url: string): string {
  try {
    const { protocol, host } = new URL(url)
    if (protocol === 'http:' || protocol === 'https:') return host
  } catch { /* An unparsable address is shown as it is. */ }
  return formatBrowserAddress(url)
}

export function BrowserPageError({ error, onReload }: { error: BrowserLoadError | 'crashed'; onReload: () => void }): JSX.Element {
  const t = useT()
  const code = error === 'crashed' ? undefined : /ERR_[A-Z\d_]+/.exec(error.message)?.[0]
  return (
    <BrowserPageState
      icon={<CircleAlert size={32} strokeWidth={1.25} aria-hidden />}
      title={error === 'crashed' ? t('viewer.browser.crashed') : t('viewer.browser.loadFailed')}
      body={error === 'crashed' ? undefined : t(`viewer.browser.loadFailed.${loadErrorReason(code)}`, { site: siteName(error.url) })}
      detail={code}
      actions={<Button variant="secondary" size="sm" onClick={onReload}>{t('viewer.browser.reload')}</Button>}
    />
  )
}
