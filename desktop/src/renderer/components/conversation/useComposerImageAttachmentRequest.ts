import { useEffect, useRef } from 'react'
import { useUIStore, type ComposerImageAttachmentRequest } from '../../stores/uiStore'

export function useComposerImageAttachmentRequest(
  threadId: string,
  attach: (image: ComposerImageAttachmentRequest) => void,
  takesUnaddressed = true
): void {
  const request = useUIStore((s) => s.composerImageAttachmentRequest)
  const attachRef = useRef(attach)
  attachRef.current = attach

  useEffect(() => {
    if (!request) return
    const target = request.image.threadId
    if (target === undefined ? !takesUnaddressed : target !== threadId) return
    const image = useUIStore.getState().consumeComposerImageAttachmentRequest()
    if (image) attachRef.current(image)
  }, [request, takesUnaddressed, threadId])
}
