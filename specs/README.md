# DotCraft Specifications

This directory contains DotCraft's normative and design specifications. Specs
are grouped by document purpose so readers can distinguish foundational
architecture, feature designs, public protocols, first-party clients, and SDK
bindings.

Throughout these specs the lowercase words "must", "must not", "should", and "may" are the
normative terms; uppercase spellings of the same words carry no additional weight.

## Core Reading Path

1. [Session Core](architecture/session-core.md) for the Thread -> Turn -> Item domain model.
2. [Context Compaction](architecture/context-compaction.md) for compaction backend selection, replacement domains, and recovery.
3. [Tool Architecture](architecture/tools-architecture.md) for tool identity, authority, execution, result audiences, and presentation boundaries, plus [Remote Tool Host](architecture/remote-tool-host.md) for explicit remote native-tool execution.
4. [AppServer Protocol](protocols/appserver-protocol.md) for the JSON-RPC projection used by clients and SDKs.
5. [Runtime Module Boundaries](architecture/runtime-module-boundaries.md) for assembly ownership and dependency direction.
6. [Plugin Architecture](architecture/plugin-architecture.md), [Skills](architecture/skills.md), and [Plugin Registry](architecture/plugin-registry.md) for extension loading, skill resolution, plugin boundaries, and public plugin distribution.
7. [Desktop Client](clients/desktop-client.md) and [Desktop DESIGN.md](architecture/DESIGN.md) for first-party client behavior and shared Desktop visual rules.
8. [SDK](sdk/sdk.md) for cross-language client binding expectations and [AppServer Protocol Contracts and SDK Generation](sdk/protocol-contract-generation.md) for the executable wire contract and generated low-level bindings.

## Maintenance conventions

- Keep each spec focused on core design, behavior contracts, and key flows. Give each contract one owner and link from downstream consumers to that upstream owner.
- Link upstream only: a downstream spec links to the spec that owns a contract it consumes, and an upstream spec never links to its consumers. This index is how readers find downstream specs.
- Leave implementation to code. Name classes, files, or code only when a public API, schema, wire shape, configuration key, or persisted layout is itself the contract. Describe the current design only, without history or compatibility notes.
- Set spec `Version` to the DotCraft development version and use `Date` for substantive updates.
- Use an H1 followed by a `Version`, `Status`, and `Date` metadata table for ordinary specs. Preserve the Google Design.md format for `DESIGN.md`, and keep README files as project documentation and navigation.
- Align changes to established document formats and contract ownership with the project owner before editing.

## Categories

| Directory | Purpose |
|-----------|---------|
| [architecture](architecture/) | Foundational models, subsystem architecture, contribution systems, runtime architecture, design systems, and long-lived structural contracts. |
| [features](features/) | Standalone product or platform capabilities with their own UX, lifecycle, or service contract. |
| [protocols](protocols/) | Wire, API, and app-facing contracts consumed across processes, clients, SDKs, or external adapters. |
| [clients](clients/) | First-party client behavior specs. Shared visual design lives in `architecture/DESIGN.md`. |
| [sdk](sdk/) | Shared SDK contract plus language binding specifications. |

## Files By Category

