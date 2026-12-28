const LOOPBACK_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?=[/?#]|$)/i
const IP_OR_PORT_HOST = /^(?:\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?|\[[\da-f:.]+\](?::\d+)?|[a-z\d-]+:\d+)(?=[/?#]|$)/i
const SCHEME = /^(?:[a-z][a-z\d+.-]*:\/\/|(?:about|mailto|tel):)/i
const FILE_NAME = /\.(?:[cm]?[jt]sx?|json|html?|css|txt|ya?ml|toml|xml|log|csv|pdf|png|jpe?g|svg|exe|dll)$/i
const LOCAL_PATH = /^(?:[a-z]:[\\/]|[\\/])/i

export function addressKind(input: string): 'strong' | 'weak' | null {
  const value = input.trim()
  if (SCHEME.test(value)) return 'strong'
  if (!value || /\s/.test(value)) return null
  if (LOOPBACK_HOST.test(value) || IP_OR_PORT_HOST.test(value) || /^www\./i.test(value)) return 'strong'
  if (FILE_NAME.test(value.split(/[/?#]/, 1)[0])) return null
  return /^[^/\\?#@]+\.\p{L}{2,}(?::\d+)?(?:[/?#].*)?$/u.test(value) ? 'weak' : null
}

/** Turns address-field text into a URL: an address as typed, or a web search for anything else. */
export function resolveAddressInput(input: string): string {
  const value = input.trim()
  if (!value || SCHEME.test(value) || LOCAL_PATH.test(value)) return value
  if (LOOPBACK_HOST.test(value) || IP_OR_PORT_HOST.test(value)) return `http://${value}`
  if (addressKind(value)) return `https://${value}`
  return webSearchUrl(value)
}

export function webSearchUrl(query: string): string {
  const url = new URL('https://www.google.com/search')
  url.searchParams.set('q', query)
  return url.toString()
}
