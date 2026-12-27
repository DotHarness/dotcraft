---
title: Privacy Policy
description: How DotCraft Desktop, the DotCraft runtime, and the DotCraft browser extension handle your data.
sidebar: false
---

# Privacy Policy

*Last updated: December 27, 2026*

DotCraft is an open-source, local-first AI agent runtime, Desktop application, and companion browser extension published by DotHarness. This policy explains how DotCraft handles data across the local application and the DotCraft browser extension for Google Chrome and Microsoft Edge.

## Local-First Architecture

DotCraft runs on your own machine or self-hosted infrastructure. Conversations, workspace memory, configuration, skills, and logs are stored locally under your workspace or user `.craft` directory unless you explicitly configure an external sync or remote host.

DotHarness does not operate a hosted telemetry service for DotCraft and does not collect, store, or sell your personal browsing data, workspace files, or conversation history.

## Browser Extension Data Handling

The DotCraft browser extension connects your existing Chrome or Edge browser to your locally installed DotCraft Desktop application so you can delegate observable browser tasks.

- **Local-only IPC**: The extension communicates exclusively with your local DotCraft Desktop application through the browser's Native Messaging API (`com.dotcraft.chromeextension`). No browsing history, cookies, passwords, form entries, or page content is transmitted to DotCraft or DotHarness servers.
- **Explicit user-initiated access**: The extension reads page structure, interacts with page elements, or captures screenshots only on tabs involved in a task you start or explicitly delegate in DotCraft Desktop. Automated tabs are placed in a dedicated DotCraft tab group with a visible on-page indicator, and you can take over or stop control at any time.
- **Minimal local storage**: The extension uses `chrome.storage` solely to store lightweight connection and session state on your device.
- **No remote code**: All extension code is bundled inside the signed store package. No external scripts are fetched or executed at runtime.

## Third-Party Model Providers and Services

When you configure an AI model provider, MCP server, or messaging channel in DotCraft, prompts, tool outputs, and any webpage content included in a task are sent directly from your local runtime to the third-party provider or endpoint you selected. That data is governed by the privacy policy and terms of the provider you choose.

## Data Sharing and Limited Use

- DotHarness does not sell or rent user data to third parties.
- Information accessed by the DotCraft browser extension is used solely to perform the user-requested browser task in your local DotCraft Desktop session, and never for advertising, profiling, creditworthiness, or lending purposes.
- DotCraft does not include third-party analytics SDKs or advertising trackers.

## Your Choices and Controls

- Stop any active browser task or close controlled tabs at any time.
- Revoke permissions or uninstall the DotCraft browser extension from `chrome://extensions` or `edge://extensions`.
- Delete local session history, logs, and configuration at any time by removing your local `.craft` data directories.

## Open-Source Transparency and Contact

DotCraft's source code is publicly auditable at [github.com/DotHarness/dotcraft](https://github.com/DotHarness/dotcraft). If you have questions or privacy concerns, open an issue at [github.com/DotHarness/dotcraft/issues](https://github.com/DotHarness/dotcraft/issues).
