# DotCraft Desktop Computer Use Specification

| Field | Value |
|-------|-------|
| **Version** | 0.16.1 |
| **Status** | Draft |
| **Date** | 2026-12-01 |
| **Parent Specs** | [Desktop Node REPL](node-repl.md), [Plugin Architecture](../architecture/plugin-architecture.md) |

Purpose: define how DotCraft Desktop lets the agent observe and operate native desktop applications on the user's Windows computer through the thread-bound Node REPL.

## 1. Scope

This spec covers:

- The `dotcraft.computer` host API exposed inside `NodeReplJs` on Windows Desktop.
- The Desktop-owned computer use runtime: driver process lifecycle, request admission, timeouts, turn cleanup, lock handling and the stop affordance.
- Application identity, blocked applications and per-application authorization.
- The MCP elicitation approval round trip used when an application has not been authorized.
- The bundled `computer` plugin and the Computer use settings surface.

This spec does not define:

- Browser automation, which the Desktop browser runtimes own.
- macOS or Linux computer use.
- Remote control of Satellite machines; Satellite excludes remote input by design.
- Pre-authorizing applications from the composer.

## 2. Goals

1. **One execution path**: the model reaches desktop applications only through `dotcraft.computer`, whose driver is owned and supervised by Desktop main.
2. **Application consent**: every observation or input targets one resolved application. Unknown applications require an explicit user decision; blocked applications are never operated.
3. **Visible and stoppable**: while computer use is active the user sees a persistent indicator and can stop it with Escape.
4. **User priority**: input the user makes takes precedence; the runtime does not inject input over it.
5. **Bounded side effects**: one native request runs at a time on the machine, each request has a deadline, and turn end, cancellation and screen lock stop further input.
6. **Stable model surface**: the model-visible tool remains `NodeReplJs`; computer use adds a plugin skill, not a new tool schema.

## 3. Architecture

```text
NodeReplJs ──MCP tools/call──► Desktop node_repl MCP server ──► thread REPL worker
                                                                  └─ dotcraft.computer.* (host calls)
Desktop main: computer use runtime (one per Desktop process)
  ├─ API adapter ──► cua-driver (stdio MCP child process)
  ├─ application identity, blocked applications, authorization
  ├─ MCP elicitation/create ──► AppServer mcpServer/elicitation/request ──► Desktop UI
  └─ status pill and edge glow, Escape stop, lock handling
```

- **Desktop main** mounts the local `node_repl` MCP server onto local threads via runtime `additionalMcpServers` whenever a local Node REPL plugin is enabled, enforces `computer` plugin enablement on Windows, and owns the driver process, application authorization state, and all user-facing computer use surfaces. The REPL worker only relays host calls and never receives the driver path.
- **AppServer** bridges standard MCP `tools/call` (with `_meta["dotcraft/callContext"]`), `elicitation/create` (with `_meta` passthrough), and lifecycle `mcp_tool` hooks (`turn_ended`) without computer-use-specific protocol extensions.
- **cua-driver** is the execution layer. It is an external MIT-licensed binary pinned to one version and shipped with the Windows Desktop package.

The Node REPL is not an OS sandbox. The skill forbids launching the driver or native input tools directly; the authorization boundary applies to `dotcraft.computer`.

## 4. Host API

`dotcraft.computer` is present in the REPL only on Windows Desktop. Methods return promises; failures reject with an `Error` whose message starts with a stable code when one exists, for example `stale_element_token: ...`.

### 4.1 Types

- `App`: `{ id, displayName, isRunning? }`. `id` is the application identity (Section 5).
- `Window`: `{ id, pid, title, app: { id, displayName } }`. `id` is the native window handle. The runtime re-resolves `app` from `id` on every call and ignores values supplied by the model.
- Screenshot: `{ width, height }`, the pixel space of that observation.

### 4.2 Methods

