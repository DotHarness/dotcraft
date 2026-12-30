export interface DesktopPluginSource {
  sourceKey: string
  workspacePath: string
  remote: boolean
  supported: boolean
  trusted: boolean
}

export interface DesktopPluginCatalog {
  sourceKey: string
  plugins: { id: string; revision: string }[]
}
