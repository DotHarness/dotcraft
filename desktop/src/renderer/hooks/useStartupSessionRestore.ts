import { useEffect, useLayoutEffect, useRef } from 'react'
import { isHiddenThread } from '../../shared/hiddenThreads'
import {
  isRestorableMainView,
  normalizeLastSessionTarget,
  normalizeStartScreenMode,
  sameLastSessionTarget,
  type LastSessionTarget,
  type StartScreenMode
} from '../../shared/startupSessionRestore'
import type { ServerCapabilities } from '../stores/connectionStore'
import {
  clearStartupRestoredThread,
  isStartupRestoredThread,
  markStartupRestoredThread,
  onStartupRestoreTargetCleared
} from '../stores/startupSessionRestoreState'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { isSubAgentThread } from '../utils/subAgentThreads'

interface Props {
  workspaceKey: string
  foregroundReady: boolean
  capabilities: ServerCapabilities | null
}

interface HydratedStartupSettings {
  loaded: boolean
  startScreen: StartScreenMode
  target: LastSessionTarget | undefined
}

export function useStartupSessionRestore(props: Props): void {
  const latestRef = useRef(props)
  latestRef.current = props

  const windowFocusedRef = useRef<boolean>(document.hasFocus())
  const restorePendingRef = useRef<boolean>(window.api.initialRestoreLastSession === true)
  const hydratedRef = useRef<HydratedStartupSettings>({
    loaded: false,
    startScreen: 'last',
    target: undefined
  })
  const lastSavedRef = useRef<LastSessionTarget | undefined>(undefined)
  const applyingRestoreRef = useRef<boolean>(false)

  const evaluateRef = useRef<() => void>(() => {})
  evaluateRef.current = () => {
    if (applyingRestoreRef.current) return
    const { workspaceKey, foregroundReady, capabilities } = latestRef.current
    const ui = useUIStore.getState()
    const threads = useThreadStore.getState()
    const hydrated = hydratedRef.current

    if (restorePendingRef.current) {
      if (
        ui.pendingProjectThreadOpen != null ||
        ui.pendingWelcomeTurn != null ||
        threads.activeThreadId != null ||
        ui.activeMainView !== 'conversation'
      ) {
        restorePendingRef.current = false
      } else if (hydrated.loaded) {
        if (hydrated.startScreen !== 'last' || !hydrated.target) {
          restorePendingRef.current = false
        } else if (foregroundReady && workspaceKey) {
          restorePendingRef.current = false
          const target = hydrated.target
          if (target.projectKey === workspaceKey) {
            if (target.mainView !== 'conversation') {
              if (target.mainView === 'automations' && !capabilities?.automations) {
                if (lastSavedRef.current) {
                  lastSavedRef.current = undefined
                  void window.api.settings.set({ lastSessionTarget: null }).catch(() => {})
                }
                return
              }
              useUIStore.getState().setActiveMainView(target.mainView)
              return
            }
            if (target.threadId) {
              applyingRestoreRef.current = true
              try {
                markStartupRestoredThread(target.threadId, workspaceKey)
                useUIStore.getState().setActiveMainView('conversation')
                useThreadStore.getState().setActiveThreadId(target.threadId)
              } finally {
                applyingRestoreRef.current = false
              }
              return
            }
          }
        }
      }
    }

    if (
      restorePendingRef.current ||
      !hydrated.loaded ||
      !foregroundReady ||
      !workspaceKey ||
      !windowFocusedRef.current
    ) {
      return
    }
    if (ui.pendingProjectThreadOpen?.projectKey === workspaceKey) return
    if (!isRestorableMainView(ui.activeMainView)) return

    let nextTarget: LastSessionTarget | undefined
    if (ui.activeMainView !== 'conversation') {
      nextTarget = { projectKey: workspaceKey, mainView: ui.activeMainView }
    } else if (threads.activeThreadId) {
      if (threads.activeThreadLoadError?.threadId === threads.activeThreadId) return
      if (isStartupRestoredThread(threads.activeThreadId, workspaceKey)) return
      const threadInfo =
        threads.activeThread?.id === threads.activeThreadId
          ? threads.activeThread
          : threads.threadList.find((item) => item.id === threads.activeThreadId)
      if (
        threadInfo &&
        (threadInfo.status === 'archived' || isHiddenThread(threadInfo) || isSubAgentThread(threadInfo))
      ) {
        return
      }
      nextTarget = { projectKey: workspaceKey, mainView: 'conversation', threadId: threads.activeThreadId }
    }

    if (sameLastSessionTarget(lastSavedRef.current, nextTarget)) return
    lastSavedRef.current = nextTarget
    void window.api.settings.set({ lastSessionTarget: nextTarget ?? null }).catch(() => {})
  }

  useLayoutEffect(() => {
    evaluateRef.current()
  }, [props.workspaceKey, props.foregroundReady, props.capabilities])

  useEffect(() => {
    let active = true
    const run = (): void => {
      if (active) evaluateRef.current()
    }

    const unsubscribeThreads = useThreadStore.subscribe(run)
    const unsubscribeUi = useUIStore.subscribe(run)
    const unsubscribeFallback = onStartupRestoreTargetCleared(() => {
      lastSavedRef.current = undefined
    })
    const unsubscribeNewChat = window.api.window.onOpenNewChat(() => {
      clearStartupRestoredThread()
      restorePendingRef.current = false
    })
    const unsubscribeVisibility = window.api.window.onVisibilityChanged((state) => {
      windowFocusedRef.current = state.focused
      run()
    })
    void window.api.window
      .getVisibilityState()
      .then((state) => {
        if (!active) return
        windowFocusedRef.current = state.focused
        run()
      })
      .catch(() => undefined)

    const onFocus = (): void => {
      windowFocusedRef.current = true
      run()
    }
    const onBlur = (): void => {
      windowFocusedRef.current = false
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)

    void window.api.settings
      .get()
      .then((settings) => {
        if (!active) return
        const startScreen = normalizeStartScreenMode(settings.startScreen)
        const target = normalizeLastSessionTarget(settings.lastSessionTarget)
        lastSavedRef.current = target
        hydratedRef.current = { loaded: true, startScreen, target }
        run()
      })
      .catch(() => {
        if (!active) return
        hydratedRef.current = { loaded: true, startScreen: 'last', target: undefined }
        run()
      })

    return () => {
      active = false
      unsubscribeThreads()
      unsubscribeUi()
      unsubscribeFallback()
      unsubscribeNewChat()
      unsubscribeVisibility()
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
    }
  }, [])
}
