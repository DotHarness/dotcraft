import { render } from '@testing-library/react'
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { useComposerImageAttachmentRequest } from '../components/conversation/useComposerImageAttachmentRequest'
import { useUIStore } from '../stores/uiStore'

function Composer({ threadId, attach, side }: { threadId: string; attach: (image: unknown) => void; side?: boolean }) {
  useComposerImageAttachmentRequest(threadId, attach, !side)
  return null
}

it('gives a page image only to the draft of the chat that owns the page', () => {
  const main = vi.fn()
  const side = vi.fn()
  render(<><Composer threadId="main" attach={main} /><Composer threadId="side" attach={side} side /></>)
  const image = { dataUrl: 'data:image/png;base64,AAAA', mimeType: 'image/png', fileName: 'image.png' }

  act(() => useUIStore.getState().requestComposerImageAttachment({ ...image, threadId: 'side' }))
  expect(side).toHaveBeenCalledOnce()
  expect(main).not.toHaveBeenCalled()

  act(() => useUIStore.getState().requestComposerImageAttachment(image))
  expect(main).toHaveBeenCalledOnce()
  expect(side).toHaveBeenCalledOnce()
})
