<div align="center">

<img alt="DotCraft：基于 .NET 的开源 Agent，桌面应用及其背后的运行时。桌面应用打开 orbit 项目，两个 subagent 已完成，Agent 正在运行对比度检查。" src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/hero.webp" width="830">

[![Release](https://img.shields.io/github/v/release/DotHarness/dotcraft)](https://github.com/DotHarness/dotcraft/releases)
[![NuGet](https://img.shields.io/nuget/v/DotCraft.Harness?logo=nuget&label=NuGet)](https://www.nuget.org/profiles/DotHarness)
[![npm](https://img.shields.io/npm/v/%40dotcraft%2Fsdk?logo=npm&label=npm)](https://www.npmjs.com/org/dotcraft)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](./LICENSE)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-lightgrey)](https://github.com/DotHarness/dotcraft/releases)

[English](./README.md) · [官方文档](https://www.dotcraft.net/zh/) · [快速开始](https://www.dotcraft.net/zh/start/)

</div>

DotCraft 是基于 .NET 的开源 Agent。用桌面应用写代码、处理日常工作，在手机上随时跟进，也可以把同一个 Agent 装进你自己的应用，再用插件扩展它。

## 为什么选择 DotCraft

- **.NET 原生：** 把 DotCraft Desktop 背后的运行时嵌入你的 .NET 应用，或通过 SDK 和 MCP 接入现有产品。.NET 扩展可以添加工具和生命周期逻辑，Agent 能自己编写插件，并在宿主运行时直接替换。React 插件可以改造 Desktop 的界面。
- **一个 Agent，多个入口：** Desktop、CLI、IDE、手机和聊天机器人共用同一个工作区，在一处开始的任务可以在另一处接着做。你还可以通过 SSH 连接服务器上的 DotCraft，或借助卫星让 Agent 在另一台电脑上工作。
- **部署和成本由你掌控：** 在本地或自己的服务器上运行，选用你喜欢的模型提供商或 ChatGPT 订阅。长对话会复用提供商的缓存，已经发送过的上下文花费更少。
- **团队共享模型：** 在一台机器上集中保存 API key 和登录，团队其他机器上的 DotCraft 都通过它调用模型，无需各自保存密钥或直连模型提供商。

## 快速开始

**Desktop**

1. 从 [GitHub Releases](https://github.com/DotHarness/dotcraft/releases) 下载适用于 Windows、macOS 或 Linux 的安装包。
2. 选择一个项目目录作为工作区。
3. 接入模型：用 ChatGPT 订阅或 OpenRouter 账号登录，或者填入 OpenAI、Anthropic、Google Gemini 或 DeepSeek 的 API key。其他兼容 OpenAI 或 Anthropic 协议的服务也可以接入。

**CLI**

```bash
# macOS / Linux
curl -fsSL https://www.dotcraft.net/install.sh | bash
```

```powershell
# Windows PowerShell
irm https://www.dotcraft.net/install.ps1 | iex
```

完整说明请查看[快速开始](https://www.dotcraft.net/zh/start/)。

## Desktop

<p align="center"><a href="https://www.dotcraft.net/zh/start/desktop"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/desktop.webp" width="830" alt="DotCraft Desktop 里的指挥家：一条消息开启两个对话，分别写 2.4 版发布说明和修不稳定的上传测试。它随后汇报，测试修复需要批准。"></a></p>

一句话交代工作，跨项目跟进进度，需要你时再出面。

**开箱即用**

- **指挥家**：交代一次，它就在对应的项目里开启对话，跟进进度并向你汇报。
- **计划与 Subagent**：先确认步骤再动手，互不依赖的部分并行完成。
- **浏览器与电脑操控**：Agent 会打开你的应用检查自己的改动，也能操作你允许的 Windows 应用。
- **记忆与 Agent**：你的偏好和项目决定会带到之后的对话，一段描述就能变成可复用的 Agent。
- **自动修复**：你关注的拉取请求检查失败、有冲突或收到评审意见时，对话会自动醒来修复，等待期间不消耗 token。
- **自动化**：定时任务、长期目标和工作流在你离开时继续推进。

[Desktop 指南](https://www.dotcraft.net/zh/start/desktop) · [Subagent](https://www.dotcraft.net/zh/guide/subagents) · [电脑操控](https://www.dotcraft.net/zh/guide/computer-use) · [记忆](https://www.dotcraft.net/zh/guide/memory) · [Agent 预设](https://www.dotcraft.net/zh/guide/agent-profiles) · [自动修复](https://www.dotcraft.net/zh/guide/pull-request-auto-fix) · [自动化](https://www.dotcraft.net/zh/guide/automations)

## 手机 App

<p align="center"><a href="https://www.dotcraft.net/zh/start/mobile"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/mobile.webp" width="830" alt="DotCraft 手机 App 询问是否在 orbit 项目中运行 npm run test:contrast，可选 Allow once、Allow for session 或 Reject。"></a></p>

Agent 在你的电脑上干活时，你可以在手机上跟进：看哪些聊天在运行，处理审批和提问，追加消息或停止聊天，还能在任意项目里开新聊天。

**获取方式：** [下载](https://github.com/DotHarness/dotcraft/releases) Android App，然后在 Desktop 的**设置 → 连接 → 控制这台电脑**（macOS 上是**控制这台 Mac**）里扫码配对。

[手机 App 指南](https://www.dotcraft.net/zh/start/mobile) · [随处访问](https://www.dotcraft.net/zh/start/mobile#随处访问)

## CLI

<p align="center"><a href="https://www.dotcraft.net/zh/start/entry-points"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/cli.webp" width="830" alt="终端里运行 dotcraft exec &quot;Which colors in src/components are still hard-coded?&quot;：回答列出 Card.css 和 Chart.css 里仍然写死的颜色，并说明 Button.css 已经使用主题 token。"></a></p>

一条命令运行任务，答案直接回到终端，在笔记本、服务器或 CI 里都能用。

```bash
dotcraft exec "src/components 里还有哪些颜色是写死的？"
```

[入口概览](https://www.dotcraft.net/zh/start/entry-points) · [IDE](https://www.dotcraft.net/zh/start/editors)

## 装进你的产品

<p align="center"><a href="https://www.dotcraft.net/zh/extend/harness/"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/harness.webp" width="830" alt="Program.cs 用 ISessionService 创建线程，并流式输出 Agent 对 Check contrast in dark mode 的回复。"></a></p>

**Harness** 把 DotCraft Desktop 背后的完整 Agent 运行时装进你自己的 .NET 应用：会话、工具、审批和模型提供商，都跟随宿主的生命周期。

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

已经有自己的应用？用 **SDK** 让它成为 DotCraft 客户端：连接工作区、启动线程、运行一轮对话，支持 TypeScript 和 .NET。

```bash
npm install @dotcraft/sdk        # 或：dotnet add package DotCraft.Sdk
```

```ts
import { DotCraft } from "@dotcraft/sdk";

const dotcraft = await DotCraft.local({ workspacePath: "/path/to/workspace" });
const thread = await dotcraft.threads.start({ userId: "me" });
const result = await thread.run("Check contrast in dark mode.");
console.log(result.text);
```

[Harness 指南](https://www.dotcraft.net/zh/extend/harness/) · [.NET 扩展](https://www.dotcraft.net/zh/extend/dotnet-extensions) · [SDK 快速开始](https://www.dotcraft.net/zh/extend/sdks/quickstart) · [MCP Apps](https://www.dotcraft.net/zh/extend/mcp-apps) · [桌面扩展](https://www.dotcraft.net/zh/extend/desktop-extensions)

## 更多

<p align="center"><img src="https://github.com/DotHarness/resources/raw/master/dotcraft/readme/more.webp" width="830" alt="Satellite 请求运行 npm run test:contrast 的权限、Oratorio 看板上待办的 Code blocks ignore the theme、已连接的聊天机器人，以及三个 Avatar 形象。"></p>

- [**卫星**](https://www.dotcraft.net/zh/guide/satellite)：让你的 Agent 在另一台 Windows 电脑上工作。共享电脑的人决定开放多大范围，并可随时暂停共享。
- [**Oratorio**](https://www.dotcraft.net/zh/guide/oratorio/)：内置在 Desktop 里的项目看板。本地任务和 GitHub、GitLab 的 issue 与 pull request 汇集在同一块看板上；把卡片交给 Agent，再评审结果。
- [**聊天机器人**](https://www.dotcraft.net/zh/guide/channels/)：把 DotCraft 拉进群聊，团队成员不用打开 Desktop 也能问项目的事。支持飞书、QQ、Telegram、企业微信和微信。
- [**Avatar**](https://www.dotcraft.net/zh/extend/sdks/typescript#avatar-包)：Desktop 桌宠和 Agent 预设形象背后的角色，以 React 组件提供，可以放进你自己的应用。

## 贡献代码

开始前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 致谢

DotCraft 受以下项目启发，并向它们致谢：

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
      <img src="https://github.com/DotHarness/resources/raw/master/dotharness/signature-light.png" width="168" alt="DotHarness 组织主页">
    </picture>
  </a>
</p>
