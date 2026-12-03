export type ComposerWindow = Window & {
  __inputComposerFocus?: () => void
  __inputComposerPrefill?: (text: string) => boolean
}

export function focusComposer(): void {
  ;(window as ComposerWindow).__inputComposerFocus?.()
}

export function prefillComposer(text: string): boolean {
  return (window as ComposerWindow).__inputComposerPrefill?.(text) ?? false
}
