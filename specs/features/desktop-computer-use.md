# DotCraft Desktop Computer Use Specification

| Field | Value |
|-------|-------|
| **Version** | 0.28.1 |
| **Status** | Draft |
| **Date** | 2027-01-03 |
| **Parent Specs** | [Desktop Node REPL](node-repl.md), [Plugin Architecture](../architecture/plugin-architecture.md) |

Purpose: define how DotCraft Desktop lets the agent observe and operate native desktop applications on the user's Windows computer through the thread-bound Node REPL.

## 1. Scope

This spec covers:

- The `dotcraft.computer` host API exposed inside `NodeReplJs` on Windows Desktop.
- The Desktop-owned computer use runtime: driver process lifecycle, request admission, timeouts, turn cleanup, lock handling and the stop affordance.
- Application identity, blocked applications and per-application authorization.
- The MCP elicitation approval round trip used when an application has not been authorized.
- Mentioning an application in the composer, which authorizes it for that chat.
- The bundled `computer` plugin and the Computer use settings surface.

This spec does not define:

- Browser automation, which the Desktop browser runtimes own.
- macOS or Linux computer use.
- Remote control of Satellite machines; Satellite excludes remote input by design.

## 2. Goals

1. **One execution path**: the model reaches desktop applications only through `dotcraft.computer`, whose driver is owned and supervised by Desktop main.
2. **Application consent**: every observation or input targets one resolved application. Unknown applications require an explicit user decision; blocked applications are never operated.
3. **Visible and stoppable**: while computer use is active the user sees a persistent indicator on every display, sees where the agent acts, and can stop it with Escape.
4. **User priority**: input the user makes takes precedence; the runtime does not inject input over it.
5. **Bounded side effects**: one native request runs at a time on the machine, each request has a deadline, and turn end, cancellation and screen lock stop further input.
6. **Stable model surface**: the model-visible tool remains `NodeReplJs`; computer use adds a plugin skill, not a new tool schema.

## 3. Architecture

```text
NodeReplJs ──MCP tools/call──► Desktop node_repl MCP server ──► thread REPL worker
                                                                  └─ dotcraft.computer.* (host calls)
Desktop main: computer use runtime (one per Desktop process)
  ├─ API adapter ──► cua-driver (stdio MCP child process)
  ├─ window helper (child process): identity, focus, popups, secondary actions,
  │    user input, system pointer
  ├─ blocked applications, authorization
  ├─ MCP elicitation/create ──► AppServer mcpServer/elicitation/request ──► Desktop UI
  └─ display overlays (status pill, edge glow, agent cursor), Escape stop, lock handling
```

- **Desktop main** mounts the local `node_repl` MCP server onto local threads via runtime `additionalMcpServers` whenever a local Node REPL plugin is enabled, enforces `computer` plugin enablement on Windows, and owns the driver process, application authorization state, and all user-facing computer use surfaces. The REPL worker only relays host calls and never receives the driver path.
- **AppServer** bridges standard MCP `tools/call` (with `_meta["dotcraft/callContext"]`), `elicitation/create` (with `_meta` passthrough), and lifecycle `mcp_tool` hooks (`turn_ended`) without computer-use-specific protocol extensions.
- **cua-driver** is the execution layer. It is an external MIT-licensed binary pinned to one version and shipped with the Windows Desktop package.
- **The window helper** is a Desktop-owned process that answers what the driver does not: which application owns a window, where the focus is, which menus are open, and what covers a point. It also performs secondary actions through UI Automation, notices the user's own mouse and keyboard input, and hides the system pointer. It never injects mouse or keyboard input, and it reports only that input happened and that Escape was pressed, never which other keys.

The Node REPL is not an OS sandbox. The skill forbids launching the driver or native input tools directly; the authorization boundary applies to `dotcraft.computer`.

## 4. Host API

`dotcraft.computer` is present in the REPL only on Windows Desktop. Methods return promises; failures reject with an `Error` whose message starts with a stable code when one exists, for example `stale_element_token: ...`.

### 4.1 Types

- `App`: `{ id, displayName, isRunning, windows: [Window] }`. `id` is the application identity (Section 5). `windows` holds the application's windows from `list_windows()`.
- `Window`: `{ id, pid, title, app: { id, displayName } }`. `id` is the native window handle. The runtime re-resolves `app` from `id` on every call and ignores values supplied by the model.
- `Screenshot`: `{ id, width, height }`, the pixel space of one image of an observation. The first is the window, with the id `window`. The others are its open menus, dropdowns and other popups, front to back, at most four.

