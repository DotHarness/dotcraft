# DotCraft Plugin Registry Specification

| Field | Value |
|-------|-------|
| **Version** | 0.26.0 |
| **Status** | Draft |
| **Date** | 2026-12-27 |

Purpose: define the product and process contract for DotCraft plugin marketplaces. A marketplace lets DotCraft discover installable external integration plugins without bundling every integration in the DotCraft Desktop release package, and lets users and organizations add their own plugin sources.

## 1. Overview

A DotCraft plugin marketplace is a curated source repository. It contains:

- a marketplace index at `.craft/plugins/marketplace.json`;
- one plugin source directory per listed plugin, normally under `plugins/<pluginName>/`;
- CI validation that ensures marketplace entries point to valid plugin roots inside the repository.

The index controls discovery and ordering, while each plugin directory remains the source bundle that DotCraft installs. Marketplace entries do not define plugin runtime contributions. Skills, app descriptors, MCP/LSP descriptors, Desktop modules, assets, and path metadata are read from the plugin's manifest ([Plugin Architecture](plugin-architecture.md)) and referenced files.

Installing a marketplace plugin copies the verified plugin directory into the user-global root at `<craft-home>/plugins/<pluginName>`. DotCraft loads plugin contributions only after local installation.

Marketplace sources and installed plugins are recorded once for the user and are then available in every workspace.

## 2. Goals

- Decouple optional external integration plugins from DotCraft Desktop release packaging.
- Keep availability-critical DotCraft plugins bundled with the main Desktop package.
- Provide an official curated source marketplace for first-party installable plugins.
- Let users and organizations add additional marketplaces, including private mirrors and company-internal repositories, without editing configuration files by hand.
- Reuse the local plugin runtime model and plugin manifest contract.

## 3. Non-goals

- The marketplace is not a billing, rating, telemetry, or ranking system.
- The marketplace does not replace the plugin manifest.
- DotCraft does not load or execute plugin code directly from a remote source.
- The marketplace does not install native applications required by plugin integrations.
- DotCraft does not store, prompt for, or manage source credentials. Authentication is delegated to the host version control configuration.

## 4. Marketplace Document Contract

A marketplace's document is the first of these that exists in its root, unless its configuration overrides the marketplace path:

1. `.craft/plugins/marketplace.json`
2. `.agents/plugins/marketplace.json`
3. `.claude-plugin/marketplace.json`
4. `.cursor-plugin/marketplace.json`

The later locations are where Codex, Claude Code, and Cursor publish marketplaces, so a marketplace published for one of them is added to DotCraft unchanged. Adding a marketplace without a path records the location it found as the configured path. Every listed plugin is a directory holding a plugin manifest that [Plugin Architecture](plugin-architecture.md) recognizes.

The marketplace document has this shape:

```json
{
  "name": "dotcraft-official",
  "interface": {
    "displayName": "DotCraft Official Plugins"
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
      },
      "category": "Productivity"
    }
  ]
}
```

Rules:

- The document `name` is the identity of the marketplace. DotCraft derives the configuration key and the installed root directory name from it, not from user input.
- The document `name` must be a single safe path segment. Names that cannot be used as a directory name are rejected.
- Plugin entry `name` identifies the plugin entry and must match the plugin manifest `id`.
- Plugin entry `source` is either a path string or an object whose `source` names its kind:

  | Kind | Fields | Plugin directory |
  |---|---|---|
  | path string, or `local` | `path` | That directory inside the marketplace root. |
  | `url` | `url`, optional `path`, `ref`, `sha` | The repository root, or `path` inside it. |
  | `git-subdir` | `url`, `path`, optional `ref`, `sha` | `path` inside the repository. |

  Any other kind, such as `npm` or `github`, makes that entry unavailable with a diagnostic while the rest of the marketplace still lists.
