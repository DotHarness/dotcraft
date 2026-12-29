import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { receivePetPort } from '../../pet/gpu/projection'

const FIRST_FRAME_TIMEOUT_MS = 1600

export function usePetFrames(gaze: RefObject<HTMLElement | null>, mounted: boolean) {
  const display = useRef<HTMLSpanElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [port, setPort] = useState<MessagePort>()
  const [fallback, setFallback] = useState(false)
  const presented = useRef(false)
  useLayoutEffect(() => receivePetPort(setPort), [])

  useLayoutEffect(() => {
    if (fallback && !presented.current) {
      presented.current = true
      void window.api.desktopPet.command({ type: 'presented' })
    }
  }, [fallback])

  useLayoutEffect(() => {
    if (!mounted || !port || fallback) return
    let output: MessagePort | undefined
    let frame = 0
    let previous = ''
    const confirm = () => {
      presented.current = true
      void window.api.desktopPet.command({ type: 'presented' })
    }
    const fail = () => {
      clearTimeout(timeout)
      output?.close()
      output = undefined
      port.postMessage({ type: 'fallback' })
      setFallback(true)
    }
    let timeout = setTimeout(fail, FIRST_FRAME_TIMEOUT_MS)
    const resize = () => output?.postMessage(window.devicePixelRatio)
    port.onmessageerror = fail
    port.onmessage = event => {
      if (event.data.type === 'failed') return fail()
      if (event.data.type === 'replacing') {
        output?.close()
        output = undefined
        clearTimeout(timeout)
        timeout = setTimeout(fail, FIRST_FRAME_TIMEOUT_MS)
        return
      }
      if (event.data.type !== 'output') return
      output?.close()
      const next = event.ports[0]
      output = next
      next.onmessageerror = fail
      next.onmessage = ({ data }) => {
        if (next !== output) {
          if (data instanceof ImageBitmap) data.close()
          return
        }
        clearTimeout(timeout)
        if (!(data instanceof ImageBitmap)) return fail()
        try {
          const context = canvas.current?.getContext('bitmaprenderer')
          if (!context) return fail()
          context.transferFromImageBitmap(data)
          next.postMessage('shown')
          if (!presented.current && !frame) frame = requestAnimationFrame(confirm)
        } catch {
          fail()
        } finally {
          data.close()
        }
      }
      resize()
    }
    const observer = new MutationObserver(() => {
      const style = gaze.current?.style
      const x = Number(style?.getPropertyValue('--dca-gaze-x') || 0)
      const y = Number(style?.getPropertyValue('--dca-gaze-y') || 0)
      const key = x + ':' + y
      if (key === previous) return
      previous = key
      port.postMessage({ type: 'gaze', x, y })
    })
    if (gaze.current) observer.observe(gaze.current, { attributes: true, attributeFilter: ['style'] })
    window.addEventListener('resize', resize)
    return () => {
      clearTimeout(timeout)
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', resize)
      port.close()
      output?.close()
    }
  }, [port, gaze, mounted, fallback])
  return { port: mounted && !fallback ? port : undefined, display, canvas, fallback }
}
