import { AudioModule, requestRecordingPermissionsAsync } from 'expo-audio'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import type { Microphone } from '../core/dictation'

const SAMPLE_RATE = 16_000
const LAST_BUFFER_MS = 250
const AWAKE_TAG = 'dictation'

export const microphone: Microphone = {
  async requestAccess() {
    const { granted, canAskAgain } = await requestRecordingPermissionsAsync()
    if (granted) return 'granted'
    return canAskAgain ? 'denied' : 'blocked'
  },
  async record(onAudio) {
    // eslint-disable-next-line import/namespace -- a native module, not a namespace
    const stream = new AudioModule.AudioStream({ sampleRate: SAMPLE_RATE, channels: 1, encoding: 'int16' })
    let delivered = () => {}
    const listener = stream.addListener('audioStreamBuffer', ({ data, sampleRate }) => {
      onAudio(new Uint8Array(data), sampleRate)
      delivered()
    })
    await stream.start()
    void activateKeepAwakeAsync(AWAKE_TAG)
    return {
      async stop() {
        await new Promise<void>((resolve) => {
          delivered = resolve
          setTimeout(resolve, LAST_BUFFER_MS)
        })
        stream.stop()
        listener.remove()
        stream.release()
        void deactivateKeepAwake(AWAKE_TAG)
      },
    }
  },
}