- Every `path` is relative, does not contain `..`, and stays inside its marketplace root or repository. A `local` path begins with `./`, except in a `.cursor-plugin/marketplace.json` document. A `url` or `git-subdir` path may omit `./`.
- `url` accepts the git source syntax in §5.1 and follows the fetch and trust rules of git marketplaces. `sha` pins a commit and takes precedence over `ref`.
- `policy.installation` controls whether the plugin is shown as installable. An omitted value, `AVAILABLE`, and `INSTALLED_BY_DEFAULT` list it as installable, and `NOT_AVAILABLE` hides it. DotCraft never installs a marketplace plugin on its own.
- `policy.authentication` describes when the plugin expects authentication or app connection setup; `ON_INSTALL` is supported.
- `category` equals the plugin manifest's `interface.category`.
- When the plugin directory has a recognized manifest, the entry's other fields are ignored and runtime contributions come from the manifest. When it has none, the entry's fields other than `source` and `policy` are read as that plugin's Codex manifest, which is how Claude Code marketplaces declare plugins inline, and installing writes them into the installed copy as `.codex-plugin/plugin.json`.
- A `url` or `git-subdir` entry is listed from the entry's own fields, since its directory is fetched only when the plugin is installed.

## 5. Marketplace Source Kinds

A marketplace source declares where the marketplace document and its plugin directories come from.

| Kind | Source value | Fetch | Materialized |
|------|--------------|-------|--------------|
| `git` | Repository URL or shorthand | Version control checkout | Yes, under the installed marketplace root |
| `local` | Directory path on this machine | None | No, read in place |
| `archive` | HTTPS archive URL, or a local archive file | Archive download and extraction | Yes, in a content-addressed cache |

The host-provided default marketplace is an `archive` source. An entry that omits the source kind is treated as a local snapshot when its value is an existing directory or archive file path, and as an archive URL otherwise.

### 5.1 Accepted git source syntax

| Input | Resolved |
|-------|----------|
| `owner/repo` | `https://github.com/owner/repo.git` |
| `owner/repo@ref` | `https://github.com/owner/repo.git` at `ref` |
| `https://host/team/repo.git` | as given |
| `https://host/team/repo.git#ref` | as given, at `ref` |
| `ssh://git@host/team/repo.git` | as given |
| `git@host:team/repo.git` | as given |

An explicit reference parameter overrides a reference embedded in the source string. When no reference is given, the source default branch is used.

### 5.2 Local sources

A local source must resolve to an existing directory containing a valid marketplace document. A path that resolves to a file is rejected. `file://` URLs are not accepted as a source; local sources are filesystem paths.

### 5.3 Sparse paths

A git source may declare sparse paths so that only the marketplace document and the plugin directories a user needs are checked out. Each sparse path must be repository-relative, must not be absolute, and must not contain `..`. Sparse paths are valid only for git sources; declaring them on any other kind is rejected.

## 6. Installed Marketplace Roots

Git marketplaces are materialized under a user-global installed marketplace root, one directory per marketplace name. Local marketplaces are never copied; DotCraft reads the user's directory in place. Archive marketplaces use the snapshot cache in §7.6.

Rules:

- The directory name is derived from the marketplace document `name` by a safe-name transform. A name that reduces to an empty or traversing segment is rejected.
- The resolved directory must stay inside the installed marketplace root.
- A fetch stages into a temporary directory inside the installed marketplace root and replaces the destination only after validation succeeds, so a failed fetch never leaves a partially updated marketplace.

## 7. Marketplace Lifecycle

### 7.1 Add

1. Parse and normalize the source into a source kind, a source value, an optional reference, and sparse paths.
2. Reject sparse paths on non-git sources, and reject an explicit reference on non-git sources.
3. If a configured entry already matches the same kind, source, reference, and sparse paths, and its root still contains a valid marketplace document, report the marketplace as already added and do not fetch.
4. For a local source, validate the directory in place and read the marketplace name from it.
5. For a git source, fetch into a staging directory, validate the marketplace document, and read the marketplace name from it.
6. Reject a marketplace named `dotcraft-bundled`, which bundled plugin keys reserve, or whose name is already configured from a different repository or directory. The existing marketplace must be removed first. Re-adding the same repository or directory at another reference or sparse path set re-points the existing marketplace instead of failing.
7. For a git source, atomically replace the installed root for that name with the staged content.
8. Record the entry in user-global configuration, including the resolved source, reference, sparse paths, the update timestamp, and the resolved revision when the source kind provides one.
9. Refresh plugin discovery so the marketplace plugins appear as installable catalog entries.