### 4.2 Methods

| Method | Behavior |
|---|---|
| `list_apps()` | Installed and running applications with their windows, excluding blocked applications. A running application that the Start menu does not list is included through its windows. |
| `list_windows()` | On-screen top-level windows, excluding windows of blocked applications. |
| `get_window({ id })` | One window from `list_windows()` by handle. |
| `launch_app({ app })` | Launches an application by an `id` returned from `list_apps()` in the same turn, or by the absolute path of an existing `.exe` file. Links in the path are resolved first, so authorization and the blocked list see the real file. Requires authorization of that application. |
| `get_window_state({ window, include_screenshot = true, include_text = false })` | Returns `{ window, screenshots: [Screenshot], accessibility: { tree, focused_element?, selected_elements?, selected_text? } \| null }`. At least one of the two includes must be true. Screenshots are attached to the evaluation's image output automatically; the model must not re-emit them. |
| `click({ window, element_index? , x?, y?, screenshot_id = "window", click_count = 1, mouse_button = "left" })` | Clicks an element from the latest accessibility observation of that window, or a pixel of one of its latest screenshots. |
| `type_text({ window, text })` | Types literal text into the focused control. |
| `press_key({ window, key })` | Presses a key or chord written as `+`-separated names such as `ctrl+s`, `Return`, `Tab`, `Escape`, `F5`. Modifiers are `ctrl`, `shift` and `alt`; key names follow the driver's vocabulary. Windows-logo keys (`super`, `win`, `meta`, `cmd`) are rejected. |
| `scroll({ window, x, y, screenshot_id = "window", scrollX = 0, scrollY = 0 })` | Scrolls at a screenshot pixel. Positive `scrollY` scrolls down and positive `scrollX` scrolls right, in wheel notches. |
| `set_value({ window, element_index, value })` | Sets the value of an element from the latest accessibility observation. |
| `drag({ window, from_x, from_y, to_x, to_y })` | Drags between screenshot pixels. |
| `perform_secondary_action({ window, element_index, action })` | Performs `invoke`, `expand`, `collapse`, `toggle`, `select`, `scroll_up`, `scroll_down`, `scroll_left`, `scroll_right` or `scroll_into_view` on an element from the latest accessibility observation, without mouse or keyboard input. |
| `activate_window({ window })` | Brings the window to the foreground. |

Element indexes are valid only for the latest observation of their window; any later observation replaces them, including one without a screenshot. Pixel coordinates are in the pixel space of the screenshot they name. Input methods bring the target window to the front when it is not there, and leave it there, so that a menu opened by one action is still open for the next.

Accessibility results add, when the application exposes them:

- `focused_element` and each of `selected_elements`: the element's line in `tree`, or its role and name when the tree does not contain it.
- `selected_text`: the text selected in the focused element, at most 4000 characters.

They describe only the observed window and its popups. Password fields report neither value nor selection. Missing popups or focus details never fail an observation.

A click, scroll or drag at a pixel needs an earlier screenshot of the window. Before a click, scroll or drag, the runtime checks each position after the window is in front:

- When the window or popup has moved, been resized or closed since the observation that supplied the position, the call fails with `window_changed`.
- When another window is above the position, the call fails with `window_covered` and names that window.

In both cases nothing was clicked.

Every method that takes `window` or `app` is authorized first (Section 6). `list_apps`, `list_windows` and `get_window` are not authorization-gated.

### 4.3 Stable failure codes

| Code | Meaning |
|---|---|
| `computer_use_busy` | Another computer use request is running on this Desktop. The call is not queued. |
| `computer_use_stopped` | The user stopped computer use for this turn, or the desktop was locked. Every later call in the same turn fails with this code. |
| `app_blocked` | The target application is blocked (Section 6.1). |
| `app_not_approved` | The user declined, the turn ended before an answer, or the thread policy denied access. |
| `app_unidentified` | The runtime could not resolve the window's application. |
| `window_changed` | The window or popup is not where the latest observation saw it. No input was sent; observe again. |
| `window_covered` | Another window is above the position. No input was sent. |
| `action_unavailable` | The element does not support the secondary action. |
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
3. Allows applications already approved in the current thread or turn, including those the user mentioned (Section 6.4).
4. Otherwise sends an MCP `elicitation/create` form request for the evaluation (Section 7) and allows or fails with `app_not_approved` according to the result.

### 6.3 Persistence

