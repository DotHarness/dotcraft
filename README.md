<div align="center">

<img alt="DotCraft: the open-source agent built on .NET. The desktop app, and the runtime behind it. The desktop app on the orbit project, where two subagents have finished and the agent is running the contrast audit." src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/hero.webp" width="830">

[![Release](https://img.shields.io/github/v/release/DotHarness/dotcraft)](https://github.com/DotHarness/dotcraft/releases)
[![NuGet](https://img.shields.io/nuget/v/DotCraft.Harness?logo=nuget&label=NuGet)](https://www.nuget.org/profiles/DotHarness)
[![npm](https://img.shields.io/npm/v/%40dotcraft%2Fsdk?logo=npm&label=npm)](https://www.npmjs.com/org/dotcraft)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](./LICENSE)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-lightgrey)](https://github.com/DotHarness/dotcraft/releases)

[中文](./README_ZH.md) · [Documentation](https://www.dotcraft.net/) · [Quick Start](https://www.dotcraft.net/start/)

</div>

DotCraft is the open-source agent built on .NET. Use the desktop app to code and get work done, keep up with it from your phone, or build the same agent into your own apps and extend it with plugins.

## Why DotCraft

- **Built the .NET way.** Embed the runtime behind DotCraft Desktop in your .NET app, or connect an existing product through the SDKs and MCP. .NET extensions add tools and lifecycle logic, and the agent can write one and swap it in while the host keeps running. React plugins reshape Desktop's interface.
- **One agent, many doors.** Desktop, the CLI, your IDE, your phone and chat bots share one workspace, so a task started in one can be picked up in another. Connect Desktop to DotCraft on a server over SSH, or let the agent work on another computer through Satellite.
- **Your deployment, your costs.** Run it on your machine or your own server, with the model provider you choose or your ChatGPT subscription. Long chats reuse the provider's prompt cache, so you pay less for context you already sent.
- **One set of keys for the team.** One machine holds the API keys and sign-ins; DotCraft on everyone else's machine calls models through it, without storing keys or reaching providers directly.

## Quick start

**Desktop**

1. Download the installer for Windows, macOS or Linux from [Releases](https://github.com/DotHarness/dotcraft/releases).
2. Open a project folder as a workspace.
3. Connect a model: sign in with your ChatGPT subscription or OpenRouter account, or add an API key for OpenAI, Anthropic, Google Gemini or DeepSeek. Any other OpenAI-compatible or Anthropic-compatible service works too.

**CLI**

```bash
# macOS / Linux
curl -fsSL https://www.dotcraft.net/install.sh | bash
```

```powershell
# Windows PowerShell
irm https://www.dotcraft.net/install.ps1 | iex
```

See [Getting started](https://www.dotcraft.net/start/) for the full walkthrough.

## Desktop

<p align="center"><a href="https://www.dotcraft.net/start/desktop"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/desktop.webp" width="830" alt="The Conductor in DotCraft Desktop: one message starts two chats, one for the 2.4 release notes and one for a flaky upload test. It reports back that the test fix needs approval."></a></p>

Hand over work in one message, follow it across your projects, and step in only when you're needed.

**Ready out of the box**

- **Conductor**: give it a request, and it starts chats in the right projects, follows them and reports back.
- **Plan and subagents**: approve the steps first, then independent parts run side by side.
- **Browser and computer use**: the agent opens your app to check its own changes, and operates the Windows apps you allow.
- **Memory and agents**: your preferences and project decisions carry into later chats, and a description becomes an agent you can reuse.
- **Auto-fix**: when a pull request you watch has failed checks, conflicts or review comments, its chat wakes up to fix them. Waiting uses no tokens.
- **Automations**: scheduled tasks, goals and workflows keep moving while you are away.

[Desktop guide](https://www.dotcraft.net/start/desktop) · [Subagents](https://www.dotcraft.net/guide/subagents) · [Computer use](https://www.dotcraft.net/guide/computer-use) · [Memory](https://www.dotcraft.net/guide/memory) · [Agent profiles](https://www.dotcraft.net/guide/agent-profiles) · [Auto-fix](https://www.dotcraft.net/guide/pull-request-auto-fix) · [Automations](https://www.dotcraft.net/guide/automations)

## Mobile

<p align="center"><a href="https://www.dotcraft.net/start/mobile"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/mobile.webp" width="830" alt="The DotCraft phone app asking Run this command? npm run test:contrast in the orbit project, with Allow once, Allow for session and Reject."></a></p>

Keep up with your agent from your phone while it works on your computer. See what's running, answer approvals and questions, add a message or stop a chat, and start new chats in any project.

**Get it:** [download](https://github.com/DotHarness/dotcraft/releases) the Android app, then scan the code under **Settings → Connections → Control this PC** (**Control this Mac** on macOS) in Desktop.

[Phone app guide](https://www.dotcraft.net/start/mobile) · [Access from anywhere](https://www.dotcraft.net/start/mobile#access-from-anywhere)

## CLI

<p align="center"><a href="https://www.dotcraft.net/start/entry-points"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/cli.webp" width="830" alt="A terminal running dotcraft exec &quot;Which colors in src/components are still hard-coded?&quot;: the answer lists the hard-coded colors left in Card.css and Chart.css and notes that Button.css already uses theme tokens."></a></p>

Run a task with one command and get the answer in your terminal, on your laptop, a server or in CI.

```bash
dotcraft exec "Which colors in src/components are still hard-coded?"
```

[Entry points](https://www.dotcraft.net/start/entry-points) · [IDEs](https://www.dotcraft.net/start/editors)

## Build it into your product

<p align="center"><a href="https://www.dotcraft.net/extend/harness/"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/harness.webp" width="830" alt="Program.cs opening a thread with ISessionService and streaming the agent's reply to Check contrast in dark mode."></a></p>

**Harness** puts the whole agent runtime behind DotCraft Desktop inside your own .NET app: sessions, tools, approvals and model providers, on your host's lifecycle.

```bash
dotnet add package DotCraft.Harness
```

```csharp
var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddDotCraftHarness(appConfig, options =>
    options.WorkspacePath = workspacePath);

using var host = builder.Build();
await host.StartAsync();
```

Already have an app? The **SDKs** make it a DotCraft client: connect to a workspace, start a thread and run a turn, from TypeScript or .NET.

```bash
npm install @dotcraft/sdk        # or: dotnet add package DotCraft.Sdk
```

```ts
import { DotCraft } from "@dotcraft/sdk";

const dotcraft = await DotCraft.local({ workspacePath: "/path/to/workspace" });
const thread = await dotcraft.threads.start({ userId: "me" });
const result = await thread.run("Check contrast in dark mode.");
console.log(result.text);
```

[Harness guide](https://www.dotcraft.net/extend/harness/) · [.NET extensions](https://www.dotcraft.net/extend/dotnet-extensions) · [SDK quickstart](https://www.dotcraft.net/extend/sdks/quickstart) · [MCP Apps](https://www.dotcraft.net/extend/mcp-apps) · [Desktop extensions](https://www.dotcraft.net/extend/desktop-extensions)

## More from DotCraft

<p align="center"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/more.webp" width="830" alt="Satellite asking for access to run npm run test:contrast, the Oratorio board with Code blocks ignore the theme in To do, connected chat bots, and three avatars."></p>

- [**Satellite**](https://www.dotcraft.net/guide/satellite): let your agent work on another Windows PC. The person sharing it decides how much it can reach and can pause sharing at any time.
- [**Oratorio**](https://www.dotcraft.net/guide/oratorio/): your project board, built into Desktop. Local tasks and GitHub or GitLab issues and pull requests land on one board; hand a card to the agent and review the result.
- [**Chat bots**](https://www.dotcraft.net/guide/channels/): put DotCraft in the group chat so teammates can ask about the project without opening Desktop. Works with Feishu, QQ, Telegram, WeCom and WeChat.
- [**Avatar**](https://www.dotcraft.net/extend/sdks/typescript#avatar-package): the characters behind Desktop's pet and Agent Profiles, as React components for your own app.

## Contributing

Start with [CONTRIBUTING.md](./CONTRIBUTING.md).

## Credits

DotCraft is inspired by and thankful to:

- [HKUDS/nanobot](https://github.com/HKUDS/nanobot)
- [openai/codex](https://github.com/openai/codex)
- [microsoft/agent-framework](https://github.com/microsoft/agent-framework)
- [openai/symphony](https://github.com/openai/symphony)

## License

Apache License 2.0

<p>
  <a href="https://github.com/DotHarness">
    <picture>
      <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: no-preference)" type="image/webp" srcset="https://github.com/DotHarness/resources/raw/master/dotharness/signature-dark.webp">
      <source media="(prefers-color-scheme: dark)" srcset="https://github.com/DotHarness/resources/raw/master/dotharness/signature-dark.png">
      <source media="(prefers-reduced-motion: no-preference)" type="image/webp" srcset="https://github.com/DotHarness/resources/raw/master/dotharness/signature-light.webp">
      <img src="https://github.com/DotHarness/resources/raw/master/dotharness/signature-light.png" width="168" alt="DotHarness organization">
    </picture>
  </a>
</p>
