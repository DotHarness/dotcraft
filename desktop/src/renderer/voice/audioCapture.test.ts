// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'

import { floatToPcm16, resampleLinear, VoiceAudioCapture } from './audioCapture'

describe('voice audio conversion', () => {
  it('resamples preserving duration and clamps float samples into signed PCM16', () => {
    const input = Float32Array.from({ length: 48_000 }, (_, index) => Math.sin(index / 10))
    const output = resampleLinear(input, 48_000, 16_000)
    expect(output).toHaveLength(16_000)
    expect(output.some((value) => value !== 0)).toBe(true)
    expect([...floatToPcm16(new Float32Array([-2, -1, 0, 1, 2]))])
      .toEqual([-32768, -32768, 0, 32767, 32767])
  })

  it('reports audio-graph startup failures as unavailable and closes the acquired stream', async () => {
    const stop = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) }
    })
    Object.defineProperty(globalThis, 'AudioContext', {
      configurable: true,
      value: class AudioContextUnavailable {
        constructor() {
          throw new DOMException('Audio graph unavailable', 'NotSupportedError')
        }
      }
    })

    await expect(VoiceAudioCapture.start(undefined, vi.fn())).rejects.toMatchObject({
      code: 'device-unavailable'
    })
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('requests only portable mono and selected-device constraints', async () => {
    const getUserMedia = vi.fn().mockRejectedValue(new DOMException('blocked', 'NotAllowedError'))
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia }
    })

    await expect(VoiceAudioCapture.start('mic-1', vi.fn())).rejects.toMatchObject({
      code: 'permission-denied'
    })
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { channelCount: 1, deviceId: { exact: 'mic-1' } },
      video: false
    })
  })

  it('emits the first frame immediately and flushes the final partial frame before stop', async () => {
    const messages: Array<Float32Array | string> = []
    class Processor {
      port = {
        postMessage: (data: Float32Array | string) => messages.push(data),
        onmessage: () => {}
      }
      process(_inputs: Float32Array[][]) {}
    }
    let audio!: Processor
    vi.stubGlobal('AudioWorkletProcessor', Processor)
    vi.stubGlobal('registerProcessor', (_name: string, Node: typeof Processor) => { audio = new Node() })
    try {
      await import('./voiceCapture.worklet.js')
      const first = new Float32Array(128).fill(0.1)
      const last = new Float32Array(128).fill(0.2)
      audio.process([[first]])
      expect(messages).toEqual([first])
      audio.process([[last]])
      audio.port.onmessage()
      expect(messages).toEqual([first, last, 'stopped'])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
