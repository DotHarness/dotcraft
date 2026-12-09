# Plugin marketplaces

A plugin marketplace is a catalog you add yourself. Once it's added, its plugins show up on the Plugins page and you browse and install them like any other.

![A plugin installed once from a marketplace is available in every workspace](/plugin-marketplace-flow.svg)

A marketplace is added to DotCraft once, and a plugin you install from it is available in every workspace.

## Add a marketplace

1. Open **Plugins** in DotCraft Desktop.
2. Open the menu beside **Create**, then select **Add marketplace**.
3. Enter the marketplace source.
4. Select **Add marketplace**.

DotCraft loads the catalog and shows its plugins on the Plugins page.

### Choose a source

| Source | Example | When to use it |
|---|---|---|
| **GitHub repository** | `owner/repo` | The shortest way to add a repository hosted on GitHub |
| **Git URL** | `https://host/team/plugins.git` | Public, private, or self-hosted Git repositories |
| **Local folder** | Select **Browse** | A marketplace you're developing or maintaining on this computer |

**Browse** appears only when Desktop is using a local workspace. A Git source follows the repository's default branch unless you set a branch, tag, or commit in **Git ref**. Use **Sparse paths** only when the repository owner tells you to download specific folders, one repository path per line. Most marketplaces don't need it.

Marketplaces published for Codex, Claude Code, or Cursor add the same way, and their plugins install as they are. A plugin's detail page lists any part DotCraft doesn't load, such as apps or commands.

To build and distribute a marketplace of your own, see the [Plugin Market guide](../extend/plugin-market).

## Install a plugin from a marketplace

Installing works the same as any other plugin: choose **Marketplaces** in the publisher filter on the Plugins page, open the plugin you want, select **Install**, and confirm with **Add to DotCraft**. The full walkthrough is in [Plugins and tools](./plugins-tools).

## Refresh and remove

DotCraft checks for marketplace updates in the background after startup and updates installed marketplace plugins. A trusted .NET plugin stays trusted when it updates from its original source.

To pick up a publisher's changes right away, select **Refresh** in the Plugins toolbar to update all marketplace catalogs, including the default marketplace, and the plugins installed from them. To update just one marketplace, choose **Marketplaces** in the publisher filter, find its heading, open **Marketplace actions**, and select **Refresh**. If an update fails, the previous version stays installed.

**Remove**, in the same **Marketplace actions** menu, drops the marketplace. Its catalog disappears from DotCraft, and plugins you already installed stay until you uninstall them.

> [!CAUTION]
> Add marketplaces only from sources you trust. Check a plugin's publisher, the permissions it asks for, and its links before installing it.

## Related docs

- [Plugins and tools](./plugins-tools) — the full path for installing, managing, and creating plugins
- [Security](../self-hosting/security) — bound what a plugin's tools can do with the workspace boundary, approvals, and command rules
