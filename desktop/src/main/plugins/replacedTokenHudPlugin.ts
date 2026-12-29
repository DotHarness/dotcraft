import type { PluginListEntry } from './defaultBrowserPlugin'

const TOKEN_HUD_PLUGIN_ID = 'token-hud'
const BUNDLED_TOKEN_HUD_KEY = `${TOKEN_HUD_PLUGIN_ID}@dotcraft-bundled`

export function hasReplacedTokenHudPlugin(plugins: readonly PluginListEntry[]): boolean {
  return plugins.some((plugin) => plugin.key === BUNDLED_TOKEN_HUD_KEY && plugin.installed === true)
}

export async function removeReplacedTokenHudPlugin(
  client: { sendRequest(method: string, params?: unknown): Promise<unknown> }
): Promise<void> {
  await client.sendRequest('plugin/remove', { id: TOKEN_HUD_PLUGIN_ID })
}
