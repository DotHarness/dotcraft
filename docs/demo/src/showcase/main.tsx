import { ensureLocaleLoaded } from '../../../../desktop/src/shared/locales'
import { demoLocale, installMockApi } from '../mockApi'
import { installSandboxProxy } from './sandboxProxy'
import '../styles.css'

installMockApi()
installSandboxProxy()

void Promise.all([ensureLocaleLoaded(demoLocale).catch(() => {}), import('./entry')]).then(([, { start }]) => {
  start()
})
