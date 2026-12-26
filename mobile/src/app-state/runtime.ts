import type { Microphone } from '../core/dictation'
import type { MobileSession } from '../core/session'

export interface DemoHooks {
  scanPayload(): string
}

export interface AppRuntime {
  session: MobileSession
  microphone: Microphone
  demo: DemoHooks | null
  locale?: string
}
