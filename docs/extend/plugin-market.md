# Plugin Market

This page targets plugin publishers, integrators, and self-hosted operators. It defines the marketplace document, supported sources, and lifecycle exposed by DotCraft.

For instructions on adding and using a marketplace in Desktop, see [Plugin marketplaces](../guide/plugin-marketplaces).

## Repository layout

A marketplace repository contains one catalog and one or more plugin directories:

```text
marketplace-root/
├── .craft/
│   └── plugins/
│       └── marketplace.json
└── plugins/
    └── example-plugin/
        └── .craft-plugin/
            └── plugin.json
```

DotCraft uses the first catalog it finds in the marketplace root, unless the configuration sets `MarketplacePath`:

1. `.craft/plugins/marketplace.json`
2. `.agents/plugins/marketplace.json`
3. `.claude-plugin/marketplace.json`
4. `.cursor-plugin/marketplace.json`

A marketplace published for Codex, Claude Code, or Cursor therefore adds unchanged. Each listed plugin is a directory with a manifest from [Plugin manifest](./plugin-manifest).

## Marketplace document

```json
{
  "name": "example-marketplace",
  "interface": {
    "displayName": "Example Plugins"
  },
  "plugins": [
    {
      "name": "example-plugin",
      "source": {
        "source": "local",
        "path": "./plugins/example-plugin"
      },
      "policy": {
        "installation": "AVAILABLE",
        "authentication": "ON_INSTALL"
      }
    }
  ]
}
```

| Field | Type | Required | Default |
|---|---|---|---|
| `name` | string | yes | — |
| `interface` | object | no | `{}` |
| `interface.displayName` | string | no | Marketplace `name` |
| `plugins` | array | yes | — |
| `plugins[].name` | string | yes | — |
| `plugins[].source` | string or object | yes | — |
| `plugins[].source.source` | `"local"`, `"url"`, or `"git-subdir"` | yes | — |
| `plugins[].source.path` | string | for `local` and `git-subdir` | — |
| `plugins[].source.url` | string | for `url` and `git-subdir` | — |
| `plugins[].source.ref`, `plugins[].source.sha` | string | no | Default branch |
| `plugins[].policy` | object | no | `{}` |
| `plugins[].policy.installation` | `"AVAILABLE"`, `"INSTALLED_BY_DEFAULT"`, or `"NOT_AVAILABLE"` | no | `"AVAILABLE"` |
| `plugins[].policy.authentication` | `"ON_INSTALL"` | no | — |
| `plugins[].category` | string | no | — |

### Document rules

- `name` identifies the marketplace and must be a safe directory name.
- `interface.displayName` is the title shown in Desktop.
- Each plugin `name` must match the id in its manifest.
- A string `source` is a path, the same as `local`. `local` points to a directory inside the marketplace root.
- `url` points to a Git repository's root, or to `path` inside it. `git-subdir` points to `path` inside a repository. `url` uses the [Git source syntax](#git-source-syntax), and `sha` takes precedence over `ref`. Other kinds, such as `npm` or `github`, make only that entry unavailable.
- Every `path` stays inside the marketplace root or repository. A `local` path starts with `./`, except in a `.cursor-plugin/marketplace.json` document. A `url` or `git-subdir` path may omit `./`.
- `policy.installation` lists the plugin as installable unless it is `NOT_AVAILABLE`. DotCraft never installs a plugin on its own.
- `policy.authentication` is `ON_INSTALL` in the current publication format.
- `category` equals the plugin's `interface.category`.
- Plugin capabilities and install-page metadata belong in the plugin manifest. When a plugin directory has no manifest, the entry's other fields are read as a `.codex-plugin/plugin.json` manifest and written into the installed copy.

## Marketplace sources

| Source type | Value | Behavior |
|---|---|---|
| **`git`** | Repository shorthand or Git URL | DotCraft checks out and validates the repository |
| **`local`** | Existing directory | DotCraft validates and reads the directory in place |
| **`archive`** | HTTPS archive URL or local archive file | DotCraft uses a cached extracted snapshot |

The Desktop add dialog accepts Git sources. Local sources are available only for local workspaces. Archive sources are available to host-provided or manually configured registries.

### Git source syntax

| Input | Result |
|---|---|
| `owner/repo` | GitHub repository on its default branch |
| `owner/repo@release` | GitHub repository at `release` |
| `https://host/team/repo.git` | HTTPS Git repository |
| `https://host/team/repo.git#release` | HTTPS Git repository at `release` |
| `ssh://git@host/team/repo.git` | SSH Git repository |
| `git@host:team/repo.git` | SCP-style SSH repository |

