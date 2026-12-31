---
name: dotcraft-api
description: Build applications with DotCraft's public SDKs, Harness, AppServer protocol, Channel adapters and modules, dynamic tools, Desktop or .NET extensions, and MCP Apps, or audit prompts, tool descriptions, and skills. Use when connecting to, embedding, or publicly extending DotCraft, or when running a prompt audit.
---

# DotCraft API

Build against the latest public DotCraft surface. Official documentation explains current behavior; installed package types confirm the exact names available to the project being edited.

## Start from official documentation

Search `https://www.dotcraft.net` for the exact SDK, Harness, protocol, or extension topic and open the matching page before answering from memory. Use these section indexes when search is unavailable:

| Task | Documentation |
| --- | --- |
| Connect an application | `https://www.dotcraft.net/extend/sdks/` |
| Connect a messaging platform | `https://www.dotcraft.net/extend/sdks/channels` |
| Package a Channel for DotCraft hosts | `https://www.dotcraft.net/extend/channel-modules` |
| Embed the runtime in .NET | `https://www.dotcraft.net/extend/harness/` |
| Implement AppServer JSON-RPC | `https://www.dotcraft.net/extend/protocols/appserver` |
| Build a plugin or MCP App | `https://www.dotcraft.net/extend/plugin-manifest` |

The site describes the latest public release. Do not use a repository checkout, internal specification, test fixture, or default branch as an API reference.

## Confirm code against the project

When writing code, inspect the project's package manifest and the installed package declarations:

- TypeScript: `@dotcraft/sdk` and its exported `.d.ts` files; `@dotcraft/plugin` for Desktop extensions.
- .NET client: `DotCraft.Sdk` and its bundled `DotCraft.Protocol` assembly.
- In-process hosting: `DotCraft.Harness`, or the narrower `DotCraft.Runtime`, `DotCraft.Core`, and `DotCraft.Agents.*` packages the project references instead.
- Managed plugins: `DotCraft.Core`.

Do not invent a method, DTO, event, option, or manifest field. If neither the official documentation nor the installed public types confirms it, state that it could not be verified.

## Pick the integration shape

| Shape | Use for |
| --- | --- |
| Client SDK | An Electron app, CLI, service, or bot that connects to an existing workspace. |
| Harness | A .NET application that owns and runs the agent runtime in-process. |
| AppServer protocol | A custom client or unsupported language that implements JSON-RPC directly. |
| Channel adapter or module | Connect a messaging platform through AppServer, optionally packaged as a plugin for host-managed setup and lifecycle. |
| Public extension | Runtime Dynamic Tools, Desktop extensions, managed .NET extensions, or MCP Apps. |

Configuring an installed DotCraft workspace is a product-usage task rather than API development. Plugin scaffolding belongs to the plugin-creation workflow; this skill explains the public contracts used by the result.

## Read only the relevant reference

- [references/client-sdk.md](references/client-sdk.md) — SDK layers, connection choices, and current documentation routes.
- [references/harness-hosting.md](references/harness-hosting.md) — in-process .NET ownership and hosting routes.
- [references/protocol.md](references/protocol.md) — direct AppServer transport and handshake routes.
- [references/extending.md](references/extending.md) — public extension surfaces and their contract locations.
- [references/prompt-audit.md](references/prompt-audit.md) — audit or refine prompts, tool descriptions, skills, and agent instructions (standalone workflow; follow its own steps and verification).

## Verify API changes before finishing

- Build or typecheck the external project.
- Confirm every API name against its installed public types.
- Check runtime capabilities before using an optional AppServer surface.
- Link the official page used for behavioral guidance.
