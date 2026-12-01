import { BrowserUseBackendError } from '../browserUseBackendServer'
import type { PageTab } from './pageTab'

type Rect = { x: number; y: number; width: number; height: number }
type LayoutMetrics = {
  cssContentSize: Rect
  cssVisualViewport: { pageX: number; pageY: number; clientWidth: number; clientHeight: number }
}

const IMAGE = { format: 'jpeg', quality: 80 } as const

function cropOf(params: Record<string, unknown>): Rect | undefined {
  const values = [params.cropX, params.cropY, params.cropWidth, params.cropHeight].map(Number)
  if (!values.some(Number.isFinite)) return undefined
  if (!values.every(Number.isFinite)) throw BrowserUseBackendError.invalidArgument('tab_screenshot crop fields must all be finite numbers.')
  const [x, y, width, height] = values
  return { x, y, width, height }
}

function clipOf(source: Rect, scale: number): Rect & { scale: number } {
  return {
    x: Math.max(0, source.x), y: Math.max(0, source.y),
    width: Math.max(1, source.width), height: Math.max(1, source.height), scale
  }
}

// A scale of 1/devicePixelRatio keeps image pixels equal to the CSS pixels coordinate input uses.
async function cssPixelScale(tab: PageTab): Promise<number> {
  const result = await tab.cdp<{ result?: { value?: unknown } }>('Runtime.evaluate', {
    expression: 'window.devicePixelRatio',
    returnByValue: true
  }).catch(() => undefined)
  const ratio = result?.result?.value
  return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? 1 / ratio : 1
}

export async function captureScreenshot(tab: PageTab, params: Record<string, unknown>): Promise<{ data: string }> {
  const crop = cropOf(params)
  const metrics = await tab.cdp<LayoutMetrics>('Page.getLayoutMetrics')
  const scale = await cssPixelScale(tab)
  const capture = crop || params.fullPage === true
    ? { ...IMAGE, captureBeyondViewport: true, clip: clipOf(crop ?? metrics.cssContentSize, scale) }
    : {
        ...IMAGE,
        clip: clipOf({
          x: metrics.cssVisualViewport.pageX,
          y: metrics.cssVisualViewport.pageY,
          width: metrics.cssVisualViewport.clientWidth,
          height: metrics.cssVisualViewport.clientHeight
        }, scale)
      }
  const result = await tab.cdp<{ data?: unknown }>('Page.captureScreenshot', capture)
  if (typeof result.data !== 'string' || !result.data) {
    throw new Error(`Page.captureScreenshot returned no data for tab ${tab.id}.`)
  }
  return { data: result.data }
}
