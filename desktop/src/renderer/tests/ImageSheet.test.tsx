import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { fileComments } from '../components/conversation/imagePreview/useImageComments'
import { ImageSheet } from '../components/detail/viewers/ImageSheet'
import styles from '../components/detail/viewers/spots/spots.module.css'
import { LocaleProvider } from '../contexts/LocaleContext'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('pans a zoomed image only during a primary drag outside Comment mode', async () => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(500)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600)
  const path = 'chart.png'
  render(
    <LocaleProvider loadSettings={false}>
      <ImageSheet src={path} alt="Chart" path={path} comments={fileComments(path, true)} onError={vi.fn()} />
    </LocaleProvider>
  )
  const image = screen.getByAltText('Chart')
  Object.defineProperties(image, { naturalWidth: { value: 900 }, naturalHeight: { value: 400 } })
  image.setPointerCapture = vi.fn()
  fireEvent.load(image)
  const scroller = image.closest(`.${styles.scroller}`)!
  const mouse = { pointerType: 'mouse', pointerId: 1, button: 0 }
  const drag = (pointer = mouse) => {
    const start = scroller.scrollLeft
    fireEvent.pointerDown(image, { ...pointer, clientX: 100 })
    fireEvent.pointerMove(image, { ...pointer, clientX: 60 })
    fireEvent.pointerUp(image, pointer)
    fireEvent.pointerMove(image, { ...pointer, clientX: 20 })
    return scroller.scrollLeft - start
  }

  expect(drag()).toBe(0)
  fireEvent.wheel(image, { ctrlKey: true, deltaY: -60 })
  expect(drag({ ...mouse, button: 2 })).toBe(0)
  expect(drag({ ...mouse, pointerType: 'touch' })).toBe(0)
  expect(drag()).toBe(40)

  fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
  await screen.findByRole('button', { name: 'Comment', pressed: true })
  expect(drag()).toBe(0)
})
