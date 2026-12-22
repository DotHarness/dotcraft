/** Paths are the AppServer host's, which may use either separator regardless of this machine. */
function hostSeparator(path: string): '/' | '\\' {
  return path.includes('\\') && !path.includes('/') ? '\\' : '/'
}

export function joinHostPath(directory: string, name: string): string {
  const separator = hostSeparator(directory)
  return directory.replace(/[\\/]+$/, '') + separator + name
}

/** Case-folded because Windows hosts are case-insensitive. */
function comparablePath(path: string): string {
  const segments: string[] = []
  for (const segment of path.replace(/\\/g, '/').split('/')) {
    if (segment === '.' || (segment === '' && segments.length > 0)) continue
    if (segment === '..') segments.pop()
    else segments.push(segment)
  }
  return segments.join('/').toLowerCase()
}

export function isWithin(path: string, directory: string): boolean {
  return comparablePath(path).startsWith(`${comparablePath(directory)}/`)
}
