import { Directory, File, Paths } from 'expo-file-system'
import * as Network from 'expo-network'
import AppUpdate from '../../modules/app-update'
import type { AppUpdatePlatform } from '../core/appUpdate'

const RELEASES = 'https://github.com/DotHarness/dotcraft/releases'

const directory = () => new Directory(Paths.cache, 'updates')
const apkName = (version: string) => `DotCraft-v${version}-android.apk`

function discard() {
  if (directory().exists) directory().delete()
}

export const appUpdatePlatform: AppUpdatePlatform = {
  async latestVersion() {
    const response = await fetch(`${RELEASES}/latest/download/latest.yml`, { cache: 'no-store' })
    const version = response.ok ? /^version: (\d+\.\d+\.\d+)$/m.exec(await response.text())?.[1] : undefined
    if (!version) throw new Error(`No version in the latest release (${response.status})`)
    return version
  },
  async onWifi() {
    const { type } = await Network.getNetworkStateAsync()
    return type === Network.NetworkStateType.WIFI
  },
  isDownloaded: (version) => new File(directory(), apkName(version)).exists,
  async download(version, onPercent) {
    discard()
    directory().create()
    let last = 0
    const partial = await File.downloadFileAsync(`${RELEASES}/download/v${version}/${apkName(version)}`, new File(directory(), 'partial'), {
      onProgress({ bytesWritten, totalBytes }) {
        const percent = totalBytes > 0 ? Math.floor((bytesWritten / totalBytes) * 100) : 0
        if (percent === last) return
        last = percent
        onPercent(percent)
      },
    })
    await partial.move(new File(directory(), apkName(version)))
  },
  discard,
  install: (version) => AppUpdate.install(new File(directory(), apkName(version)).uri),
}
