import { contextBridge, ipcRenderer } from 'electron'
import type { ComputerUseOverlayApi, ComputerUseOverlayState } from '../shared/computerUseOverlay'

// Sandboxed preloads cannot require shared chunks, so this bridge imports only types.
const computerUseOverlay: ComputerUseOverlayApi = {
  ready: () => ipcRenderer.send('computer-use-overlay:ready'),
  cursorArrived: (moveSequence) => ipcRenderer.send('computer-use-overlay:arrived', moveSequence),
  onState: (callback) => {
    ipcRenderer.on('computer-use-overlay:state', (_event, state: ComputerUseOverlayState) => callback(state))
  }
}

contextBridge.exposeInMainWorld('api', { computerUseOverlay })
