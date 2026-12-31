import { ensureLocaleLoaded } from '../../../desktop/src/shared/locales'
import { demoLocale, installMockApi } from './mockApi'
import './styles.css'

// Install the mock preload bridge before any Desktop renderer module loads.
installMockApi()

void Promise.all([ensureLocaleLoaded(demoLocale).catch(() => {}), import('./appEntry')]).then(([, { start }]) => {
  start()
})