| Method | Behavior |
|---|---|
| `list_apps()` | Installed and running applications, excluding blocked applications. |
| `list_windows()` | On-screen top-level windows, excluding windows of blocked applications. |
| `get_window({ id })` | One window from `list_windows()` by handle. |
| `launch_app({ app })` | Launches an application by an `id` returned from `list_apps()` in the same turn. Requires authorization of that application. |
| `get_window_state({ window, include_screenshot = true, include_text = false })` | Returns `{ window, screenshots: [Screenshot], accessibility: { tree } \| null }`. At least one of the two includes must be true. Screenshots are attached to the evaluation's image output automatically; the model must not re-emit them. |
| `click({ window, element_index? , x?, y?, click_count = 1, mouse_button = "left" })` | Clicks an element from the latest accessibility observation of that window, or a pixel of its latest screenshot. |
| `type_text({ window, text })` | Types literal text into the focused control. |
| `press_key({ window, key })` | Presses a key or chord written as `+`-separated names such as `ctrl+s`, `Return`, `Tab`, `Escape`, `F5`. Modifiers are `ctrl`, `shift` and `alt`; key names follow the driver's vocabulary. Windows-logo keys (`super`, `win`, `meta`, `cmd`) are rejected. |
| `scroll({ window, x, y, scrollX = 0, scrollY = 0 })` | Scrolls at a screenshot pixel. Positive `scrollY` scrolls down and positive `scrollX` scrolls right, in wheel notches. |
| `set_value({ window, element_index, value })` | Sets the value of an element from the latest accessibility observation. |
| `drag({ window, from_x, from_y, to_x, to_y })` | Drags between screenshot pixels. |
| `activate_window({ window })` | Brings the window to the foreground. |

Element indexes are valid only for the latest observation of their window; any later observation replaces them, including one without a screenshot. Pixel coordinates are in the pixel space of the window's latest screenshot. Input methods use foreground delivery: the runtime activates the target window, injects input, and restores the previous foreground window and cursor where the driver can.

Every method that takes `window` or `app` is authorized first (Section 6). `list_apps`, `list_windows` and `get_window` are not authorization-gated.

### 4.3 Stable failure codes

| Code | Meaning |
|---|---|
| `computer_use_busy` | Another computer use request is running on this Desktop. The call is not queued. |
| `computer_use_stopped` | The user stopped computer use for this turn, or the desktop was locked. Every later call in the same turn fails with this code. |
| `app_blocked` | The target application is blocked (Section 6.1). |
| `app_not_approved` | The user declined, the turn ended before an answer, or the thread policy denied access. |
| `app_unidentified` | The runtime could not resolve the window's application. |
| `invalid_key` | A key or modifier name is not supported, or the chord uses a Windows-logo key. |
| `user_input_detected` | The user used the mouse or keyboard after the latest observation (Section 8.4). No input was sent; observe the window again before continuing. |
| `driver_unavailable` | The driver could not start or stopped unexpectedly. |
| `timeout` | The request exceeded its deadline; its effect is unknown and must be observed before retrying. |

Driver error codes such as `stale_element_token` or `ambiguous_window_target` pass through unchanged.

## 5. Application Identity

- A packaged application is identified by its Application User Model ID. A desktop application is identified by the absolute path of its executable.
- Desktop main resolves identity from the window handle, not from driver-reported process names. For a hosted packaged-app frame, identity comes from the hosted window's process.
- Display names come from the Start menu entry for packaged applications and from the executable's version information for desktop applications, falling back to the file name.
- Identities compare case-insensitively.
- Resolution results are cached per window handle until the turn ends. A window whose application cannot be resolved fails with `app_unidentified`.

## 6. Authorization

### 6.1 Blocked applications

DotCraft's own processes and the driver are never operated, listed or launched, and no approval is
requested. Desktop matches them by its own executable path and by executable file name. Every other
application is decided by authorization (Section 6.2).

### 6.2 Decision order

For each gated call, Desktop main:

1. Resolves the application and rejects blocked applications with `app_blocked`.
2. Allows applications listed in `computerUse.alwaysAllowedApps` in Desktop settings.
3. Allows applications already approved in the current thread or turn.
4. Otherwise sends an MCP `elicitation/create` form request for the evaluation (Section 7) and allows or fails with `app_not_approved` according to the result.

### 6.3 Persistence

- **Always**: Desktop settings `computerUse.alwaysAllowedApps` is the only persistent store: `[{ id, displayName }]`. Desktop adds an entry when the user answers a computer use elicitation with `acceptAlways`. The Settings page lists entries and can remove them, but cannot add them.
- **This thread**: `acceptForSession` is recorded in memory by the Desktop computer use runtime for the owning thread until the thread is reset, deleted, or Desktop restarts.

## 7. Approval Round Trip

