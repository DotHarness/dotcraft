import type { WebContents, WebFrameMain } from 'electron'
import type { BrowserPageImage } from '../shared/viewer/browserFeedback'

function imageName(url: string): string {
  if (!/^https?:/i.test(url)) return 'image'
  const name = new URL(url).pathname.split('/').pop() ?? ''
  try { return decodeURIComponent(name) || 'image' } catch { return name }
}

export async function readPageImage(page: WebContents, frame: WebFrameMain | null, url: string): Promise<BrowserPageImage> {
  if (url.startsWith('data:')) return { dataUrl: url, name: 'image' }
  if (url.startsWith('blob:')) {
    const dataUrl: unknown = await frame?.executeJavaScript(`fetch(${JSON.stringify(url)}).then(response => response.blob()).then(blob => new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    }))`)
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) throw new Error('The image could not be read.')
    return { dataUrl, name: 'image' }
  }
  const { protocol, origin } = new URL(page.getURL())
  const headers = protocol === 'http:' || protocol === 'https:' ? { Referer: `${origin}/` } : undefined
  const response = await page.session.fetch(url, { headers })
  if (!response.ok) throw new Error(`The image could not be read (${response.status}).`)
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim() || 'application/octet-stream'
  const bytes = Buffer.from(await response.arrayBuffer())
  return { dataUrl: `data:${type};base64,${bytes.toString('base64')}`, name: imageName(url) }
}
