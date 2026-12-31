import { compileAtlas } from './atlas'
import { liveMotion } from './liveMotion'
import type { Atlas } from './scene'
import { surfaces } from './projection'

interface Request {
  id: number
  svg: SVGSVGElement
  key: string
  animations: Animation[]
  offsets: number[]
  seat: HTMLElement
  live: ReturnType<typeof liveMotion>
}

export class PetSurface {
  private session?: { canvas: HTMLCanvasElement; worker: Worker }
  private minFrameMs = 0
  private active?: Request
  private shown?: Request['live']
  private sequence = 0
  private failed = false
  private clocks = new Map<Animation, number>()

  private start() {
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    const offscreen = canvas.transferControlToOffscreen()
    const worker = new Worker(new URL('./avatar.worker.ts', import.meta.url), { type: 'module' })
    this.session = { canvas, worker }
    worker.onerror = this.fail
    worker.onmessageerror = this.fail
    worker.onmessage = ({ data }) => {
      if (data.type === 'failed') return this.fail()
      const request = this.active
      if (!request || request.id !== data.id || !request.svg.isConnected) return
      if (data.type === 'miss') void this.upload(request)
      if (data.type === 'ready') {
        const { seat, animations, offsets } = request
        for (let i = 0; i < animations.length; i++) {
          const animation = animations[i]
          if (animation.playState === 'running') {
            this.clocks.set(animation, offsets[i])
            animation.pause()
          }
        }
        seat.dataset.petGpu = 'active'
        surfaces.set(seat, this)
        if (seat.closest('[data-pet-owner]')) seat.dispatchEvent(new Event('pet-renderer', { bubbles: true }))
        this.follow(request)
      }
    }
    worker.postMessage({ type: 'init', canvas: offscreen }, [offscreen])
    if (this.minFrameMs > 0) worker.postMessage({ type: 'throttle', minFrameMs: this.minFrameMs })
    return this.session
  }

  private send(request: Request, atlas?: Atlas) {
    const { id, key, offsets, live } = request
    this.session!.worker.postMessage(
      { type: 'prepare', id, key, offsets, scale: window.devicePixelRatio, samples: live.capture(true), atlas },
      atlas ? [atlas.bitmap] : []
    )
  }

  private follow({ id, live }: Request) {
    if (this.shown === live) return
    this.shown?.stop()
    this.shown = live
    live.start(samples => this.session?.worker.postMessage({ type: 'sample', id, samples }))
  }

  private async upload(request: Request) {
    const id = request.id
    const isCurrent = () => this.active === request && request.id === id && request.svg.isConnected
    try {
      const atlas = await compileAtlas(request.svg, request.animations)
      if (!isCurrent()) {
        atlas.bitmap.close()
        return
      }
      this.send(request, atlas)
      this.follow(request)
    } catch {
      if (isCurrent()) this.fail()
    }
  }

  private outputFailed?: () => void

  project(port: MessagePort, failed: () => void) {
    if (!this.session) return false
    this.outputFailed = failed
    this.session.worker.postMessage({ type: 'output', port }, [port])
    return true
  }

  mirror(enabled: boolean) {
    this.session?.worker.postMessage({ type: 'mirror', enabled })
  }

  disconnect() {
    this.outputFailed = undefined
    this.session?.worker.postMessage({ type: 'output', port: null })
  }

  setMinFrameMs(ms: number) {
    const next = Math.max(0, ms)
    if (next === this.minFrameMs) return
    this.minFrameMs = next
    this.session?.worker.postMessage({ type: 'throttle', minFrameMs: next })
  }

  suspend(seat: HTMLElement) {
    const request = this.active
    if (!request || request.seat !== seat) return
    this.stop()
    request.id = ++this.sequence
  }

  private stop() {
    this.shown?.stop()
    this.shown = undefined
    this.session?.worker.postMessage({ type: 'stop' })
  }

  refresh(svg: SVGSVGElement, seat: HTMLElement) {
    if (this.active?.seat !== seat) return false
    this.shown?.bridge()
    const canvas = this.session?.canvas
    if (canvas && canvas.parentElement !== svg.parentElement) {
      svg.parentElement!.append(canvas)
    }
    return !!this.shown
  }

  owns(animation: Animation) {
    return this.clocks.has(animation)
  }

  attach(svg: SVGSVGElement, key: string, animations: Animation[], seat: HTMLElement) {
    if (this.failed || (this.active && this.active.seat !== seat)) return
    for (const animation of this.clocks.keys()) {
      if (!animations.includes(animation)) this.syncClock(animation, true)
    }
    const offsets = animations.map(a => this.clocks.get(a) ??
      performance.timeOrigin + Number(a.startTime ?? performance.now() - Number(a.currentTime)))
    const live = liveMotion(svg, animations, animation => {
      if (this.owns(animation)) this.syncClock(animation)
    })
    const request = { id: ++this.sequence, svg, key, offsets, animations, seat, live }
    if (!this.active) seat.addEventListener('dca-before-pose-snapshot', this.syncClocks)
    this.active = request
    try {
      const cold = !this.session
      const session = this.session ?? this.start()
      if (session.canvas.parentElement !== svg.parentElement) svg.parentElement!.append(session.canvas)
      if (cold) void this.upload(request)
      else this.send(request)
    } catch {
      this.fail()
    }
    return () => {
      if (this.active !== request) return
      this.detach()
    }
  }

  private syncClocks = () => {
    for (const animation of this.clocks.keys()) this.syncClock(animation)
  }

  private syncClock(animation: Animation, resume = false) {
    const offset = this.clocks.get(animation)!
    if (resume) this.clocks.delete(animation)
    if (animation.playState === 'idle' || (animation.effect as KeyframeEffect).target?.isConnected === false) return
    const now = performance.timeOrigin + (this.outputFailed ? performance.now() : Number(document.timeline.currentTime))
    animation.currentTime = (now - offset) * animation.playbackRate
    if (resume) animation.play()
  }

  private detach() {
    this.stop()
    this.session?.canvas.remove()
    const request = this.active
    this.active = undefined
    if (!request) return
    request.seat.removeEventListener('dca-before-pose-snapshot', this.syncClocks)
    surfaces.delete(request.seat)
    delete request.seat.dataset.petGpu
    for (const animation of this.clocks.keys()) this.syncClock(animation, true)
  }

  resize = () => {
    if (this.active) this.session?.worker.postMessage({ type: 'scale', id: this.active.id, scale: window.devicePixelRatio })
  }

  private fail = () => {
    this.failed = true
    this.outputFailed?.()
    this.dispose()
  }

  dispose() {
    this.outputFailed = undefined
    this.detach()
    this.session?.worker.terminate()
    this.session = undefined
  }
}