- The `node_repl` MCP server sends a standard MCP `elicitation/create` (`mode: "form"`) request tied to the active `NodeReplJs` tool call. Its `requestedSchema` offers `decision` (`acceptForSession` or `acceptAlways`) and its `_meta` carries `{ approvalKind: "computerUse", operation: "use", target, targetLabel }`.
- AppServer forwards the elicitation via `mcpServer/elicitation/request` with `_meta` preserved to subscribed clients supporting `mcpElicitation`. When no capable subscriber exists, elicitation fails closed with `app_not_approved`.
- While the elicitation is pending, the evaluation deadline is paused on Desktop. The elicitation stays pending until answered or until the tool call is cancelled, which declines it.
- When a computer-use elicitation arrives for the thread and turn that currently own computer use, Desktop brings its main window to the front and shows that thread.
- The Desktop elicitation dialog recognizes `_meta.approvalKind === "computerUse"` and offers three choices: always allow, allow for this thread, and decline. They map to `{ action: "accept", content: { decision: "acceptAlways" } }`, `{ action: "accept", content: { decision: "acceptForSession" } }`, and `{ action: "decline" }`.

## 8. Runtime

### 8.1 Enablement

- Computer use is available only on Windows Desktop.
- The bundled `computer` plugin contributes the computer use skill and lifecycle `mcp_tool` hooks (`Stop`, `Interrupt`, `SubagentStop` → `node_repl.turn_ended` with `skipIfDormant: true`). Desktop attaches `node_repl` to local threads when any of `browser`, `chrome`, or (on Windows) `computer` is enabled, and admits `dotcraft.computer.*` host calls only when the `computer` plugin is enabled for the workspace.
- The Settings page's "Any app" toggle installs the plugin when missing and enables or disables it.

### 8.2 Driver process

- Desktop starts the driver lazily on the first gated or listing call, with telemetry and update checks disabled, and verifies its version before use. Only the driver tools needed by Section 4 are called.
- A driver process serves at most one turn. When the turn that owns computer use ends, Desktop stops admitting calls for it, waits a bounded time for the in-flight call and closes the driver. A call from another turn closes the previous turn's driver first.
- Desktop teardown and application quit close the driver.

### 8.3 Admission and deadlines

- One computer use request runs at a time per Desktop process. A concurrent request fails immediately with `computer_use_busy`.
- `launch_app` and `list_apps` have a 15 second deadline and other requests have 10 seconds. A request that exceeds its deadline fails with `timeout`; the driver is terminated and restarted on the next call.
- Cancelling or timing out the outer evaluation abandons the in-flight request and discards its late result.

### 8.4 Stop affordance, user priority and lock

- From the first computer use call until the turn ends, Desktop shows a non-focusable status indicator on the primary display that names the stop key, plus an edge glow. Both ignore the pointer and are excluded from screen capture; the driver's own cursor is the only cursor overlay.
- While the indicator is visible, Escape stops computer use for the turn. Escape that the runtime itself injects does not trigger the stop.
- Input methods yield to the user. Desktop records a baseline of the pointer position and time when the turn starts and after each observation, input method and granted approval. Before `click`, `type_text`, `press_key`, `scroll`, `drag` or `activate_window` reaches the driver, Desktop fails the call with `user_input_detected` if the pointer has moved or the system recorded input since the baseline. Pointer movement is detected exactly. Other input is detected from the system idle time, which has one-second resolution, so keyboard input within about a second of the baseline can go unnoticed. `set_value`, `launch_app` and observations do not inject input and are not checked.
- Locking the workstation stops computer use for the turn.
- Stopping terminates the driver, hides the indicator, and makes later calls in the same turn fail with `computer_use_stopped`. The turn itself continues so the model can report what happened.

## 9. Presentation

- Screenshots produced by `get_window_state` appear in the `NodeReplJs` tool result image output.
- A `NodeReplJs` call that used `dotcraft.computer` is shown as computer use even when the browser plugin registered the tool ([Desktop Node REPL](node-repl.md)).
- The computer use approval card asks whether DotCraft may use the named application and offers the three choices in Section 7.
- Settings › Computer use offers the Any app toggle, one row per installed supported browser, and the always-allowed application list.
- A browser row shows the browser's logo, full name, and connection status. Its button installs or turns on the browser extension plugin when that plugin is not ready, opens the browser's extension page when the extension is missing, and otherwise opens the browser's page. Once the extension is ready the row shows a toggle that shows or hides that browser in the composer `@` menu, and turning it off does not turn the plugin off. Without a supported browser the group says so.
- A browser's page lists the browser, the DotCraft extension, the connection component, and the connection, each with its state and, when it is not ready, the action that fixes it: open the browser, open its extension page, or install or repair the connection component.
- Opening settings from the extension popup shows Settings › Computer use.

## 10. Packaging

- The Windows package ships the pinned `cua-driver` release for the target architecture with its MIT license, after verifying its SHA-256 and Authenticode signer; a cached archive is re-verified before packaging.
- No other driver components, installers or scheduled tasks are shipped or registered.
