import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PetSurface } from '../pet/gpu/surface'
import { compileAtlas } from '../pet/gpu/atlas'
import { AcceleratedPet } from '../pet/gpu/AcceleratedPet'
import type { Atlas } from '../pet/gpu/scene'

vi.mock('../pet/gpu/atlas', () => ({ compileAtlas: vi.fn(), rigParts: '.dca-part-eyes' }))

function loop(startTime: number) {
  return {
    startTime, currentTime: 0, playbackRate: 1, playState: 'running', effect: { target: null },
    pause: vi.fn(), play: vi.fn()
  } as unknown as Animation
}

class Renderer {
  onmessage!: (event: { data: { type: string; id?: number } }) => void
  postMessage = vi.fn()
  terminate = vi.fn()
}

function setup() {
  Object.defineProperty(document, 'timeline', { configurable: true, value: { currentTime: 625 } })
  const worker = new Renderer()
  vi.stubGlobal('Worker', class { constructor() { return worker } })
  Object.defineProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen', {
    configurable: true, value: () => ({})
  })
  const surface = new PetSurface()
  const seat = document.createElement('div')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.getAnimations = () => []
  seat.append(svg)
  document.body.append(seat)
  return { worker, seat, svg, surface }
}

function atlas() {
  return { bitmap: { close: vi.fn() } } as unknown as Atlas
}

afterEach(() => {
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen')
  Reflect.deleteProperty(document, 'timeline')
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('Composer pet handoff', () => {
  it('drops a late outfit, ignores stale readiness and releases the renderer on context loss', async () => {
    const { worker, seat, svg, surface } = setup()
    const old = atlas()
    vi.mocked(compileAtlas).mockResolvedValueOnce(old)
    const clock = loop(100)
    const detach = surface.attach(svg, 'previous', [clock], seat)!
    detach()
    surface.attach(svg, 'current', [clock], seat)
    await Promise.resolve()
    expect(old.bitmap.close).toHaveBeenCalledOnce()
    const prepare = worker.postMessage.mock.calls.at(-1)![0]
    expect(prepare.key).toBe('current')
    worker.onmessage({ data: { type: 'ready', id: prepare.id - 1 } })
    expect(clock.pause).not.toHaveBeenCalled()
    worker.onmessage({ data: { type: 'ready', id: prepare.id } })
    worker.onmessage({ data: { type: 'failed' } })
    expect(clock.currentTime).toBe(525)
    expect(clock.play).toHaveBeenCalledOnce()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('projects without restarting the animation and only notifies the current output on failure', async () => {
    const { worker, seat, svg, surface } = setup()
    const clock = loop(100)
    vi.mocked(compileAtlas).mockResolvedValueOnce(atlas())
    surface.attach(svg, 'working', [clock], seat)
    await Promise.resolve()
    const { id } = worker.postMessage.mock.calls.at(-1)![0]
    worker.onmessage({ data: { type: 'ready', id } })
    const first = vi.fn(), second = vi.fn()
    const channel = new MessageChannel()
    try {
      surface.project(channel.port1, first)
      surface.mirror(false)
      surface.mirror(true)
      surface.disconnect()
      surface.project(channel.port2, second)
      expect(compileAtlas).toHaveBeenCalledOnce()
      expect(clock.play).not.toHaveBeenCalled()
      worker.onmessage({ data: { type: 'failed' } })
      expect(first).not.toHaveBeenCalled()
      expect(second).toHaveBeenCalledOnce()
      expect(clock.play).toHaveBeenCalledOnce()
    } finally {
      channel.port1.close()
      channel.port2.close()
    }
  })

  it('seeks paused source animations to the visible frame before a pose snapshot', async () => {
    const { worker, seat, svg, surface } = setup()
    const clock = loop(100)
    vi.mocked(compileAtlas).mockResolvedValueOnce(atlas())
    surface.attach(svg, 'working', [clock], seat)
    await Promise.resolve()
    const { id } = worker.postMessage.mock.calls.at(-1)![0]
    worker.onmessage({ data: { type: 'ready', id } })
    Object.assign(document.timeline, { currentTime: 2100 })
    svg.dispatchEvent(new Event('dca-before-pose-snapshot', { bubbles: true }))
    expect(clock.currentTime).toBe(2000)
    expect(clock.play).not.toHaveBeenCalled()
    surface.dispose()
  })

  it('keeps the visible figure following its source until the next pose is ready', async () => {
    const { worker, seat, svg, surface } = setup()
    const next = Promise.withResolvers<Atlas>()
    vi.mocked(compileAtlas).mockResolvedValueOnce(atlas()).mockReturnValueOnce(next.promise)
    surface.attach(svg, 'idle', [loop(100)], seat)
    await Promise.resolve()
    const idle = worker.postMessage.mock.calls.at(-1)![0].id
    worker.onmessage({ data: { type: 'ready', id: idle } })
    const sampled = () => vi.waitFor(() => {
      expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'sample', id: idle }))
    })
    worker.postMessage.mockClear()
    surface.refresh(svg, seat)
    surface.attach(svg, 'working', [loop(600)], seat)
    const working = worker.postMessage.mock.calls.at(-1)![0].id
    await sampled()
    worker.onmessage({ data: { type: 'miss', id: working } })
    worker.postMessage.mockClear()
    surface.refresh(svg, seat)
    await sampled()
    expect(worker.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'sample', id: working }))

    next.resolve(atlas())
    await vi.waitFor(() => {
      expect(worker.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'sample', id: working }))
    })
    surface.dispose()
  })

  it('preserves the animation phase across suspension and ignores stale detach callbacks', async () => {
    const { worker, seat, svg, surface } = setup()
    const clock = loop(150)
    vi.mocked(compileAtlas).mockResolvedValueOnce(atlas())
    const detach = surface.attach(svg, 'idle', [clock], seat)!
    await Promise.resolve()
    const first = worker.postMessage.mock.calls.findLast(([message]) => message.type === 'prepare')![0]
    worker.onmessage({ data: { type: 'ready', id: first.id } })
    clock.startTime = null
    surface.suspend(seat)
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'stop' })
    surface.attach(svg, 'working', [clock], seat)
    const next = worker.postMessage.mock.calls.at(-1)![0]
    detach()
    expect(next.offsets).toEqual(first.offsets)
    expect(clock.play).not.toHaveBeenCalled()
    worker.onmessage({ data: { type: 'ready', id: next.id } })
    expect(worker.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'sample', id: next.id }))
    surface.dispose()
  })

  it('reuses the renderer, resumes the original timeline and stops submitting on detach', async () => {
    const { worker, seat, svg, surface } = setup()
    const clock = loop(225)
    vi.mocked(compileAtlas).mockResolvedValueOnce(atlas())
    const detach = surface.attach(svg, 'default', [clock], seat)!
    await Promise.resolve()
    const prepare = worker.postMessage.mock.calls.at(-1)![0]
    worker.onmessage({ data: { type: 'ready', id: prepare.id } })
    expect(clock.pause).toHaveBeenCalledOnce()
    detach()
    expect(clock.currentTime).toBe(400)
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'stop' })
    const nextClock = loop(600)
    surface.attach(svg, 'default', [nextClock], seat)
    expect(worker.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'prepare', key: 'default', offsets: [performance.timeOrigin + 600]
    }), [])
    expect(compileAtlas).toHaveBeenCalledOnce()
    expect(worker.terminate).not.toHaveBeenCalled()
    surface.dispose()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })
})