Adding a marketplace never installs a plugin.

### 7.2 Fetch requirements

- A configured git marketplace requires a version control executable available on the host. When it is unavailable, add and refresh fail with a stable error rather than silently degrading to another transport. The built-in official marketplace has the explicit Git-to-HTTP transport policy in §7.7.1.
- Fetches run non-interactively. A source that would require an interactive credential or host verification prompt fails instead of blocking the server.
- Fetches are bounded by a timeout and are cancellable.
- When sparse paths are declared, the fetch avoids downloading file contents outside the requested paths.

### 7.3 Refresh

Refresh re-fetches one marketplace or every configured marketplace. Git marketplaces are re-fetched at their configured reference, local marketplaces are re-validated in place, and archive marketplaces re-download their snapshot. Refresh then updates managed installs from the refreshed marketplaces, re-fetching an installed `url` or `git-subdir` entry at its declared `sha` or `ref`. Updates follow §9.1. A failure for one marketplace is reported for that marketplace and does not fail the others.

Refresh also covers host-provided archive registries, including the default registry supplied by the environment rather than configuration. A refresh that names no marketplace includes them; a refresh may also name one using its cached marketplace document name (or its source label before the first successful download). Sources already covered by a configured marketplace are not downloaded a second time. Host-provided failures use the same per-marketplace errors as configured sources.

Desktop's Plugins toolbar refresh runs this operation before re-reading the catalog. Per-marketplace refresh uses the same result feedback, and a failed source leaves its cached catalog available. Failures retain their stable code and concrete fetch or validation reason. The refresh RPC does not use Desktop's default request deadline: the host bounds each network stage and connection loss terminates the client wait. Catalog reads and entering the page remain offline. After refresh, an open plugin Skill preview is re-read. Closed previews are not fetched.

### 7.4 Remove

Removing a marketplace deletes its configuration entry and, for materialized kinds, deletes its installed root. Removal does not uninstall plugins that were already installed: those are copies under `<craft-home>/plugins/<id>` and remain until removed through the ordinary plugin removal flow.

### 7.5 Discovery never fetches

Discovery runs on every plugin listing and mutation, including request paths clients call repeatedly. It reads only materialized roots, local source directories, local archive files, and cached archive snapshots already on disk, and never starts a network fetch. Every fetch happens through an explicit add, install, or refresh, or the startup sync in §7.10.

Extracting a local archive file into its snapshot cache is not a fetch, but discovery repeats it only when the archive file changed since the cached snapshot was activated.

### 7.6 Archive cache lifecycle

Archive marketplaces use the user-global cache under `<craft-home>/cache/plugin-registries`. The marketplace document `name` is the stable cache identity, and only one successfully activated archive snapshot is retained for that identity.

An archive refresh must extract into a temporary directory, validate the marketplace document, and atomically activate the new snapshot before deleting an older snapshot. A failed download, extraction, validation, or activation leaves the previous snapshot available. After successful activation, DotCraft immediately removes other cache generations for the same marketplace identity on a best-effort basis; cleanup failure must not make the new snapshot unavailable. Removing an archive marketplace also removes its managed cache snapshots.

Each activated snapshot stores cache metadata: schema version, marketplace identity, source key, marketplace path, update time, and the successful revision when available. Identity-based pruning uses valid snapshot metadata. Cache operations also remove interrupted staging directories older than ten minutes, leaving newer staging directories and unrelated files untouched.

The cache root derives from the effective Craft home, so alternate Craft homes never write into the default user's cache.

### 7.7 Archive download and retry

An archive HTTP request, including reading its body, is bounded by a 30-second timeout and by a maximum download size enforced while the response is read. A download that exceeds either bound fails that marketplace and leaves the previous snapshot available.

