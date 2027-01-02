import type { Api } from '../../preload'

type ApiOverrides<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends object
    ? { [K in keyof T]?: ApiOverrides<T[K]> }
    : T

function missingApi(path: string): unknown {
  return new Proxy(() => { throw new Error(`Unimplemented desktop API call: ${path}`) }, {
    get: (_, property) => missingApi(`${path}.${String(property)}`)
  })
}

function strictApi<T extends object>(overrides: T, path = 'window.api'): T {
  return new Proxy(overrides, {
    get(target, property, receiver) {
      if (!(property in target)) return missingApi(`${path}.${String(property)}`)
      const value = Reflect.get(target, property, receiver)
      return value && typeof value === 'object' ? strictApi(value, `${path}.${String(property)}`) : value
    }
  })
}

const PAIRED_COMPUTERS_DEFAULT: ApiOverrides<Api>['pairedComputers'] = {
  list: () => Promise.resolve([]),
  refresh: () => Promise.resolve(),
  onEvent: () => () => undefined
}

const SATELLITES_DEFAULT: ApiOverrides<Api>['satellites'] = {
  list: () => Promise.resolve({ supported: false, satellites: [] }),
  shareStatus: () => Promise.resolve({ installed: false, peers: [] }),
  onEvent: () => () => undefined,
  onJoinLink: () => () => undefined
}

const DESKTOP_PET_DEFAULT: ApiOverrides<Api>['desktopPet'] = {
  command: () => Promise.resolve(),
  onEvent: () => () => undefined
}

const SCREEN_VIEW_DEFAULT: ApiOverrides<Api>['screenView'] = {
  open: () => Promise.resolve({ ok: true }),
  close: () => Promise.resolve({ ok: true }),
  tune: () => Promise.resolve({ ok: true }),
  ack: () => undefined,
  onFrame: () => () => undefined,
  onState: () => () => undefined
}

const DEV_SERVERS_DEFAULT: ApiOverrides<Api>['devServers'] = {
  list: (scope) => Promise.resolve({ folder: scope.folder, launch: { status: 'missing', path: `${scope.folder}/.craft/launch.json` }, servers: [] }),
  watch: () => () => undefined,
  stopFolder: () => Promise.resolve(),
  rebindThread: () => Promise.resolve()
}

const WORKSPACE_DEFAULT: ApiOverrides<Api>['workspace'] = {
  getChatsFolder: () => Promise.resolve({ path: '/workspace/chats', customized: false }),
  registerExternalProject: () => Promise.resolve({ projectId: 'remote:plugin:mock:mock' }),
  unregisterExternalProject: () => Promise.resolve(),
  openExternalProject: () => Promise.resolve(),
  onDesktopToolConfirmRequest: () => () => undefined,
  onDesktopToolConfirmDismissed: () => () => undefined,
  respondDesktopToolConfirm: () => Promise.resolve(true),
  listCreatorThreads: () => Promise.resolve([]),
  setCreatorThread: () => Promise.resolve()
}

const APP_SERVER_DEFAULT: ApiOverrides<Api>['appServer'] = {
  hasDesktopThreadTools: () => Promise.resolve(true),
  onServerRequestSettled: () => () => undefined,
  onNotificationRaw: () => () => undefined,
  onNotification: () => () => undefined
}

export function installDesktopApiMock(overrides: ApiOverrides<Api>): Api {
  const api = strictApi({
    titleBarOverlayHeight: 0,
    titleBarOverlayRightReserve: 0,
    initialRestoreLastSession: false,
    ...overrides,
    settings: {
      get: () => Promise.resolve({}),
      set: () => Promise.resolve(),
      ...overrides.settings
    },
    appServer: {
      ...APP_SERVER_DEFAULT,
      sendConnectionRequest: (_key: string, method: string, params: Record<string, unknown>, timeout?: number) => {
        if (method === 'model/list' && overrides.appServer?.listModels) {
          return params.refresh === true
            ? overrides.appServer.listModels(params.providerId as string | null, true)
            : overrides.appServer.listModels(params.providerId as string | null)
        }
        const send = overrides.appServer?.sendRequest
        if (!send) throw new Error(`Unimplemented desktop API call: ${method}`)
        return timeout === undefined
          ? send(method as never, params as never)
          : send(method as never, params as never, timeout)
      },
      ...overrides.appServer
    },
    threadTasks: {
      linkedProject: async () => null,
      onChanged: () => () => undefined,
      linkedChats: async () => [],
      linkedChatStarts: async () => [],
      onLinkedChatsChanged: () => () => undefined,
      listOwned: async () => [],
      setOwnedPaused: async () => null,
      setOwnedArchived: async () => null,
      listOwnedMemory: async () => [],
      deleteOwnedMemoryFile: async () => undefined,
      recordOwnedCheckIn: async () => null,
      deleteOwned: async () => true,
      listRunningThreads: async () => ({ activeThreads: [], recentFinished: [] }),
      startOwnedCheckIn: async () => ({ started: false }),
      sendOwned: async () => undefined,
      onProjectConnected: () => () => undefined,
      onOwnedChanged: () => () => undefined,
      listOwnedChannels: async () => [],
      markOwnedChannelRead: async () => undefined,
      setOwnedChannelViewing: async () => undefined,
      onOwnedChannelChanged: () => () => undefined,
      ...overrides.threadTasks
    },
    forge: {
      getThreadPulls: async () => [],
      getRemovedThreadPulls: async () => ({}),
      setThreadPullRemoved: async () => undefined,
      onRemovedThreadPullsChanged: () => () => undefined,
      onThreadPullCheckoutsChanged: () => () => undefined,
      ...overrides.forge
    },
    pullWatches: {
      getViews: async () => ({}),
      inspect: async () => null,
      setEnabled: async () => undefined,
      onChanged: () => () => undefined,
      ...overrides.pullWatches
    },
    window: {
      onOpenThread: () => () => undefined,
      onOpenNewChat: () => () => undefined,
      onOpenPluginUrl: () => () => undefined,
      onOpenWhatsNew: () => () => undefined,
      onVisibilityChanged: () => () => undefined,
      getVisibilityState: () => Promise.resolve({ minimized: false, visible: true, focused: true }),
      ...overrides.window
    },
    satellites: { ...SATELLITES_DEFAULT, ...overrides.satellites },
    pairedComputers: { ...PAIRED_COMPUTERS_DEFAULT, ...overrides.pairedComputers },
    desktopPet: { ...DESKTOP_PET_DEFAULT, ...overrides.desktopPet },
    screenView: { ...SCREEN_VIEW_DEFAULT, ...overrides.screenView },
    devServers: { ...DEV_SERVERS_DEFAULT, ...overrides.devServers },
    workspace: {
      ...WORKSPACE_DEFAULT,
      ...overrides.workspace,
      attachments: {
        statLocalFile: () => Promise.reject(new Error('No local attachment fixture.')),
        readLocalFile: () => Promise.reject(new Error('No local attachment fixture.')),
        ...overrides.workspace?.attachments
      },
      viewer: {
        ...overrides.workspace?.viewer,
        panelState: {
          read: () => Promise.resolve(null),
          update: () => Promise.resolve(),
          ...overrides.workspace?.viewer?.panelState
        },
        browser: {
          setForegroundScope: () => Promise.resolve(),
          restoreState: () => Promise.resolve([]),
          ...overrides.workspace?.viewer?.browser
        }
      }
    }
  }) as Api
  Object.defineProperty(window, 'api', { configurable: true, value: api })
  return api
}
