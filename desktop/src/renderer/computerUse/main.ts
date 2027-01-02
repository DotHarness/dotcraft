import type { ComputerUseOverlayApi } from '../../shared/computerUseOverlay'
import { createComputerUseOverlay } from './computerUseOverlay'

const { computerUseOverlay: host } = (window as unknown as { api: { computerUseOverlay: ComputerUseOverlayApi } }).api
const overlay = createComputerUseOverlay(document.body, host.cursorArrived)

host.onState((state) => {
  document.documentElement.dataset.reduceMotion = state.reduceMotion
  overlay.update(state)
})
host.ready()
