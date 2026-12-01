import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import nodeProcess from 'node:process'
import { pathToFileURL } from 'node:url'
import { checkBrowserSetup, parseBrowserSetupRequest, resolveChromePluginRoot, runChromeSetupScript } from '../chromeSetup'

function resolveBrowserClientPath(): string {
  const dev = join(app.getAppPath(), 'resources', 'browser', 'scripts', 'browser-client.mjs')
  if (existsSync(dev)) return pathToFileURL(dev).href
  const cwdDev = join(nodeProcess.cwd(), 'resources', 'browser', 'scripts', 'browser-client.mjs')
  if (existsSync(cwdDev)) return pathToFileURL(cwdDev).href

  const resourcesPath = nodeProcess.resourcesPath
  if (resourcesPath) {
    const packaged = join(resourcesPath, 'browser', 'scripts', 'browser-client.mjs')
    if (existsSync(packaged)) return pathToFileURL(packaged).href
  }

  return pathToFileURL(dev).href
}

export function createReplHostContext(workspacePath: string, browserSession: Record<string, unknown>): Record<string, unknown> {
  const chromePluginRoot = resolveChromePluginRoot(workspacePath)
  return {
    browserClientPath: resolveBrowserClientPath(),
    workspacePath, browserSession, chromePluginRoot, chromeScriptsPath: join(chromePluginRoot, 'scripts')
  }
}

export async function handleChromeHostCall(method: string, value: unknown, workspacePath: string): Promise<unknown> {
  const run = (script: string) => {
    const { browser } = parseBrowserSetupRequest(value)
    return runChromeSetupScript(workspacePath, script, [...(browser ? ['--browser', browser] : []), '--json'])
  }
  switch (method) {
    case 'chrome.checkSetup': return await checkBrowserSetup(workspacePath, parseBrowserSetupRequest(value).browser)
    case 'chrome.checkExtension': return await run('check-extension-installed.js')
    case 'chrome.checkNativeHost': return await run('check-native-host-manifest.js')
    default: throw new Error(`Unknown Node REPL host method: ${method}`)
  }
}