An explicit `Ref` overrides a reference embedded in the source. `SparsePaths` accepts repository-relative paths for Git sources only; absolute paths and `..` are rejected.

DotCraft rejects `file://` sources and web URLs with embedded credentials. Git operations run non-interactively and use credentials already configured on the host.

## Configuration

Marketplace sources are stored in the global configuration by default.

```json
{
  "Plugins": {
    "PluginRegistries": [
      {
        "Name": "example-marketplace",
        "SourceType": "git",
        "Url": "https://github.com/example/dotcraft-plugins.git",
        "Ref": "main",
        "SparsePaths": [
          ".craft/plugins",
          "plugins"
        ],
        "MarketplacePath": ".craft/plugins/marketplace.json"
      }
    ]
  }
}
```

When a source is added through Desktop or AppServer, `Name`, `LastUpdated`, and `LastRevision` are maintained from the validated source. For manual configuration, `Name` must match the marketplace document. See [Configuration](../configuration/plugins#plugins) for the complete field table and configuration precedence.

## Lifecycle

### Add

DotCraft fetches or opens the source, validates the marketplace document, records the source, and refreshes plugin discovery. Adding a marketplace does not install any plugin.

### Refresh

Refreshing fetches a Git source again, revalidates a local directory, or downloads a new archive snapshot. A failure in one marketplace does not prevent other marketplaces from refreshing.

Discovery reads only sources already available on disk. Listing plugins does not start a Git fetch. A `url` or `git-subdir` entry is listed from its own fields, and fetched when it is installed. Refresh fetches an installed one again.

### Install

Installing copies the selected plugin into `~/.craft/plugins/<id>`, where every workspace of that user discovers it, and validates its manifest. DotCraft loads enabled contributions through the normal plugin lifecycle. Catalog entries that are not installed, and installed plugins that are disabled, contribute no skills, tools, apps, servers, hooks, or Desktop extension UI.

### Remove

Removing a marketplace removes its configured source. Plugins already installed remain installed.

## AppServer operations

Clients must negotiate `capabilities.pluginMarketplaces` before calling marketplace methods.

| Method | Purpose |
|---|---|
| `marketplace/add` | Add and validate a Git or local marketplace |
| `marketplace/refresh` | Refresh one marketplace or all configured marketplaces |
| `marketplace/remove` | Remove a configured marketplace source |
| `plugin/list` | Return plugins together with marketplace grouping metadata |

See [AppServer Protocol](./protocols/appserver#plugin-marketplaces) for request and response payloads.

## Security boundaries

- Adding a marketplace trusts its catalog source; it does not execute plugin code.
- A marketplace path cannot escape its marketplace root.
- DotCraft does not store source credentials.
- A plugin contributes runtime behavior only after it is installed, and only in workspaces that have not turned it off.
- Tools, apps, and hooks retain their normal runtime checks. Enabling a Desktop extension executes its trusted renderer code and is the trust decision for that module.
- Installing or enabling a [.NET extension](./dotnet-extension-api) does not grant it managed execution trust. Its accepted plugin id and fingerprint need an explicit grant before any managed code loads.

## Contribute to the official marketplace

Anyone can propose a plugin for the [official marketplace](https://github.com/DotHarness/dotcraft-plugins) with a pull request. Ask `$plugin-creator` to prepare one, or do it yourself:

1. Run `dotcraft plugin verify --candidate <plugin-root> --for-publish` and fix every error. See [Plugin manifest](./plugin-manifest).
2. Fork the repository and copy the plugin to `plugins/<id>/`, without development artifacts. Include the built output of a Desktop or .NET plugin.
3. Add its entry to `.craft/plugins/marketplace.json`.
4. Open a pull request that covers the checklist in the repository's contributing guide.

CI runs the same verification on each plugin a pull request changes, and maintainers review the result. An update keeps the plugin `id` and increases `version`. A listing is a review result, not a sandbox or a security guarantee.

## Related docs

- [Plugin manifest](./plugin-manifest): the manifest fields and verification command.
- [Official DotCraft plugin marketplace](https://github.com/DotHarness/dotcraft-plugins) — a real marketplace repository to model yours on.
- [Desktop extensions](./desktop-extensions) — read this before publishing a plugin that ships a Desktop surface.