- **Always**: Desktop settings `computerUse.alwaysAllowedApps` is the only persistent store: `[{ id, displayName }]`. Desktop adds an entry when the user answers a computer use elicitation with `acceptAlways`. The Settings page lists entries and can remove them, but cannot add them.
- **This thread**: `acceptForSession` is recorded in memory by the Desktop computer use runtime for the owning thread until the thread is reset, deleted, or Desktop restarts.

### 6.4 Mentioned applications

- In a local chat on Windows, the composer `@` menu offers applications while the `computer` plugin is installed and enabled ([Desktop Client](../clients/desktop-client.md) Section 5.15.1).
- Sending a message that mentions an application records the same approval as `acceptForSession` for the receiving thread, once AppServer accepts the message. This covers new, steered and queued messages. Inserting a mention without sending it approves nothing.
- Only the structured mention in the user's own submission approves. Link text in a message, pasted link text, and text written by the model or a tool, never does.
- A mention does not unblock an application, and applies only to the application identity it carries. When the application's window resolves to another identity, the approval card is shown as usual.
- The approval is not restored with the conversation: after a restart, an application mentioned in an earlier message asks again.

## 7. Approval Round Trip

- The `node_repl` MCP server sends a standard MCP `elicitation/create` (`mode: "form"`) request tied to the active `NodeReplJs` tool call. Its `requestedSchema` offers `decision` (`acceptForSession` or `acceptAlways`) and its `_meta` carries `{ approvalKind: "computerUse", operation: "use", target, targetLabel }`.
- AppServer forwards the elicitation via `mcpServer/elicitation/request` with `_meta` preserved to subscribed clients supporting `mcpElicitation`. When no capable subscriber exists, elicitation fails closed with `app_not_approved`.
- While the elicitation is pending, the evaluation deadline is paused on Desktop. The elicitation stays pending until it is answered, the tool call is cancelled, or computer use stops for the turn. Cancelling and stopping withdraw it, which closes the question in every client and allows nothing.
- When a computer-use elicitation arrives for the thread and turn that currently own computer use, Desktop brings its main window to the front and shows that thread.
- The Desktop elicitation dialog recognizes `_meta.approvalKind === "computerUse"` and offers three choices: always allow, allow for this thread, and decline. They map to `{ action: "accept", content: { decision: "acceptAlways" } }`, `{ action: "accept", content: { decision: "acceptForSession" } }`, and `{ action: "decline" }`.

## 8. Runtime

### 8.1 Enablement

- Computer use is available only on Windows Desktop.
- The bundled `computer` plugin contributes the computer use skill and lifecycle `mcp_tool` hooks (`Stop`, `Interrupt`, `SubagentStop` → `node_repl.turn_ended` with `skipIfDormant: true`). Desktop attaches `node_repl` to local threads when any of `browser`, `chrome`, or (on Windows) `computer` is enabled, and admits `dotcraft.computer.*` host calls only when the `computer` plugin is enabled for the workspace.
- The Settings page's "Any app" toggle installs the plugin when missing and enables or disables it.

### 8.2 Driver process

- Desktop starts the driver lazily on the first gated or listing call, with telemetry, update checks and its own cursor overlay disabled, and verifies its version before use. Only the driver tools needed by Section 4 are called.
- A driver process serves at most one turn. When the turn that owns computer use ends, Desktop stops admitting calls for it, waits a bounded time for the in-flight call and closes the driver. A call from another turn closes the previous turn's driver first.
- The window helper starts and ends with the driver. When a request to it exceeds its deadline, it is terminated and restarted on the next use.
- Desktop teardown and application quit close the driver.

### 8.3 Admission and deadlines

- One computer use request runs at a time per Desktop process. A concurrent request fails immediately with `computer_use_busy`.
- `launch_app` and `list_apps` have a 15 second deadline and other requests have 10 seconds. A request that exceeds its deadline fails with `timeout`; the driver is terminated and restarted on the next call.
- Cancelling or timing out the outer evaluation abandons the in-flight request, discards its late result, and sends no further input.

### 8.4 Stop affordance, user priority and lock

