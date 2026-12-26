import { NativeModule, requireNativeModule } from 'expo'

declare class AppUpdateModule extends NativeModule {
  install(uri: string): Promise<boolean>
}

export default requireNativeModule<AppUpdateModule>('AppUpdate')