- Architecture: [session-core.md](architecture/session-core.md), [thread-composition.md](architecture/thread-composition.md), [runtime-module-boundaries.md](architecture/runtime-module-boundaries.md), [image-processing.md](architecture/image-processing.md), [context-compaction.md](architecture/context-compaction.md), [tools-architecture.md](architecture/tools-architecture.md), [remote-tool-host.md](architecture/remote-tool-host.md), [prompt-composition.md](architecture/prompt-composition.md), [prompt-cache.md](architecture/prompt-cache.md), [world-state.md](architecture/world-state.md), [responses-provider-history.md](architecture/responses-provider-history.md), [model-runtime.md](architecture/model-runtime.md), [google-interactions.md](architecture/google-interactions.md), [model-service.md](architecture/model-service.md), [hub-architecture.md](architecture/hub-architecture.md), [plugin-architecture.md](architecture/plugin-architecture.md), [plugin-registry.md](architecture/plugin-registry.md), [desktop-plugins.md](architecture/desktop-plugins.md), [skills.md](architecture/skills.md), [lsp-plugin.md](architecture/lsp-plugin.md), [DESIGN.md](architecture/DESIGN.md), [openai-subscription-auth.md](architecture/openai-subscription-auth.md), [dotnet-extensions.md](architecture/dotnet-extensions.md), [model-backend-plugins.md](architecture/model-backend-plugins.md), [desktop-styles.md](architecture/desktop-styles.md), [desktop-e2e-debugging.md](architecture/desktop-e2e-debugging.md), [logging.md](architecture/logging.md), [telemetry.md](architecture/telemetry.md), [shell-command-safety.md](architecture/shell-command-safety.md), [background-tasks.md](architecture/background-tasks.md), [configuration.md](architecture/configuration.md)
- Features: [themes.md](features/themes.md), [turn-navigation.md](features/turn-navigation.md), [thread-history-loading.md](features/thread-history-loading.md), [thread-restoration.md](features/thread-restoration.md), [agent-import.md](features/agent-import.md), [agent-packages.md](features/agent-packages.md), [desktop-browser-feedback.md](features/desktop-browser-feedback.md), [desktop-computer-use.md](features/desktop-computer-use.md), [node-repl.md](features/node-repl.md), [subagents.md](features/subagents.md), [agent-profiles.md](features/agent-profiles.md), [avatar-system.md](features/avatar-system.md), [dynamic-workflows.md](features/dynamic-workflows.md), [code-mode.md](features/code-mode.md), [goal.md](features/goal.md), [thread-read-state.md](features/thread-read-state.md), [memory.md](features/memory.md), [dreams.md](features/dreams.md), [memory-journal.md](features/memory-journal.md), [lifecycle-hooks.md](features/lifecycle-hooks.md), [context-export-cli.md](features/context-export-cli.md), [exec-cli.md](features/exec-cli.md), [automations-lifecycle.md](features/automations-lifecycle.md), [default-chat-workspace.md](features/default-chat-workspace.md), [model-options.md](features/model-options.md), [multi-folder-projects.md](features/multi-folder-projects.md), [local-environments.md](features/local-environments.md), [desktop-dev-servers.md](features/desktop-dev-servers.md), [remote-server-management.md](features/remote-server-management.md), [remote-screen-view.md](features/remote-screen-view.md), [browser-extension-runtime.md](features/browser-extension-runtime.md), [desktop-inapp-browser.md](features/desktop-inapp-browser.md), [desktop-thread-panels.md](features/desktop-thread-panels.md), [changes-review.md](features/changes-review.md), [oratorio/oratorio-design.md](features/oratorio/oratorio-design.md), [oratorio/oratorio-frontend.md](features/oratorio/oratorio-frontend.md), [conductor.md](features/conductor.md), [oratorio/gitlab-integration.md](features/oratorio/gitlab-integration.md), [voice-input.md](features/voice-input.md), [channel-messaging.md](features/channel-messaging.md), [github-mentions.md](features/oratorio/github-mentions.md), [server-webhook-ingress.md](features/oratorio/server-webhook-ingress.md), [stack-deployment.md](features/oratorio/stack-deployment.md), [session-import.md](features/session-import.md), [generative-ui.md](features/generative-ui.md), [plugin-authoring.md](features/plugin-authoring.md), [team-observatory.md](features/team-observatory.md), [turn-origins.md](features/turn-origins.md), [pull-request-auto-fix.md](features/pull-request-auto-fix.md)
- Protocols: [appserver-protocol.md](protocols/appserver-protocol.md), [external-appserver-collaboration.md](protocols/external-appserver-collaboration.md), [device-gateway.md](protocols/device-gateway.md), [codex-remote-gateway.md](protocols/codex-remote-gateway.md), [channel-adapter.md](protocols/channel-adapter.md), [provider-auth.md](protocols/provider-auth.md), [transcription.md](protocols/transcription.md)
- Clients: [desktop-client.md](clients/desktop-client.md), [satellite.md](clients/satellite.md), [mobile.md](clients/mobile.md)
- SDK: [sdk.md](sdk/sdk.md), [protocol-contract-generation.md](sdk/protocol-contract-generation.md), [typescript.md](sdk/typescript.md), [dotnet.md](sdk/dotnet.md), [harness.md](sdk/harness.md), [nuget-packages.md](sdk/nuget-packages.md)
