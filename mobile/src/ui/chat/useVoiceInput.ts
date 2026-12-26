import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useLayoutEffect, useMemo } from 'react'
import { AppState } from 'react-native'
import { useComputerLink, useComputerSelector, useMicrophone } from '../../app-state/SessionContext'
import { Dictation } from '../../core/dictation'
import type { ComputerState } from '../../core/state'
import { chosenTranscriber, type Transcriber } from '../../core/transcribers'

export interface VoiceInput {
  dictation: Dictation
  connected: boolean
  transcribers: Transcriber[]
  transcriber: Transcriber | null
  choose: (transcriber: Transcriber) => void
}

const NONE: Transcriber[] = []

/** Android's permission prompt puts the app in the background, so a start waiting on it goes on. */
export function finishRecording(dictation: Dictation): void {
  if (dictation.getState().phase !== 'starting') void dictation.finish()
}

/** Lives with the screen, so a composer that goes away and returns finds its dictation again. */
export function useVoiceInput(projectId: string, connected: boolean): VoiceInput {
  const microphone = useMicrophone()
  const link = useComputerLink()
  const dictation = useMemo(() => new Dictation(microphone, () => link.wire(projectId)), [link, microphone, projectId])
  const selectReady = useCallback((computer: ComputerState) => computer.models[projectId]?.transcribers ?? NONE, [projectId])
  const transcribers = useComputerSelector(selectReady)
  const choice = useComputerSelector((computer) => computer.computer.transcriberId)

  useLayoutEffect(() => {
    if (connected) dictation.reconnected()
    else finishRecording(dictation)
  }, [connected, dictation])

  useFocusEffect(useCallback(() => () => void dictation.finish(), [dictation]))

  useEffect(() => {
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active') finishRecording(dictation)
    })
    return () => {
      appState.remove()
      dictation.cancel()
    }
  }, [dictation])

  return {
    dictation,
    connected,
    transcribers,
    transcriber: chosenTranscriber(transcribers, choice),
    choose: (transcriber) => link.chooseTranscriber(transcriber.id),
  }
}
