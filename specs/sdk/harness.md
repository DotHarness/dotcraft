# DotCraft Harness

| Field | Value |
|---|---|
| Version | 0.26.0 |
| Status | Living |
| Date | 2026-12-27 |

This specification defines the stable boundary of the in-process .NET Harness package. Runtime
ownership and lifecycle rules remain defined by
[Runtime Module Boundaries](../architecture/runtime-module-boundaries.md), and session behavior
remains defined by [Session Core](../architecture/session-core.md).

## Role and boundary

`DotCraft.Harness` is the in-process integration package for .NET applications that host DotCraft
inside their own Generic Host. It is distinct from `DotCraft.Sdk`, which connects to an AppServer
host from another process.

The Harness composes its facade, Runtime, Core, Agents, and the built-in OpenAI, Anthropic, and
OpenRouter model providers. AppServer and optional product features, including Code Mode, session
import, Remote Tool Host, and agent-authored .NET extensions, remain separate capabilities selected
by the embedding host.

## Host contract

`services.AddDotCraftHarness(appConfig, options => ...)` is the aggregate registration entry point.
It accepts an effective `AppConfig` and host-owned path options (`WorkspacePath`, `DataPath`,
`UserDataPath`). Hosts set `DisablePersonalMemory` during registration to exclude the personal store
without turning off user-level state. See [Memory switches](../features/memory.md#7-memory-switches).
By default the agent's identity line says it runs within the DotCraft Harness. The official
application sets `IdentifyAsEmbedded = false`, and an embedding host leaves it on.

The host owns configuration sources, precedence, and overrides. Harness registration does not load
configuration or start runtime work. The owning Generic Host controls initialization, readiness,
shutdown, and disposal.

The official application uses the same registration path and composes its optional product features
separately. When AppServer is enabled, direct API calls and protocol calls share the same session
service graph.

## Path ownership

Each Harness instance has a required `WorkspacePath`, a workspace-owned `DataPath`, and an optional
user-owned `UserDataPath`. `DataPath` defaults to `.craft`; `UserDataPath` defaults to disabled.
Workspace data must remain within the workspace boundary and must not resolve to the same directory as `UserDataPath`, so the user home directory cannot be used as a workspace.

Runtime resolves these inputs once into an immutable `DotCraftPaths`. Core, providers, and optional
features consume the resolved paths rather than reconstructing `.craft` paths or selecting
operating-system profile directories. When user data is disabled, Harness does not discover or
persist user-level DotCraft state.

`DotCraftPaths.WorkspaceTempPath` resolves to `<DataPath>/tmp` for general workspace-scoped temporary
files. Operating-system temporary files and purpose-specific staging directories keep their own
locations.

## Runtime composition

The Harness facade registers one Runtime and Session graph together with the built-in model
providers and the Core configuration schema. Lower-level Runtime and provider registration APIs
remain available to hosts that need explicit composition. Hosts may add AppServer or optional
features to the same service collection; those additions project or extend the existing Runtime and
never create a second session kernel. Hosts that choose the complete model prompt and tool sources
use [Thread Composition](../architecture/thread-composition.md) through the same session service.

A host replaces one of DotCraft's built-in system prompt sections by registering a
`SystemPromptSectionReplacement` in the service collection, naming a target from
`SystemPromptSectionNames`. The replacement takes the built-in section's place in the prompt, and a
replacement that returns no content omits the section. An unknown target fails Runtime startup.
Host and plugin replacements follow the shared
[replacement precedence](../architecture/dotnet-extensions.md#41-ordering-replacement-and-scope):
host replacements are registered before plugins activate, so a plugin that replaces the same target
wins over the host's replacement.

Harness supports one optional [model service](../architecture/model-service.md) connection, supplied
through its options or the application's configuration. The service's providers join those in the
application's configuration, keep their protocol and history capabilities, and use no local
credential storage or OAuth refresh. An application that offers only the service's models configures
no providers of its own.
The client is packaged with Harness; the optional server is packaged as `DotCraft.ModelService`.

The default Harness refreshes the model-service catalog at startup and every 30 seconds. Hosts that
deliver catalogs through revisions set `RefreshModelServiceCatalog = false`, supply
`InitialModelServiceCatalog`, and apply later snapshots with `RemoteModelConfiguration.Apply`.

An optional feature is registered by the host on the same service collection through that
feature's own entry point, such as `AddDotCraftCodeMode` or `AddDotCraftCSharp`. Harness options do
not select optional features.

A host that replaces or removes installed plugin directories while the runtime is running does so
through `PluginInstallationManager`. See
[Changing an installed directory](../architecture/plugin-architecture.md#61-changing-an-installed-directory).

## Package contract

The package id is `DotCraft.Harness` and the target framework is `net10.0`. The package contains
only `DotCraft.Harness.dll` and depends on the `DotCraft.Runtime`, `DotCraft.Agents.OpenAI`,
`DotCraft.Agents.Anthropic`, `DotCraft.Agents.Google`, `DotCraft.Agents.OpenRouter`, and
`DotCraft.Agents.Remote` packages,
which bring `DotCraft.Core`, `DotCraft.Agents`, and `DotCraft.Imaging` transitively. Package
identity, versioning, and dependency budgets follow [NuGet Packages](nuget-packages.md).

A consumer that needs the default in-process DotCraft installs only `DotCraft.Harness`, supplies its
configuration and paths, and uses its own Generic Host lifecycle. It needs no project reference to
the DotCraft repository and no AppServer process. A consumer that needs less composes the lower-level
packages directly; one that needs an optional feature adds that feature's package.
