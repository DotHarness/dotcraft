import { useEffect, useMemo, useRef } from 'react'

const CHOICE_CONFIRM_MS = 180

export interface ChoiceConfirmation {
  isPending: () => boolean
  start: (questionKey: string) => void
  cancel: () => void
}

export function useChoiceConfirmation(onConfirm: (questionKey: string) => void): ChoiceConfirmation {
  const timerRef = useRef<number | null>(null)
  const onConfirmRef = useRef(onConfirm)
  onConfirmRef.current = onConfirm

  const confirmation = useMemo<ChoiceConfirmation>(() => {
    const cancel = (): void => {
      if (timerRef.current === null) return
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    return {
      isPending: () => timerRef.current !== null,
      start: (questionKey) => {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null
          onConfirmRef.current(questionKey)
        }, CHOICE_CONFIRM_MS)
      },
      cancel
    }
  }, [])

  useEffect(() => confirmation.cancel, [confirmation])

  return confirmation
}
