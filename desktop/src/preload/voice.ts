import { ipcRenderer } from 'electron'
import type { VoiceApi, VoiceRuntimeSnapshot, VoiceSessionEvent } from '../shared/voice'

export const voice: VoiceApi = {
  getMicrophonePermissionStatus: () => ipcRenderer.invoke('voice:get-microphone-permission-status'),
  requestMicrophonePermission: () => ipcRenderer.invoke('voice:request-microphone-permission'),
  openMicrophoneSettings: () => ipcRenderer.invoke('voice:open-microphone-settings'),
  getSnapshot: () => ipcRenderer.invoke('voice:get-snapshot'),
  installModel: () => ipcRenderer.invoke('voice:install-model'),
  cancelModelInstall: () => ipcRenderer.invoke('voice:cancel-model-install'),
  removeModel: () => ipcRenderer.invoke('voice:remove-model'),
  repairModel: () => ipcRenderer.invoke('voice:repair-model'),
  beginStream: (threadId, sampleRate) => ipcRenderer.invoke('voice:begin-stream', threadId, sampleRate),
  appendStream: (sessionId, pcm16) => ipcRenderer.send('voice:append-stream', sessionId, pcm16),
  finishStream: (input) => ipcRenderer.invoke('voice:finish-stream', input),
  submitTranscription: (input) => ipcRenderer.invoke('voice:submit-transcription', input),
  retryTranscription: (sessionId) => ipcRenderer.invoke('voice:retry-transcription', sessionId),
  discardSession: (sessionId) => ipcRenderer.invoke('voice:discard-session', sessionId),
  onSnapshot(listener) {
    const wrapped = (_event: Electron.IpcRendererEvent, snapshot: VoiceRuntimeSnapshot): void => listener(snapshot)
    ipcRenderer.on('voice:snapshot', wrapped)
    return () => ipcRenderer.removeListener('voice:snapshot', wrapped)
  },
  onSessionEvent(listener) {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: VoiceSessionEvent): void => listener(payload)
    ipcRenderer.on('voice:session-event', wrapped)
    return () => ipcRenderer.removeListener('voice:session-event', wrapped)
  }
}
