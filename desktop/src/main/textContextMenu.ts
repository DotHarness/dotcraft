import { BrowserWindow, Menu, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { translate, type AppLocale } from '../shared/locales'
import { textMenuEntries, type TextContextMenuRequest, type TextMenuCommand } from '../shared/textContextMenu'

export function showTextContextMenu(
  sender: WebContents,
  request: TextContextMenuRequest,
  locale: AppLocale,
  openExternal: (url: string) => Promise<void>,
): Promise<void> {
  if (!request || !Number.isFinite(request.x) || !Number.isFinite(request.y) ||
    typeof request.selectionText !== 'string') return Promise.reject(new Error('Invalid text menu request'))
  if (sender.isDestroyed()) return Promise.resolve()
  const window = BrowserWindow.fromWebContents(sender)
  if (!window || window.isDestroyed() || window.webContents !== sender) return Promise.resolve()
  let action: Promise<void> = Promise.resolve()
  let actionError: unknown
  const run = (command: TextMenuCommand): void => {
    if (command === 'searchGoogle') {
      const url = new URL('https://www.google.com/search')
      url.searchParams.set('q', request.selectionText)
      action = openExternal(url.toString()).catch((error: unknown) => { actionError = error })
    } else if (!sender.isDestroyed()) {
      sender[command]()
    }
  }
  const items = textMenuEntries(request, process.platform).map((entry): MenuItemConstructorOptions =>
    entry === 'separator' ? { type: 'separator' } : {
      label: translate(locale, entry.labelKey),
      enabled: entry.enabled,
      ...(entry.accelerator ? { accelerator: entry.accelerator, registerAccelerator: false } : {}),
      click: () => run(entry.command),
    })
  if (items.length === 0) return Promise.resolve()
  const menu = Menu.buildFromTemplate(items)
  return new Promise<void>((resolve, reject) => {
    const finish = (): void => {
      sender.removeListener('destroyed', finish)
      void action.then(() => { if (actionError) reject(actionError); else resolve() })
    }
    sender.once('destroyed', finish)
    const zoom = sender.getZoomFactor()
    try {
      menu.popup({ window, x: Math.round(request.x * zoom), y: Math.round(request.y * zoom), callback: finish })
    } catch (error) {
      sender.removeListener('destroyed', finish)
      reject(error)
    }
  })
}
