import type { ComposerMascotProps } from '@dotcraft/avatar/react'
import type { PetSurface } from './surface'

export type PetProjection = ComposerMascotProps['projection']

export function receivePetPort(receive: (port: MessagePort) => void) {
  const connect = (event: MessageEvent) => {
    if (event.source === window && event.data === 'desktop-pet:frames' && event.ports.length === 1) {
      receive(event.ports[0])
    }
  }
  window.addEventListener('message', connect)
  return () => window.removeEventListener('message', connect)
}

export class PetProjectionLink {
  private port?: MessagePort
  private surface?: PetSurface
  private owner?: HTMLElement
  private input?: PetProjection
  private gaze?: HTMLElement
  private setInput?: (value: PetProjection) => void
  private mirror = true
  private readonly stop = receivePetPort(port => {
    if (this.port) return port.close()
    this.port = port
    port.onmessage = ({ data }) => {
      if (this.port !== port) return
      if (data.type === 'pose') {
        this.input = data.pose
        this.setInput?.(data.pose)
      } else if (data.type === 'gaze') {
        this.gaze?.style.setProperty('--dca-gaze-x', String(data.x))
        this.gaze?.style.setProperty('--dca-gaze-y', String(data.y))
      } else if (data.type === 'fallback') this.close()
    }
    this.connect()
  })

  bind(root: HTMLElement, setInput: (value: PetProjection) => void) {
    this.owner = root
    this.setInput = setInput
    setInput(this.input)
    root.addEventListener('pet-renderer', this.connect)
    this.connect()
  }

  unbind() {
    if (this.surface) this.port?.postMessage({ type: 'replacing' })
    this.owner?.removeEventListener('pet-renderer', this.connect)
    this.gaze?.style.removeProperty('--dca-gaze-x')
    this.gaze?.style.removeProperty('--dca-gaze-y')
    this.gaze = undefined
    this.setInput?.(undefined)
    this.setInput = undefined
    this.owner = undefined
    this.surface?.disconnect()
    this.surface = undefined
  }

  showHome(visible: boolean) {
    this.mirror = visible
    this.surface?.mirror(visible)
  }

  private connect = () => {
    const seat = this.owner?.querySelector<HTMLElement>('[data-composer-mascot-motion] [data-pet-gpu]')
    const surface = seat && surfaces.get(seat)
    if (!this.port || !surface || !seat) return
    this.gaze = seat
    if (surface === this.surface) return
    const channel = new MessageChannel()
    if (!surface.project(channel.port1, () => this.port?.postMessage({ type: 'failed' }))) return
    this.surface?.disconnect()
    this.surface = surface
    surface.mirror(this.mirror)
    this.port.postMessage({ type: 'output' }, [channel.port2])
  }

  close() {
    this.stop()
    this.port?.close()
    this.port = undefined
    this.unbind()
    this.input = undefined
  }
}

export const surfaces = new WeakMap<HTMLElement, PetSurface>()
