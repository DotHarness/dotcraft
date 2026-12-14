# Agent import

| Field | Value |
|---|---|
| Version | 0.16.0 |
| Status | Living |
| Date | 2026-12-14 |

Sources: Claude Code, Codex, and Cursor on the AppServer host.

## Ownership and scope

The import module owns detection, conversion, atomic installation, history, and scheduled passes.
Session conversion and continuation belong to the session import feature. Configuration uses
the `AgentImport` section exclusively. AppServer import requests remain scoped to the connected
workspace. Local Desktop uses a host-wide import operation instead.

User files go to the configured user data directory; workspace files go to the workspace data
directory. Project instructions go to the workspace root. Source files are read-only. Detection
does not register projects, start their runtimes, or change source files, destination files, or session ledger checkpoints.

## Local discovery and destinations

Local Desktop discovers supported source stores on this computer without using the foreground
project or a remote connection. Personal setup is considered once. Project paths are compared using
the local project's canonical directory identity, not display names. Content can be attributed to a
registered project, an existing source directory not yet registered, or ordinary chats when the
source identifies no project. An unavailable or ambiguous source directory is not a destination.

Project registration is part of confirmed manual import only. The preview distinguishes projects
that will be added from registered projects, and users may omit them. A selection that gains the
need to register a project requires a new preview. Registration reuses an existing directory
without moving its files. Setup for a project root explicitly identified by the source is discovered
at that exact root, even under a registered parent. Adding a project during a batch does not change
the accepted destination of other selected items. A failure in one destination does not block
selected items in others. Sync respects project opt-outs and never registers projects or starts
stopped project runtimes in the background.

## Content

Supported categories are `skills`, `instructions`, `hooks`, `mcp`, `plugins`, and
`sessions`. Settings, agents, memory, and Cowork are outside this contract.

- Skills are complete bundles. Existing names, including enabled shared user skills, are not copied.
- Instructions become `AGENTS.md`. Nonempty destinations or effective `AGENTS.override.md` prevent import.
- Hooks import only into a missing or empty `hooks.json`. Command handlers remain untrusted.
- MCP declarations merge missing server names into the destination scope's `McpServers` object.
  Authentication sessions are not copied. Diagnostics never contain credential values.
- Plugins are installed from the marketplace the source installed them from, not copied, so later
  marketplace refreshes keep them current. Import adds that marketplace, a git repository or a
  directory on this computer, and installs the plugin from it as a managed user install
  ([Plugin Registry](../architecture/plugin-registry.md)). A marketplace already added from the same
  source is reused. The plugin keeps its own manifest, read as
  [Plugin Architecture](../architecture/plugin-architecture.md) defines, so its id is the manifest
  name and its files are not rewritten. A plugin with no supported contribution cannot be imported.
  Remote fetches are noninteractive and never run install scripts.
- Cursor keeps each marketplace it uses as a directory under `plugins/marketplaces` in its home.
  A Cursor plugin is detected when that marketplace lists it and Cursor's plugin cache holds it, and
  import adds the marketplace directory as a local marketplace.
- A plugin whose marketplace cannot be added is unavailable, with the reason: its source no longer
  exists, has a kind DotCraft cannot add, or is managed by the source agent itself. Codex's
  `openai-bundled`, `openai-curated`, `openai-curated-remote`, and `openai-primary-runtime`
  marketplaces are of the last kind. Their content lives in Codex's own service or bundled
  directories, so adding them would make DotCraft follow another product's private layout.

Claude brand variants are replaced case-insensitively at word boundaries. Cursor replaces the exact
case-sensitive word `Cursor`; Codex replaces `Codex`. Targets use `DotCraft`. Brand replacement
applies to prose only: fenced code, inline code, and path, package, or domain forms keep the source
name. Source instruction filenames become `AGENTS.md` everywhere. Rewriting applies to instructions,
standalone skills' SKILL.md, and descriptions, not to plugins, arbitrary scripts, or binary files.
Hook paths have a dedicated conversion.

## Transactions and protocol

`import/detect`, `import/run`, `import/settings/get`, `import/settings/set`, and `import/history/list`
are exposed through `extensions.agentImport`. Progress uses `import/progress` and `import/completed`.

Detection returns source, category, scope, identity, name, source/destination paths, state, and a
machine-readable diagnostic. Clients submit identities and fingerprints, never destination paths.
Run revalidates candidates. Concurrent destination creation is reported as already present, and
changed sources require detection again. Each successful item commits independently.

JSON edits strictly parse the existing document under a cross-process lock, preserve unrelated keys,
and atomically replace it. Invalid documents are errors, not empty configuration. Directory installs
stage beside the destination, validate confinement and reject filesystem links, then atomically rename.

History is stored under each scope's `imports/` directory. Only metadata and diagnostic codes are
persisted, not credential-bearing declarations. User imports publish a revision so other workspace
runtimes refresh before subsequent capability reads and turns. Running turns are not interrupted.

## Sync and presentation

`AgentImport` stores `SyncEnabled`, `Sources`, `Selection`, and `SyncInterval` (12 hours by default).
Sync defaults off. `Sources` starts empty; an accepted manual import adds its source, and sync does
not run without a source. Selection distinguishes user and workspace categories and sessions; an
explicit all-categories choice includes future categories. A manual import merges into `Selection`:
categories and sessions the run `offered` take the run's choice, others keep their saved value, and a
saved all-categories choice is unchanged. An omitted `offered` equals the run's selection. When
`offered` is explicitly empty, the run executes without saving the source or category choices.
Sync consumes saved preferences without writing them back. Changes affect future passes and pausing
retains selection. Startup catches up and an unopened workspace catches up when next started.
Global passes coordinate through a process lock and shared last-check time.

Setup sync only fills missing destinations, never updates or deletes installed content. Deleting a
destination permits later reimport while that category remains selected. History and needs-attention entries link to the existing management surfaces and chats.
History reads use local records without starting servers or waiting for discovery. A known MCP failure
requires attention only while its runtime name and origin still match an enabled declaration.
Hooks require trust. Known MCP authentication issues and missing environment variables remain visible actions.
All supported Desktop locales expose the same flows.
