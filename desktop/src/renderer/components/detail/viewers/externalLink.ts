const LINK_SCHEMES = /^(https?:|mailto:)/i

export function isExternalLink(url: string | undefined): url is string {
  return url !== undefined && LINK_SCHEMES.test(url)
}

export function openExternalLink(url: string): void {
  if (isExternalLink(url)) void window.api.shell.openExternal(url).catch(() => undefined)
}