it('prepares the pet again when its work story starts after the pose change', async () => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen', { configurable: true, value: () => ({}) })
  Object.defineProperty(SVGElement.prototype, 'width', { configurable: true, value: { baseVal: { value: 58 } } })
  vi.stubGlobal('CSSAnimation', class {})
  const attach = vi.spyOn(PetSurface.prototype, 'attach').mockReturnValue(undefined)
  let animations: Animation[] = []
  SVGElement.prototype.getAnimations = () => animations
  const { container, unmount } = render(
    <div data-pet-projection="">
      <div data-composer-mascot-motion="on">
        <AcceleratedPet><span className="dca-robot"><svg className="dca-canvas" /></span></AcceleratedPet>
      </div>
    </div>
  )
  try {
    await vi.waitFor(() => expect(attach).toHaveBeenCalledOnce())
    const story = { id: 'dca-work-story', playState: 'running', effect: { getTiming: () => ({ iterations: Infinity }) } } as unknown as Animation
    animations = [story]
    container.querySelector('.dca-robot')!.dispatchEvent(new Event('dca-work-story', { bubbles: true }))
    await vi.waitFor(() => expect(attach.mock.lastCall?.[2]).toEqual([story]))
  } finally {
    unmount()
    attach.mockRestore()
    Reflect.deleteProperty(SVGElement.prototype, 'width')
    Reflect.deleteProperty(SVGElement.prototype, 'getAnimations')
  }
})
