import { useUIStore } from '../../stores/uiStore'

export function stageAutomationCreationInWelcome(text: string): void {
  useUIStore.getState().stageWelcomeDraft({
    text,
    segments: [{ type: 'text', value: text }],
    selectionStart: text.length,
    selectionEnd: text.length,
    images: [],
    files: []
  })
}
