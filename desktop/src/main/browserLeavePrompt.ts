import { dialog, type BrowserWindow } from 'electron'
import { translate, type AppLocale } from '../shared/locales'

export function confirmLeavePage(win: BrowserWindow, locale: AppLocale): boolean {
  return dialog.showMessageBoxSync(win, {
    type: 'question',
    message: translate(locale, 'viewer.browser.leaveTitle'),
    detail: translate(locale, 'viewer.browser.leaveDetail'),
    buttons: [translate(locale, 'viewer.browser.leave'), translate(locale, 'viewer.browser.stay')],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  }) === 0
}
