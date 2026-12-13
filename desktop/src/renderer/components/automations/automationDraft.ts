import { useUIStore } from '../../stores/uiStore'

export function stageAutomationCreationInWelcome(text: string): void {
  const ui = useUIStore.getState()
  const existing = ui.welcomeDraft
  ui.stageWelcomeDraft({
    text,
    segments: [{ type: 'text', value: text }],
    selectionStart: text.length,
    selectionEnd: text.length,
    images: [],
    files: [],
    mode: existing?.mode ?? 'agent',
    model: existing?.model || 'Default'
  })
}
