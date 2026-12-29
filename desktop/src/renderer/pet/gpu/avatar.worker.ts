import type { Atlas, Sample, Scene } from './scene'
import { updateMotion } from './motion'
import { createRenderer, type Prepared } from './webgl'

type Request =
  | { type: 'init'; canvas: OffscreenCanvas }
  | { type: 'prepare'; id: number; key: string; atlas?: Atlas; offsets: number[]; scale: number; samples: Sample[] }
  | { type: 'sample'; id: number; samples: Sample[] }
  | { type: 'stop'; id: number }
  | { type: 'scale'; id: number; scale: number }

let renderer: ReturnType<typeof createRenderer>
let current: Prepared | undefined
let activeId: number | undefined
let failed = false
let scale = 1
let frame = 0
let samples: Sample[] = []
let ready = false

function fail() {
  failed = true
  cancelAnimationFrame(frame)
  postMessage({ type: 'failed' })
}

function apply(scene: Scene, updates: Sample[]) {
  for (const { index, pose, color } of updates) {
    if (pose) scene.nodes.get(index)?.set(pose)
    if (color) scene.paints.get(index)?.set(color)
  }
}

function draw(prepared: Prepared) {
  const { scene } = prepared
  updateMotion(scene.tracks, performance.timeOrigin + performance.now())
  if (scene.veil) for (const pose of scene.veiled) pose[6] = scene.veil[0]
  if (samples.length) {
    apply(scene, samples)
    samples = []
  }
  renderer.draw(prepared, scale)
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
    if (current.scene.tracks.length) frame = requestAnimationFrame(tick)
  } catch {
    fail()
  }
}

self.onmessage = ({ data }: MessageEvent<Request>) => {
  try {
    if (failed) return
    if (data.type === 'init') {
      data.canvas.addEventListener('webglcontextlost', fail)
      renderer = createRenderer(data.canvas)
      return
    }
    if (data.type === 'prepare') {
      cancelAnimationFrame(frame)
      frame = 0
      activeId = data.id
      current = renderer.prepare(data.key, data.atlas)
      if (!current) {
        postMessage({ type: 'miss', id: activeId })
        return
      }
      scale = data.scale
      ready = false
      const { tracks } = current.scene
      for (let i = 0; i < tracks.length; i++) tracks[i].offset = data.offsets[i]
      samples = data.samples
      draw(current)
      renderer.check()
    } else {
      if (data.id !== activeId || !current) return
      if (data.type === 'stop') {
        cancelAnimationFrame(frame)
        frame = 0
        current = undefined
        activeId = undefined
        samples = []
        return
      }
      if (data.type === 'scale') scale = data.scale
      else samples.push(...data.samples)
    }
    if (!frame) frame = requestAnimationFrame(tick)
  } catch {
    fail()
  } finally {
    if (data.type === 'prepare') data.atlas?.bitmap.close()
  }
}
