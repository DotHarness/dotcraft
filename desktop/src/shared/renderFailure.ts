export const RENDER_FAILURE_CHANNEL = 'window:uncaught-render-error'

const MAX_FRAMES = 10
const errorTypes = new Set([
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'AggregateError'
])
const safeLocation = /^(?:main|index|chunk|react-dom|source):\d{1,8}:\d{1,8}$/

export interface RenderFailure {
  errorType: string
  reactCode?: number
  locations: string[]
}

export function sanitizeRenderFailure(failure: RenderFailure): RenderFailure {
  const { errorType, reactCode, locations } = failure
  return {
    errorType: errorTypes.has(errorType) ? errorType : 'Unknown',
    reactCode: reactCode !== undefined && Number.isInteger(reactCode) && reactCode > 0 && reactCode < 1000 ? reactCode : undefined,
    locations: Array.isArray(locations)
      ? locations.slice(0, MAX_FRAMES).filter(location => typeof location === 'string' && safeLocation.test(location))
      : []
  }
}

export function describeRenderFailure(error: unknown): RenderFailure {
  if (!(error instanceof Error)) return { errorType: 'Unknown', locations: [] }

  const locations: string[] = []
  const frames = typeof error.stack === 'string' ? error.stack.split('\n', MAX_FRAMES + 1).slice(1) : []
  for (const frame of frames) {
    const match = frame.match(/^\s+at (?:.* \()?(\S+):(\d+:\d+)\)?$/)
    if (!match) continue
    const [, url, position] = match
    const bundle = url.match(/^file:\/\/\/[^?#]+\/renderer\/assets\/(?:(main|index)-)?[\w.-]+\.js$/)
    if (bundle) {
      locations.push((bundle[1] ?? 'chunk') + ':' + position)
    } else if (/^http:\/\/localhost:\d+\/[^?#]+\.[jt]sx?(\?[^#]*)?$/.test(url)) {
      locations.push((url.includes('/react-dom_client.js') ? 'react-dom:' : 'source:') + position)
    }
  }

  const code = /^Minified React error #(\d{1,3})(?:;|$)/.exec(error.message)
  let reactCode = code ? Number(code[1]) : undefined
  if (/^Maximum update depth exceeded\./.test(error.message)) reactCode = 185
  return sanitizeRenderFailure({ errorType: error.name, reactCode, locations })
}
