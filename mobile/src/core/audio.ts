const WAV_HEADER_BYTES = 44
const ENCODE_BYTES = 3 * 8192

export function toBase64(bytes: Uint8Array): string {
  let encoded = ''
  for (let at = 0; at < bytes.length; at += ENCODE_BYTES) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(at, at + ENCODE_BYTES)))
  }
  return encoded
}

/** Root mean square of PCM16 samples, from 0 to 1. */
export function soundLevel(pcm: Uint8Array): number {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const samples = pcm.byteLength / 2
  let energy = 0
  for (let index = 0; index < samples; index += 1) energy += (view.getInt16(index * 2, true) / 32768) ** 2
  return Math.sqrt(energy / samples)
}

export function wavFile(chunks: Uint8Array[], sampleRate: number): Uint8Array {
  const length = chunks.reduce((total, chunk) => total + chunk.length, 0)
  const file = new Uint8Array(WAV_HEADER_BYTES + length)
  const view = new DataView(file.buffer)
  const label = (at: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(at + index, text.charCodeAt(index))
  }
  label(0, 'RIFF')
  view.setUint32(4, file.length - 8, true)
  label(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  label(36, 'data')
  view.setUint32(40, length, true)
  let at = WAV_HEADER_BYTES
  for (const chunk of chunks) {
    file.set(chunk, at)
    at += chunk.length
  }
  return file
}