- From the first computer use call until the turn ends, Desktop shows an overlay on every connected display: a status pill at the top that names the stop key, and a glow along the edges. Displays connected, removed or rearranged meanwhile gain, lose or move their overlay.
- The overlays also draw the agent cursor (Section 8.5). They never take focus or pointer input and are excluded from screen capture, so the agent does not see them in its screenshots.
- While the overlays are visible, Escape stops computer use for the turn, including while an approval is pending or an action is running. Escape that the runtime itself injects does not trigger the stop, and the user's Escape still does while the runtime injects its own.
- Input methods yield to the user. Before `click`, `type_text`, `press_key`, `scroll`, `drag` or `activate_window` reaches the driver, Desktop fails the call with `user_input_detected` if the user has used the mouse or keyboard since the turn started, the latest observation, or the latest granted approval, whichever is last. `set_value`, `perform_secondary_action`, `launch_app` and observations do not inject input and are not checked.
  - Input is the user's unless the driver injected it during an action. Input from remote control software therefore counts as the user's between actions.
  - Input that arrives while an action is running does not interrupt it. The next input method fails.
  - Windows hides input from Desktop while an application with higher privileges is in front. Pointer movement is still detected then, by position. Keyboard input is detected from the system idle time, which has one-second resolution.
- Locking the workstation stops computer use for the turn.
- Stopping terminates the driver, hides the overlays, withdraws a pending approval, and makes later calls in the same turn fail with `computer_use_stopped`. The turn itself continues so the model can report what happened.

### 8.5 Agent cursor

The agent cursor shows the user where DotCraft is about to act. It is the same cursor, motion and label as in the in-app browser ([Desktop In-App Browser](desktop-inapp-browser.md) Section 12), drawn on the display that contains the target.

- Before `click`, `scroll`, `drag`, `set_value` and `perform_secondary_action` act, the cursor moves to the target: the centre of the element, or the screenshot pixel. The action waits for the cursor to arrive, for at most 1500 ms. The checks for user input (Section 8.4) and for a moved or covered target (Section 4.2) run after the cursor arrives.
- The cursor looks pressed while a click or drag is being delivered, and moves to the end point during a drag.
- The first move on a display starts from the user's pointer when it is on that display. The cursor leaves one display before it appears on another.
- While a `NodeReplJs` run that has a `title` uses computer use, the label beside the cursor shows that title.
- Actions without a position leave the cursor where it is. A target whose position is unknown does too, and a cursor failure never fails or blocks an action beyond the arrival bound.
- The system pointer is hidden from the first time the agent cursor moves, so that only one pointer is visible. It returns as soon as the user moves the mouse, clicks or scrolls, and is hidden again at the agent cursor's next move.
- The system pointer also returns when the turn ends and when computer use stops. If Desktop or the window helper crashes or is terminated, Windows shows the pointer again at the next mouse move. Failing to hide it never fails an action.
- The cursor never moves the system pointer. With reduced motion, it appears at each target without travelling.

## 9. Presentation

- The pill and the glow use the user's accent color. The pill keeps a dark surface so that it reads over any wallpaper, and a highlight passes over its text while computer use runs. With reduced motion, the highlight and the glow are still.
- Screenshots produced by `get_window_state` appear in the `NodeReplJs` tool result image output.
- A `NodeReplJs` call that used `dotcraft.computer` is shown as computer use even when the browser plugin registered the tool ([Desktop Node REPL](node-repl.md)).
- The computer use approval card shows the application's icon and identity, asks whether DotCraft may use it, and offers the three choices in Section 7.
- Until the user has allowed an application from that card once, it also says in one sentence that DotCraft sends screenshots of the application to the model.
- When a completed turn used computer use on a supported browser whose DotCraft extension is missing, the latest response suggests installing it, because the extension works in the background. The suggestion needs the Browser plugin to be installed and enabled. Installing opens the extension's store page. The suggestion appears at most once in 24 hours, and stays away for 7 days after the user dismisses it.
- Settings › Computer use offers the Any app toggle, one row per installed supported browser, and the always-allowed application list.
- A browser row shows the browser's logo, full name, and connection status. Its button installs or turns on the browser extension plugin when that plugin is not ready, opens the extension's store page when the extension is missing, and otherwise opens the browser's page. Once the extension is ready the row shows a toggle that shows or hides that browser in the composer `@` menu, and turning it off does not turn the plugin off. Without a supported browser the group says so.
- A browser's page lists the browser, the DotCraft extension, the connection component, and the connection, each with its state and, when it is not ready, the action that fixes it: open the browser, open its extension page, or install or repair the connection component.
- Opening settings from the extension popup shows Settings › Computer use.

## 10. Packaging

- The Windows package ships the pinned `cua-driver` release for the target architecture with its MIT license, after verifying its SHA-256 and Authenticode signer; a cached archive is re-verified before packaging.
- No other driver components, installers or scheduled tasks are shipped or registered.
