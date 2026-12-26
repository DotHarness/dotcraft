import { Platform } from 'react-native'
import { AppUpdater } from '../core/appUpdate'
import { MobileSession } from '../core/session'
import { appUpdatePlatform } from '../platform/appUpdate'
import { credentialStore } from '../platform/credentials'
import { appVersion, deviceInfo } from '../platform/device'
import { liveNotifier } from '../platform/liveNotifier'
import { microphone } from '../platform/microphone'
import { pinnedNative } from '../platform/pinnedNative'
import { stateStorage } from '../platform/storage'
import type { AppRuntime } from './runtime'

export function createRuntime(): AppRuntime {
  return {
    session: new MobileSession({
      native: pinnedNative,
      credentials: credentialStore,
      storage: stateStorage,
      device: deviceInfo(),
      live: liveNotifier,
    }),
    microphone,
    updater: Platform.OS === 'android' && !__DEV__ ? new AppUpdater(appVersion, appUpdatePlatform) : null,
    demo: null,
  }
}