Each archive source records both its last successful activation and its last attempt. A successful activation is reused until the refresh interval elapses. A failed attempt is not retried until a backoff interval has elapsed, and the backoff grows with consecutive failures up to the refresh interval, so a source that has never activated does not re-download on every pass.

The host supplies the default registry through the environment, so it has no configuration entry to refresh from. Archive registries, including the host default registry and configured archive sources, sync through the startup sync in §7.10 when due, and again when a refresh operation targets them. Concurrent syncs of one source coalesce into a single download.

### 7.7.1 Built-in official marketplace

The built-in official marketplace first synchronizes its published branch through Git, using shallow transfers and reusing existing objects. Each Git command is non-interactive, cancellable, and bounded by 30 seconds. If Git is unavailable or synchronization fails, the source falls back to GitHub HTTP. Both paths compare the remote revision before transferring content and fetch the exact revision they checked. Cancellation ends the operation without attempting another transport. A sync does not repeat an attempt through the same transport.

The fetched revision and marketplace document must validate before activation. The successful revision is recorded with the activated snapshot. A check with unchanged content refreshes its freshness and clears failed-attempt backoff without replacing the snapshot or publishing a new startup snapshot notification. If both transports fail, the previous content and revision remain available, and the error identifies the failing stages.

This policy applies only to the built-in official source. User-supplied archive URLs and configured Git marketplaces retain their declared transport.

### 7.8 Unavailable sources

A configured source that cannot be resolved on this machine (a missing local directory, an unfetched git marketplace, an undownloaded archive) is reported, not repaired. DotCraft never deletes or disables a configuration entry because it failed to resolve, since absence usually reverses. An unavailable source remains listed and removable; removal is an explicit user action that succeeds whether or not the source still exists on disk.

### 7.9 Source diagnostics

A source diagnostic names the marketplace in a `marketplace` parameter and carries the offending path. The code and parameters are the stable contract; the message is English fallback text that a client may replace with its own localized copy.

Each configured source contributes at most one diagnostic per discovery pass. A caller that aggregates diagnostics from more than one pass reports each distinct diagnostic once, comparing severity, code, message, plugin id, function name, and path.

### 7.10 Startup sync

Each process starts one background sync shortly after startup without blocking requests.

- Archive registries sync when due under the interval and backoff in §7.7.
- Configured Git marketplaces and installed `url` or `git-subdir` entries share one check per Craft home per refresh interval. The check re-fetches Git catalogs when their remote revision changes or the local catalog needs repair, and re-fetches installed remote entries. A source that needs credentials fails without prompting.
- Catalog and installed plugin changes (§9.1) advance the plugin snapshot revision so connected clients can reload.

A source that fails to sync keeps its previous content. Startup failures are logged and can be retried at the next due check.

## 8. Precedence

