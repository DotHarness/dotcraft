import type { Atlas, Sample, Scene } from './scene'
import { updateMotion } from './motion'
import { createRenderer, type Prepared } from './webgl'

type Request =
  | { type: 'init'; canvas: OffscreenCanvas }
  | { type: 'output'; port: MessagePort | null }
  | { type: 'mirror'; enabled: boolean }
  | { type: 'throttle'; minFrameMs: number }
  | { type: 'prepare'; id: number; key: string; atlas?: Atlas; offsets: number[]; scale: number; samples: Sample[] }
  | { type: 'sample'; id: number; samples: Sample[] }
  | { type: 'stop' }
  | { type: 'scale'; id: number; scale: number }

let canvas: OffscreenCanvas
let renderer: ReturnType<typeof createRenderer>
let output: MessagePort | null = null
let mirror = true
let remoteScale = 1
let pending = false
let dirty = false
let current: Prepared | undefined
let activeId: number | undefined
let failed = false
let scale = 1
let frame = 0
let throttleTimer = 0
let minFrameMs = 0
let samples: Sample[] = []
const overrides = new Map<number, Sample>()
let ready = false

function cancelScheduled() {
  if (frame) {
    cancelAnimationFrame(frame)
    frame = 0
  }
  if (throttleTimer) {
    self.clearTimeout(throttleTimer)
    throttleTimer = 0
  }
}

function scheduleImmediate() {
  if (throttleTimer) {
    self.clearTimeout(throttleTimer)
    throttleTimer = 0
  }
  if (!frame) frame = requestAnimationFrame(tick)
}

function scheduleNext() {
  if (frame || throttleTimer) return
  if (minFrameMs > 0 && !output) {
    throttleTimer = self.setTimeout(() => {
      throttleTimer = 0
      if (current && !frame) frame = requestAnimationFrame(tick)
    }, minFrameMs)
    return
  }
  frame = requestAnimationFrame(tick)
}

function fail() {
  failed = true
  cancelScheduled()
  postMessage({ type: 'failed' })
}

function apply(scene: Scene, { index, pose, color }: Sample) {
  if (pose) scene.nodes.get(index)?.set(pose)
  if (color) scene.paints.get(index)?.set(color)
}

function draw(prepared: Prepared) {
  const { scene } = prepared
  updateMotion(scene.tracks, performance.timeOrigin + performance.now())
  if (scene.veil) for (const pose of scene.veiled) pose[6] = scene.veil[0]
  for (const sample of samples) {
    if (sample.override) overrides.set(sample.index, sample)
    else if (sample.override === false) overrides.delete(sample.index)
    else apply(scene, sample)
  }
  samples.length = 0
  for (const sample of overrides.values()) apply(scene, sample)
  renderer.draw(prepared, output && !mirror ? remoteScale : scale)
  if (!output) return
  dirty = true
  if (pending) return
  const image = canvas.transferToImageBitmap()
  output.postMessage(image, [image])
  pending = true
  dirty = false
  // Transferring the buffer clears it. Only the overlap needs the same pose on both displays.
  if (mirror) renderer.draw(prepared, scale)
}

function connect(port: MessagePort | null) {
  output?.close()
  output = port
  pending = dirty = false
  mirror = true
  if (!port) return
  remoteScale = scale
  port.onmessage = ({ data }) => {
    if (output !== port) return
    if (data === 'shown') pending = false
    else if (typeof data === 'number' && data > 0 && data <= 8) {
      remoteScale = data
      dirty = true
    }
    if (current && !pending && (dirty || current.scene.tracks.length)) scheduleImmediate()
  }
}

function tick() {
  frame = 0
  try {
    if (!current) return
    draw(current)
    if (!ready) {
      ready = true
      postMessage({ type: 'ready', id: activeId })
    }
    if (current.scene.tracks.length && (mirror || !pending)) scheduleNext()
  } catch {
    fail()
  }
}

self.onmessage = ({ data }: MessageEvent<Request>) => {
  try {
    if (failed) return
    if (data.type === 'init') {
      canvas = data.canvas
      canvas.addEventListener('webglcontextlost', fail)
      renderer = createRenderer(data.canvas)
      return
    }
    if (data.type === 'throttle') {
      minFrameMs = Math.max(0, data.minFrameMs)
      if (minFrameMs === 0 && throttleTimer && current) scheduleImmediate()
      return
    }
    if (data.type === 'output' || data.type === 'mirror') {
      if (data.type === 'output') connect(data.port)
      else mirror = data.enabled
      if (current) scheduleImmediate()
      return
    }
    if (data.type === 'prepare') {
      const next = renderer.prepare(data.key, data.atlas)
      if (!next) {
        // The previous scene stays on screen, with its own samples, until the atlas arrives.
        postMessage({ type: 'miss', id: data.id })
        return
      }
      cancelScheduled()
      overrides.clear()
      activeId = data.id
      current = next
      scale = data.scale
      ready = false
      const { tracks } = current.scene
      for (let i = 0; i < tracks.length; i++) tracks[i].offset = data.offsets[i]
      samples = data.samples
      draw(current)
      renderer.check()
    } else if (data.type === 'stop') {
      cancelScheduled()
      current = undefined
      activeId = undefined
      samples = []
      overrides.clear()
      return
    } else {
      if (data.id !== activeId || !current) return
      if (data.type === 'scale') scale = data.scale
      else samples.push(...data.samples)
    }
    scheduleImmediate()
  } catch {
    fail()
  } finally {
    if (data.type === 'prepare') data.atlas?.bitmap.close()
  }
}
