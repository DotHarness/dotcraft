import type { Microphone } from '../core/dictation'

const SAMPLE_RATE = 16_000
const BUFFER_MS = 100

function speech(at: number): Uint8Array {
  const samples = new Int16Array((SAMPLE_RATE * BUFFER_MS) / 1000)
  const loudness = 0.04 + 0.22 * Math.abs(Math.sin(at * 0.9) * Math.sin(at * 0.23))
  for (let index = 0; index < samples.length; index += 1) samples[index] = Math.sin(index * 0.09) * loudness * 32767
  return new Uint8Array(samples.buffer)
}

export const fakeMicrophone: Microphone = {
  requestAccess: async () => 'granted',
  async record(onAudio) {
    let at = 0
    const timer = setInterval(() => onAudio(speech((at += 1)), SAMPLE_RATE), BUFFER_MS)
    return {
      async stop() {
        clearInterval(timer)
      },
    }
  },
}