Source precedence and plugin keys follow [Plugin Architecture](plugin-architecture.md#27-plugin-keys).
Each marketplace lists its own entries under `<id>@<marketplace>`, so two marketplaces offering the
same plugin id never hide each other. Discovery skips a configured source whose marketplace name is
`dotcraft-bundled` with a warning, because bundled plugin keys reserve it. Marketplaces participate in configured source order. `Plugins.DisableDefaultPluginRegistry` disables
the host-provided default source for private or organization-only deployments.

## 9. Plugin Install Lifecycle

DotCraft clients may present marketplace entries as installable catalog items before installation and may preview their declared Skill Markdown. An uninstalled marketplace plugin does not contribute skills, tools, apps, MCP/LSP servers, or Desktop modules; reading its Skill documentation does not change that lifecycle state.

Installing a marketplace plugin must:

- resolve the marketplace entry to its plugin directory, fetching a `url` or `git-subdir` entry into a temporary staging directory that is removed after the install;
- validate the plugin manifest id against the marketplace entry name;
- reject the install when the plugin id is already installed from another plugin key or by a user-owned plugin;
- copy the plugin directory to the user-global root at `<craft-home>/plugins/<pluginName>`;
- write a managed marker recording the marketplace name and canonical source identity, for DotCraft-owned refresh and removal behavior;
- refresh plugin-contributed skills, apps, MCP/LSP servers, and Desktop module metadata through the normal plugin runtime.

User-owned plugins without a managed marker are never overwritten by marketplace install, refresh, or startup reconciliation. Updates apply to a managed install only from the marketplace and source recorded in its marker, so another workspace or marketplace reusing the same marketplace name and plugin id never replaces it. Startup reconciliation skips marketplace installs whose recorded source identity is missing or differs from the active catalog source.

### 9.1 Updates

Refresh (§7.3) and startup sync (§7.10) apply changed content to managed installs without prompting, including for .NET extensions.

- The update validates the new content before replacing the installed directory. A failed replacement reports a per-plugin error and leaves the installed version in place.
- An update that requires a newer .NET extension host reports a warning and leaves the installed version in place.
- Replacement follows [Changing an installed directory](plugin-architecture.md#61-changing-an-installed-directory). Contributions stop before the directory is replaced, including MCP servers held by running threads and by other workspaces sharing the installation, and reload from the new version afterward. A plugin that cannot be stopped within the time limit keeps its installed version and reports an error, and the remaining updates continue.
- A grant for the replaced .NET fingerprint carries over to the new fingerprint only when the update comes from the recorded source. Bundled plugins have a fixed source. Earlier grants are retained.

## 10. Security and Trust Boundaries

A marketplace is a curated trust boundary, not a sandbox. Adding a marketplace is an explicit user decision to trust that source.

Source validation:

- Source values are restricted to the syntax in Section 5.1 and to local directory paths. Any other scheme, including `file://`, is rejected.
- Version control transports that can execute an arbitrary command as a remote helper are disabled for marketplace fetches, and a source that would invoke one is rejected before any fetch runs.
- Source values carrying embedded credentials are rejected. DotCraft never stores credentials and relies on the host version control credential configuration.
- Sparse paths are validated as repository-relative paths without traversal.

Content validation:

- DotCraft must not execute plugin code from a marketplace source.
- DotCraft must reject marketplace plugin paths that escape the marketplace root or the fetched repository.
- DotCraft must reject plugins whose manifest id does not match the marketplace entry name.
- The resolved installed root must stay inside the installed marketplace root.

Runtime boundaries:

- Adding a marketplace only makes its plugins visible as installable catalog entries. No plugin contributes runtime behavior until the user installs it.
- Desktop extensions are trusted installed code and load only after installation and enablement.
- MCP/LSP, dynamic tools, and Desktop extensions retain the lifecycle and consent rules in their owning specifications.

Review expectations for the official marketplace: check misleading metadata, copy that explains or hedges instead of stating what the plugin does, missing referenced files, unsupported contribution types, unclear code or artwork licensing, unjustified data or network access, compiled or bundled code without a public source repository and commit, and obvious provenance problems. An official listing is a review result, not a sandbox or a security guarantee.

## 11. Publication Workflow

A plugin directory under `plugins/<pluginName>/` and its `.craft/plugins/marketplace.json` entry reach the official registry through a pull request, by one of two routes:

- **Community contribution**: any author forks the registry and opens a pull request. No organization access is required.
- **First-party release**: a DotHarness plugin repository calls the registry's shared release workflow from a version tag. The workflow stages the plugin with its release provenance and opens the pull request, and it depends on organization credentials that external repositories cannot read.

The registry publishes its contributor instructions and a pull request checklist that follows the review expectations in §10.

CI validates marketplace shape, path safety, manifest id consistency, and referenced files for the whole registry. It also applies the checks of `dotcraft plugin verify --for-publish` to each plugin a pull request adds or changes, and an existing plugin meets them when it next changes. Both routes pass the same gate.

Maintainers review and merge, and the merged default branch reaches users through marketplace refresh. The plugin `id` is immutable after listing, and an update must increase `version`.

The same layout applies to any user-added or organization-managed marketplace. Its owner decides its review and validation.
