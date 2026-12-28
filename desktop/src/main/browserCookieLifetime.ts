import type { Session } from 'electron'

const COOKIE_LIFETIME_SECONDS = 30 * 24 * 60 * 60

function withLifetime(setCookie: string): string {
  return /;\s*(?:expires|max-age)\s*=/i.test(setCookie) ? setCookie : `${setCookie}; Max-Age=${COOKIE_LIFETIME_SECONDS}`
}

/** Chromium drops cookies without an expiry when the app quits, so each one gets a bounded lifetime instead. */
export function keepCookiesAcrossRestarts(target: Session): void {
  target.webRequest.onHeadersReceived(({ responseHeaders }, callback) => {
    const name = Object.keys(responseHeaders ?? {}).find(key => key.toLowerCase() === 'set-cookie')
    if (!responseHeaders || !name) return callback({})
    callback({ responseHeaders: { ...responseHeaders, [name]: responseHeaders[name].map(withLifetime) } })
  })
  // Cookies from response headers already have an expiry here, so this covers the ones page script sets. A cross-site
  // cookie is skipped, because it may be partitioned and setting it again would expose it outside its partition.
  target.cookies.on('changed', async (_event, cookie, _cause, removed) => {
    const { name, value, domain, path = '/', secure, httpOnly, hostOnly, sameSite } = cookie
    if (removed || !cookie.session || !domain || sameSite === 'no_restriction') return
    try {
      const current = await target.cookies.get({ name, domain, path, session: true })
      if (!current.some(item => item.value === value && item.domain === domain)) return
      await target.cookies.set({
        url: `${secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${path}`,
        name, value, path, secure, httpOnly, sameSite,
        ...(hostOnly ? {} : { domain }),
        expirationDate: Date.now() / 1000 + COOKIE_LIFETIME_SECONDS
      })
    } catch {
      console.warn('A browser cookie could not be kept for the next start.')
    }
  })
}
