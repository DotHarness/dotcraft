import { BrowserGuestHost } from './browser/BrowserGuestHostMount'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { LocaleProvider } from './contexts/LocaleContext'
import { DEFAULT_LOCALE, ensureLocaleLoaded, normalizeLocale } from '../shared/locales'
import { applyTheme, resolveTheme } from './utils/theme'
import { applyAppearanceDom, applyThemeSeeds } from './utils/appearance'
import { resolveAppearanceSettings } from '../shared/appearance'
import { describeRenderFailure } from '../shared/renderFailure'
import { useUIStore } from './stores/uiStore'
import { startDesktopPluginRuntime } from './plugins/desktopPluginRuntime'
import { DesktopPluginSurface } from './components/desktopPlugins/DesktopPluginSurface'
import { HighlightProvider } from './highlight/react/HighlightProvider'
import { CdpDebugIndicator } from './components/layout/CdpDebugIndicator'
import { MemoryDialogHost } from './components/memory/MemoryDialog'
import { ColorPickerDialogHost } from './components/ui/ColorPickerDialog'
import { AddProjectActionDialogHost } from './components/projectActions/AddProjectActionDialog'
import { SetUpProjectDialogHost } from './components/projectActions/SetUpProjectDialog'
import { SelectMenuHost } from './components/ui/SelectMenu'
import './styles/index.css'
import { observeDesktopPetOwnership } from './components/desktopPet/desktopPetOwnership'
import { observeWindowFocus } from './utils/windowFocus'
import { DesktopPet } from './components/desktopPet/DesktopPet'
import { hydratePlainComposerDrafts } from './utils/plainComposerDraft'

const isPetWindow = document.documentElement.hasAttribute('data-desktop-pet-window')
const stopWindowFocus = isPetWindow ? () => {} : observeWindowFocus()
window.addEventListener('beforeunload', stopWindowFocus, { once: true })
const stopPetOwnership = isPetWindow ? () => {} : observeDesktopPetOwnership()
window.addEventListener('beforeunload', stopPetOwnership, { once: true })

const stopDesktopPluginRuntime = isPetWindow ? () => {} : startDesktopPluginRuntime()
window.addEventListener('beforeunload', stopDesktopPluginRuntime, { once: true })

const params = new URLSearchParams(window.location.search)
const initialTheme = resolveTheme(params.get('theme') ?? window.api?.initialTheme)
// Adopt what preload already painted before applying the theme: applyTheme re-derives the
// seed, and with nothing stored yet that re-derive would clear it until settings load.
const initialAppearance = window.api?.initialAppearance
applyThemeSeeds(initialAppearance?.accent ?? null, initialAppearance?.themeSeeds)
applyTheme(initialTheme, { syncTitleBarOverlay: !isPetWindow })

const initialLocale = normalizeLocale(window.api?.initialLocale ?? DEFAULT_LOCALE)
const settingsReady = Promise.all([
  ensureLocaleLoaded(initialLocale).catch(() => {}),
  Promise.resolve(window.api?.settings?.get?.())
    .then(async (settings) => {
      if (!settings) return
      const settingsLocale = normalizeLocale(settings.locale ?? initialLocale)
      if (settingsLocale !== initialLocale) {
        await ensureLocaleLoaded(settingsLocale).catch(() => {})
      }
      if (!isPetWindow) hydratePlainComposerDrafts(settings.composerTextDrafts)
      const appearance = resolveAppearanceSettings(settings)
      applyAppearanceDom(appearance)
      useUIStore.getState().setDiffMarkers(appearance.diffMarkers)
    })
    .catch(() => {})
])

const rootElement = document.getElementById('root')
if (!rootElement) {
  throw new Error('Root element not found — check index.html for <div id="root">')
}

const appSurfaceContext = { rootElement }

void settingsReady.then(() => createRoot(rootElement, isPetWindow ? undefined : {
  onUncaughtError(error) {
    window.reportError(error)
    window.api.window.reportRenderFailure(describeRenderFailure(error))
  }
}).render(
  <StrictMode>
    <LocaleProvider loadSettings={!isPetWindow}>
      <HighlightProvider>
        {isPetWindow ? <DesktopPet /> : <>
        <div className="dotcraft-plugin-background-seat">
          <DesktopPluginSurface name="app.background" context={appSurfaceContext} />
        </div>
        <div className="dotcraft-plugin-app-seat">
          <BrowserGuestHost />
          <DesktopPluginSurface name="app" context={appSurfaceContext}>
            <App />
          </DesktopPluginSurface>
        </div>
        <div className="dotcraft-plugin-overlay-seat">
          <DesktopPluginSurface name="app.overlay" context={appSurfaceContext} />
        </div>
        <div className="dotcraft-plugin-status-seat">
          <DesktopPluginSurface name="app.status" context={appSurfaceContext} />
          <CdpDebugIndicator enabled={window.api?.initialCdpDebuggingEnabled ?? false} />
        </div>
        <MemoryDialogHost />
        <ColorPickerDialogHost />
        <AddProjectActionDialogHost />
        <SetUpProjectDialogHost />
        <SelectMenuHost />
        </>}
      </HighlightProvider>
    </LocaleProvider>
  </StrictMode>
))
