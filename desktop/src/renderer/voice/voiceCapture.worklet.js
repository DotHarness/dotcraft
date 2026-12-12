class DotCraftVoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(2048)
    this.length = 0
    this.first = true
    this.port.onmessage = () => {
      this.stopped = true
      this.flush()
      this.port.postMessage('stopped')
    }
  }

  flush() {
    if (!this.length) return
    const chunk = this.buffer.slice(0, this.length)
    this.length = 0
    this.first = false
    this.port.postMessage(chunk, [chunk.buffer])
  }

  process(inputs) {
    if (this.stopped) return false
    const channel = inputs[0]?.[0]
    if (!channel) return true
    for (let offset = 0; offset < channel.length;) {
      const count = Math.min(this.buffer.length - this.length, channel.length - offset)
      this.buffer.set(channel.subarray(offset, offset + count), this.length)
      offset += count
      this.length += count
      if (this.first || this.length === this.buffer.length) this.flush()
    }
    return true
  }
}
registerProcessor('dotcraft-voice-capture', DotCraftVoiceCapture)
