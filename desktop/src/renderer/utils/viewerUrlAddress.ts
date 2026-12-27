const VIEWER_SCHEME = 'dotcraft-viewer'
const VIEWER_HOST = 'workspace'
const HTML_FILE_EXT_RE = /\.html?$/i

export function isHtmlFilePath(filePath: string): boolean {
  return HTML_FILE_EXT_RE.test(filePath)
}

export function viewerUrlToLocalPath(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== `${VIEWER_SCHEME}:` || parsed.hostname !== VIEWER_HOST) return null
    const decoded = parsed.pathname
      .split('/')
      .map((segment) => decodeURIComponent(segment))
      .join('/')
    return /^\/[A-Za-z]:\//.test(decoded) ? decoded.slice(1) : decoded
  } catch {
    return null
  }
}

export function formatBrowserAddress(rawUrl: string): string {
  const localPath = viewerUrlToLocalPath(rawUrl)
  if (!localPath) return rawUrl
  try {
    const parsed = new URL(rawUrl)
    return `${localPath}${parsed.search}${parsed.hash}`
  } catch {
    return localPath
  }
}
