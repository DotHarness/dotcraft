---
title: 隐私政策
description: DotCraft 桌面端、运行时及浏览器扩展如何处理你的数据。
sidebar: false
---

# 隐私政策

*最后更新：2026 年 12 月 27 日*

DotCraft 是由 DotHarness 发布的开源、本地优先（local-first）AI Agent 运行时、桌面端应用及配套浏览器扩展。本政策说明 DotCraft 本地应用以及适用于 Google Chrome 和 Microsoft Edge 的 DotCraft 浏览器扩展如何处理数据。

## 本地优先架构

DotCraft 运行在你自己的设备或自托管环境中。会话记录、工作区记忆、配置、Skills 与日志均保存在你本地的工作区或用户 `.craft` 目录下，除非你主动配置外部同步或远程宿主。

DotHarness 不为 DotCraft 运营遥测收集服务，也不会收集、存储或出售你的浏览数据、工作区文件或对话内容。

## 浏览器扩展的数据处理

DotCraft 浏览器扩展将你现有的 Chrome 或 Edge 浏览器连接到本地安装的 DotCraft 桌面端，以便你在可见、可控的前提下委托浏览器任务。

- **仅限本地通信**：扩展仅通过浏览器原生的 Native Messaging 接口（`com.dotcraft.chromeextension`）与本机 DotCraft 桌面端通信。不会向 DotCraft 或 DotHarness 服务器发送任何浏览历史、Cookie、密码、表单内容或网页数据。
- **仅在用户发起任务时访问**：仅当你通过 DotCraft 桌面端发起或明确委托浏览器任务时，扩展才会读取相关标签页结构、执行交互或截图。受控标签页会归入专属的 DotCraft 标签组并显示页面内控制提示，你可以随时接管或停止。
- **最小化本地存储**：扩展仅使用 `chrome.storage` 在本机保存轻量的连接与会话状态。
- **无远程代码**：扩展的全部脚本均打包在商店签名的扩展包内，不会在运行时加载或执行外部代码。

## 第三方模型服务商与外部服务

当你在 DotCraft 中配置模型服务商、MCP 服务或消息通道时，任务涉及的提示词、工具结果以及网页上下文会由你的本地运行时直接发送到你选定的第三方服务商或自托管端点，并受对应服务商的隐私政策与条款约束。

## 数据共享与限定用途

- DotHarness 不会向第三方出售或出租用户数据。
- DotCraft 浏览器扩展访问的信息仅用于在本机 DotCraft 桌面端会话中完成用户请求的任务，绝不用于广告投放、用户画像、信用评估或借贷用途。
- DotCraft 不包含第三方统计分析 SDK 或广告追踪器。

## 你的控制权

- 你可以随时中止当前浏览器任务或关闭受控标签页。
- 你可以随时在 `chrome://extensions` 或 `edge://extensions` 中管理权限或卸载 DotCraft 扩展。
- 你可以随时删除本地 `.craft` 目录以清除会话历史、日志和配置。

## 开源透明与联系我们

DotCraft 源代码公开托管于 [github.com/DotHarness/dotcraft](https://github.com/DotHarness/dotcraft)。如有隐私相关问题或建议，请通过 [github.com/DotHarness/dotcraft/issues](https://github.com/DotHarness/dotcraft/issues) 联系我们。
