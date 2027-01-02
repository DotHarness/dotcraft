# DotCraft Desktop In-App Browser Runtime Specification

| Field | Value |
|-------|-------|
| **Version** | 0.26.1 |
| **Status** | Living |
| **Date** | 2026-12-29 |
| **Parent Specs** | [Node REPL](node-repl.md) |

Purpose: define the behavior contract for DotCraft Desktop's browser automation runtime and its embedded in-app browser backend. The runtime is exposed to AppServer as `desktop-iab` and presents a browser-use compatible `iab` backend inside the thread-bound Node REPL. Page semantics run in a page engine inside the Node REPL task process, next to the browser client, and drive every backend through backend primitives. The in-app backend serves those primitives plus in-app commands: capture-surface screenshots, visibility, viewport, virtual cursor, input focus isolation, and domain approval. Extension backends, defined by [Browser Extension Runtime](browser-extension-runtime.md), reuse the same client, page engine, and primitives. This spec owns them for every backend.

## 1. Scope

This spec covers:

- Desktop embedded browser automation exposed through `NodeReplJs`.
- Browser client loading, the page engine, native pipe backend discovery, framed JSON-RPC transport, command lifecycle, cancellation, diagnostics, and cleanup semantics.
- Tab identity, ownership, navigation, screenshots, DOM access, Playwright-compatible helpers, coordinate input, DOM-CUA, and capability behavior.
- Viewer behavior that makes agent browser actions observable without stealing unrelated user focus.

This spec does not define:

- General user browsing UX unrelated to agent automation.
- Extension backends, the native host bridge, and extension setup. [Browser Extension Runtime](browser-extension-runtime.md) defines them.
- Automation against hidden profile data such as cookies, passwords, local storage, browser history, or cache databases.
- A model-visible browser API beyond the documented browser-use compatibility subset.

## 2. Goals

1. **Browser-use compatible API**: a DotCraft-owned browser client preserves the documented browser-use JavaScript shape; there is no separate model-visible shim.
2. **Thread-bound isolation**: browser sessions are isolated by thread/session metadata, while JavaScript bindings survive across Node REPL evaluations.
3. **Recoverable command failures**: navigation, locator, CDP, timeout, and unsupported-command errors fail the current browser promise, not the REPL runtime.
4. **Predictable tab ownership**: created, claimed, kept, released, and closed tabs have explicit lifecycle rules.
5. **Independent command readiness**: screenshots, DOM snapshots, locator waits, and coordinate actions use command-specific readiness instead of one global page-text gate.
6. **Observable automation**: agent actions remain visible through viewer tabs, automation state, and a virtual cursor.
7. **Safe diagnostics**: errors are actionable without leaking page bodies, credentials, hidden browser storage, pipe paths, or other sensitive data.

## 3. Architecture

The [Node REPL contract](node-repl.md) owns evaluation, lexical state, imports, task-process isolation and outer cancellation. Browser command failures reject only the command promise and preserve that environment.

The runtime has six layers:

1. **Desktop MCP mounting**: Desktop runs an in-process `node_repl` Streamable HTTP MCP server and attaches it to local threads via runtime-only `additionalMcpServers` whenever a local Node REPL plugin (`browser`, or on Windows `computer`) is enabled. Browser control needs the `browser` plugin, which [Desktop installs by default](../clients/desktop-client.md#613-default-browser-plugin). The user can open and browse pages in the in-app browser without it. AppServer invokes `NodeReplJs` via standard MCP `tools/call` carrying `_meta["dotcraft/callContext"]` (`threadId`, `turnId`, `callId`, `workspacePath`, `isSubagent`, `parentThreadId`).
2. **Desktop Node REPL manager**: routes each bound thread to a lazy persistent utility process while the Desktop connection is active, exposes `nodeRepl` and `dotcraft` (including `dotcraft.browserClientPath` and the active `dotcraft.browserSession`), and preserves REPL state across recoverable browser errors. It never pre-installs `agent`, `agent.browser`, `agent.browsers`, or `browser` globals; the browser client owns those APIs.
3. **DotCraft browser client**: provides `setupBrowserRuntime()`, discovers backends through `nodeRepl.nativePipe`, and returns an agent exposing `agent.browsers`, browser and tab handles, capabilities, and browser-use helpers. The in-app backend appears as `iab` and an extension backend by its browser family, such as `chrome`. The client sends page commands to the page engine and every other command straight to the backend.
4. **Page engine**: runs in the Node REPL task process and implements locators, DOM snapshots, frame routing, DOM-CUA node info, focused-frame evaluation, load-state waits, navigation failure reporting during waits, the virtual clipboard, tabs content, and dev logs. It opens its own connection to each backend the client discovered and uses only backend primitives (§7). Its state lasts as long as the task process.
5. **Desktop IAB backend server**: runs in the Desktop main process, listens on a local native pipe, speaks length-prefixed JSON-RPC, and maps backend primitives to viewer tabs, page CDP sessions, Desktop browser policy, virtual cursor state, screenshots, and diagnostics. It holds no page semantics.
6. **Viewer browser surface**: hosts in-app browser tabs as persistent page guests. Tab creation waits for guest readiness, including hidden automation tabs. Switching tasks or hiding the panel changes presentation without closing protected pages. [Thread Panels](desktop-thread-panels.md) defines browser snapshot restoration, detached-page suspension budgets, source-connection routing and file-authority isolation; ordinary inactive pages may suspend after checkpointing, while active automation remains protected. Explicit tab closure removes its durable entry; window closure disposes live pages after preserving snapshots. Ordinary menus never hide the page, and page viewport dimensions remain available while automation runs in the background. The viewer shows automation state, session name, last action hints, and the virtual cursor (§12), and keeps user focus stable after the initial agent-created tab open.

## 4. MCP Integration and Session Metadata

Desktop mounts its local `node_repl` MCP server onto local threads through runtime `additionalMcpServers` (isolated from remote workspaces) with a per-connection bearer-authenticated loopback endpoint.

Rules:

- Inside Node REPL the in-app backend id is `iab` and an extension backend's id is its browser family.
- `browserSession.sessionId` is the isolation key and normally equals `threadId` from `_meta["dotcraft/callContext"]`. `turnId` is forwarded when known, and `isSubagent: true` marks SubAgent threads. Backend commands from a SubAgent thread carry `is_subagent: true`.
- `evaluationId` changes for every Node REPL evaluation and drives command cancellation and late-result suppression.
- Bundled `browser` and `computer` plugins declare `Stop`, `Interrupt`, and `SubagentStop` `mcp_tool` hooks invoking the app-only `node_repl` tool `turn_ended` (`skipIfDormant: true`), so turn cleanup and SubAgent disposal run idempotently without custom AppServer RPCs.
- The in-app backend `getInfo` result includes `metadata.dotcraftSessionId` equal to the active `browserSession.sessionId`, so the browser client selects the current session's backend.
- Missing `sessionId` or `evaluationId` fails backend commands with `SessionMetadataMissing`.

## 5. Node REPL Environment

Desktop provides the browser client with:

| Global | Requirement |
|--------|-------------|
| `nodeRepl.nativePipe.createConnection(path)` | Opens a connection only to pipes in the DotCraft browser-use namespace (§6). |
| `nodeRepl.browser.execute(path, command)` | Runs a page command in the page engine against the backend on a browser-use namespace pipe, bound to the calling evaluation. |
| `nodeRepl.env` | Browser-client environment toggles. |
| `nodeRepl.tmpDir` | Platform temp directory used for pipe discovery. |
| `nodeRepl.write(value)` | Writes explicit text output to the evaluation logs. |
| `nodeRepl.emitImage(image)` | Displays screenshots and other images. |
| `nodeRepl.createElicitation(request)` | Routes browser-use confirmation prompts through Desktop approval UX. |
| `nodeRepl.fetch` | Optional, for browser-client compatibility; ambient network checks stay disabled. |
| `dotcraft.browserClientPath` | Absolute path to the bundled browser client entrypoint. |
| `dotcraft.browserSession` | Active browser session metadata for the current evaluation. |

`setupBrowserRuntime()` returns an agent for an explicit lexical binding.

Desktop serializes Node REPL evaluations per thread: an overlapping browser cell queues behind the active one instead of failing. Cancelling or resetting an active evaluation also cancels queued evaluations waiting on the same browser state.

Default browser-client environment:

- `BROWSER_USE_AVAILABLE_BACKENDS=iab,extension`
- `BROWSER_USE_DISABLE_AMBIENT_NETWORK=1`
- `BROWSER_USE_SECURITY_MODE=disabled-for-local-testing`

## 6. Native Pipe Transport

Every backend listens on its own local pipe in one browser-use namespace: the Windows pipe name prefix `dotcraft-browser-use-`, and the `<tempdir>/dotcraft-browser-use/` directory on macOS/Linux. The Desktop in-app backend uses:

| Platform | Address Shape |
|----------|---------------|
| Windows | `\\.\pipe\dotcraft-browser-use-dotcraft-<pid>-<nonce>` |
| macOS/Linux | `<tempdir>/dotcraft-browser-use/dotcraft-<pid>-<nonce>.sock` |

Extension backend pipes use the shapes in [Browser Extension Runtime](browser-extension-runtime.md#7-native-host-bridge).

Rules:

- The browser client discovers addresses by listing the namespace. A candidate that does not answer `getInfo` within 2 seconds is skipped.
- Connections use 4-byte little-endian length-prefixed frames carrying JSON-RPC 2.0 requests, responses, and notifications. There is no newline-delimited JSON or TCP port.
- `nodeRepl.nativePipe.createConnection` rejects paths outside the browser-use namespace.
- Pipe paths never appear in diagnostics or UI.

Example exchange:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "getInfo",
  "params": { "session_id": "thread_abc", "turn_id": "turn_123" } }
```

```json
{ "jsonrpc": "2.0", "id": 1,
  "result": { "id": "iab", "name": "DotCraft In-App Browser",
              "metadata": { "dotcraftSessionId": "thread_abc" } } }
```

## 7. Backend Primitives

The backend implements the primitives the browser-use client expects. Public JavaScript APIs are owned by the browser client; primitives are not model-visible tools.

| Method | Requirement |
|--------|-------------|
| `ping` | Health check for discovery and reconnect. |
| `getInfo` | Returns the backend id, type, name, safe capabilities, and backend metadata. The in-app backend returns id `iab`, `metadata.dotcraftSessionId`, and declares capture-surface screenshots. |
| `getTabs` | Lists tabs owned by the current session. |
| `getUserTabs` | Lists claimable user tabs with safe title, URL, and recency metadata, and the `mentionId` that a [browser tab mention](../clients/desktop-client.md#5151-plugin-browser-and-app-mentions) carries. |
| `getUserHistory` | Always fails with `UnsupportedApi`; Desktop never reads browser history. |
| `claimUserTab` | Adopts a tab from the latest `getUserTabs` result for the same session. |
| `createTab` | Creates a viewer browser tab and returns a backend tab id. A `hidden` tab is not listed, presented, or selected. |
| `finalizeTabs` | Applies typed keep, release, and close rules. |
| `nameSession` | Updates viewer automation session labels. |
| `attach` / `detach` | Manages top-level CDP attachment for a tab. |
| `attachTarget` / `detachTarget` | Manages target-scoped CDP sessions for frames and related targets. |
| `executeCdp` | Runs a CDP command with timeout, cancellation, and result-size limits. A `passive` command leaves the tab's automation state unchanged. |
| `moveMouse` | Moves the virtual cursor only; never dispatches page input. |
| `executeUnhandledCommand` | Handles backend-specific commands (§10). |
| `turnEnded` | Applies turn cleanup (§8) for one session. Extension backends serve it. In-app turn cleanup runs in Desktop (§13). |

The page engine reaches a backend only through these primitives, the CDP events the backend forwards, and the `tab_state` command every backend serves, which reports a tab's URL, title, loading state, and the latest main-frame navigation failure. On its first command for a tab in a task process, the engine attaches the tab, re-arms frame auto-attachment so it learns every out-of-process frame, and enables the page and runtime CDP domains. Its own CDP commands are passive and carry the calling evaluation's session metadata.

Backend tab ids are stable numeric ids scoped to the browser session, independent of viewer tab ids. Website guests use Desktop's shared persistent profile; local file-preview guests use a window-owned private session. The initial target URL selects the profile even when a tab starts at `about:blank`. Navigating an existing automation handle or CDP target across these categories is rejected with guidance to create a new tab, rather than replacing its identity or granting website guests local-file access. Explicit `file:` navigation is normalized to the local viewer protocol and uses the owning window's existing workspace or external-file grants; it never grants access to an arbitrary filesystem path merely because automation requested it.

Target-scoped CDP sessions exist only when the debugger can attach the target and returns a concrete `sessionId`; otherwise frame or OOPIF targets fail with `UnsupportedApi` rather than silently routing to the top-level page. Out-of-process frames are auto-attached as their own execution targets. A cross-origin frame that shares its parent's process is reached through an isolated world in the parent's session, recreated once if it no longer exists.

## 8. Tab Ownership and Finalize

Each session tracks tab ownership:

| State | Meaning |
|-------|---------|
| `user` | Viewer browser tab exists outside the agent session. |
| `claimed` | The session adopted a user tab returned by the latest `getUserTabs` call. |
| `created` | The session created the tab through browser-use APIs. |
| `kept` | The session explicitly kept the tab at finalization. |
| `released` | The session released a claimed/adopted tab at finalization. |
| `closed` | The session closed an agent-created tab at finalization. |

Rules:

- Agent-created tabs are regular viewer tabs. The first tab may open the browser panel when visibility was requested before creation. Later tab creation does not change the user's selection.
- An in-app browser visibility request belongs to its conversation and target tab. A request to show the browser waits until its conversation is foreground, then selects the target in that conversation's panel. Hiding or closing the target cancels a pending show. Hiding changes the displayed panel only when that conversation and tab are selected. Background browser work continues without presenting its page.
- At finalization, agent-created tabs close and claimed tabs release by default. Release removes agent registrations, debugger connections, listeners, and page caches without destroying or reloading the page, which stays discoverable for re-acquisition.
- Stale or guessed tab ids are rejected with `TabStale` or `InvalidArgument`.
- Only a turn that used browser commands triggers automatic cleanup on completion, failure, or cancellation; evaluation completion does not. `tab.markDeliverable()` releases the page from agent management at cleanup, leaving it a user page. `tab.markHandoff()` keeps a temporary page under agent management until the next browser-using turn. The latest mark wins and is consumed at cleanup.
- SubAgent sessions are isolated and disposable: `visibility` is omitted from `getInfo` capabilities and `browser_visibility_set` fails with `UnsupportedApi`, agent-created SubAgent tabs are not exposed to the conversation viewer panel, and when a SubAgent turn ends, closes, or disconnects, Desktop unconditionally closes all agent-created tabs, clears automation state, and disposes the SubAgent's browser and Node REPL runtime regardless of `markDeliverable()` or `markHandoff()` marks.
- `browser.tabs.finalize({ keep: [{ tab, status: "deliverable"|"handoff" }] })` performs early cleanup and writes equivalent marks. Keep entries must be typed when typed finalize is advertised.
- Temporary inspection tabs are closed with `tab.close()` or by finalization. `browser.tabs.content({ urls })` is preferred for read-only fetches; its temporary pages are hidden: they never appear in the tab strip, steal focus, or affect first-tab focus.
- Visible automation tabs appear in the viewer when exposed and disappear when closed by `tab.close()`, finalize, reset, or cleanup.

## 9. Navigation and Readiness

Navigation is command-scoped and never depends on a successful DOM snapshot.

- Local development hosts such as `localhost:3000`, `127.0.0.1:5173`, and `[::1]:8080` default to `http://` when no scheme is supplied.
- Navigation is subject to Desktop browser policy: external-domain approval, allowed domains, and blocked domains.
- A main-frame load failure becomes a structured navigation failure with safe error code, description, and requested and final URL summaries.
- After a failed navigation, snapshots report the actual page URL or error-page URL, never the failed target as loaded. Chromium error pages are never reported as successful navigation.
- `tab.back()` and `tab.forward()` read the tab's current navigation history when called and fail with `NavigationFailed` when there is no previous or next entry.
- DOM, locator, and accessibility commands use their own readiness. DOM snapshots may proceed for an `interactive` or `complete` document with a body, even when text and interactable-element heuristics are empty.
- `waitForLoadState("domcontentloaded")` completes for an already loaded tab when `document.readyState` is `interactive` or `complete` and a body exists; readiness sampling does not depend on animation frames, which hidden tabs throttle.
- No page-text heuristic is a global precondition for unrelated commands.

## 10. Page Data and API Compatibility

The model-visible Browser API is defined by the bundled browser client and the bundled Browser skill documentation (§16).

API shape:

- `agent.browsers`, browser and tab handles, locators, CUA, DOM-CUA, capabilities, and helpers are model-facing only once `setupBrowserRuntime()` returns them.
- Capabilities use explicit handles: `const visibility = await browser.capabilities.get("visibility"); await visibility.set(true);`.
- Unsupported APIs fail with `UnsupportedApi` and a stable English fallback message instead of being absent, hanging, or silently ignored.
- `browser.tabs.list()` and `browser.user.openTabs()` return serializable `TabInfo` objects; callers use `browser.tabs.get(info.id)` or `browser.user.claimTab(info)` to obtain handles.
- `browser.tabs.selected()` returns the active automation tab handle or `undefined`; it never creates a tab.
- `tabs.new(url?)` is a Desktop IAB extension; with a URL it performs exactly one backend navigation.
- `tab.screenshot()` uses the backend's capture-surface screenshot command when the backend declares one, and page engine CDP capture otherwise. Raw `Page.captureScreenshot` remains a low-level primitive.
- `waitForLoadState` observes the backend load state; it is never a client-side no-op. Navigation and wait APIs consume real CDP events.

Supported subset: `tabs.new/selected/list/get/content/finalize`, `browser.user.openTabs/claimTab`, browser `visibility` and `viewport` capabilities, `tab.goto/back/forward/reload/title/url`, screenshots, virtual clipboard `readText/writeText/read/write`, `playwright.evaluate(fnOrExpression, arg?, options?)`, `domSnapshot`, `waitForURL`, `waitForLoadState`, `waitForTimeout`, `expectNavigation`, common locator reads and actions, cached `locator.all()`, `locator.filter/and/or`, scoped `locator(selector, options)`, `getByRole/Text/Label/Placeholder/TestId`, `frameLocator` for same-origin, cross-origin, and out-of-process frames, coordinate CUA, DOM-CUA, `pageAssets.list/bundle`, and page-defined WebMCP tools through `tab.capabilities.get("webmcp")` when the current page advertises them. Playwright-compatible helpers are backed by CDP primitives; a helper that cannot be implemented safely is not claimed as supported.

The page engine handles the page commands the bundled client sends: tabs content, dev logs, clipboard, DOM snapshot, load-state waits, locator operations, DOM-CUA node info, focused-frame evaluation, and screenshots for backends without a capture surface. Backend `executeUnhandledCommand` handles only backend-specific commands. For the in-app backend these are tab marks, browser visibility and viewport, capture-surface screenshots, tab state, and tab close/back/forward/reload. Back, forward, and reload resolve once the tab stops loading. Every other command type, including `tab_content_export`, fails with `UnsupportedApi`.

Dev logs list console API calls and uncaught exceptions from a tab's top document. Recording starts at the page engine's first command for that tab in the current task process and includes what the current document logged before that command.

Restricted capabilities:

- `playwright.evaluate` is bounded read-only evaluation. It rejects common navigation, DOM mutation, storage mutation, network-send, scroll, click, focus, and form side effects; interaction belongs to locators, CUA, DOM-CUA, navigation, or waits.
- Agent downloads (`waitForEvent("download")`, CUA media download), file choosers, uploads, `browser.user.history()`, and complex content exports fail with `UnsupportedApi`. Ordinary page-initiated user downloads still work. `pageAssets.bundle()` is the supported automation file-transfer path, using the client's file-transfer prompt, Desktop approval, and safe temp output.
- WebMCP is limited to tools the current page exposes through `navigator.modelContext`. `tab.capabilities.list()` omits `webmcp` unless the page exposes usable `getTools` and `executeTool`. Tools are never synthesized from hidden browser state, extension storage, cookies, or profile data.

Snapshots and frames:

- `domSnapshot()` returns a string from the host's shared observation implementation; callers parse JSON explicitly. JSON snapshots order top-level fields `title`, `url`, `bodyText`, `accessibilitySnapshot`, `elements`. Snapshot and DOM-CUA identifiers refer to the same observed elements and are opaque.
- Snapshots, locators, and DOM-CUA reach every frame. A frame the page cannot enter is read through its frame execution target: its elements follow the parent's, its accessibility tree appears as an indented `- iframe "<name or src>" [frameSelectors=<JSON array>]:` entry, and its body text is appended to `bodyText` within the 4000-character bound. An unreadable frame is recorded as `... : unavailable (<reason>)` and never fails the snapshot. Snapshots read at most 200 elements and 16 such frames.
- Every element inside a frame carries `frameSelectors`, the owner frame selectors from the top document inward, usable in order with chained `frameLocator()` calls. Top-document elements omit the field.
- `frameLocator` scopes resolve in the page until reaching a frame the page cannot enter, then continue inside that frame's execution target.
- `playwright.evaluate` and `tabs.content` read only the top document.
- Bounding boxes and locator click points from any frame are top-level viewport CSS pixels, mapped through each frame owner's current content quad when the snapshot or action completes, so moved, scrolled, and transformed frames map correctly.
- Virtual clipboard copy, cut, and paste act in the focused frame, following the active element through frames the page cannot enter.

Result limits: page text, DOM snapshots, console logs, and evaluate results are size-limited before crossing the REPL boundary, by default 1 MB. `ResultTooLarge` includes the limit and coarse size metadata when known, never the content.

## 11. Viewport and Screenshots

Viewport rules:

- A visible tab lays out at the panel's content size. A hidden tab keeps its last visible size; a never-visible tab uses 1280x720.
- `viewport.set({ width, height })` applies an explicit viewport (scale factor 1, non-mobile) to the session's selected tab, or its first controlled tab. Width is clamped to 240-4096 and height to 160-4096. `viewport.reset()` returns the tab to its natural size. Both resolve after the emulation is applied.
- When the session controls no tab, `set` and `reset` are held and applied once to the next tab the session creates or controls; turn end discards a held request.
- Releasing a tab clears its explicit viewport; deactivation keeps it.
- The user can give a tab a size with the [device toolbar](desktop-browser-feedback.md#device-toolbar). It is the tab's natural size, visible or hidden, and an explicit viewport takes precedence over it.
- Emulation updates per tab are serialized, superseded updates are skipped, every CDP command waits for pending updates, and emulation is reapplied when the debugger attaches.
- A visible tab with an explicit viewport or a user size is scaled down, together with its virtual cursor, to fit the panel.
- Agent-facing documentation describes the default viewport without fixed dimensions.

Screenshot rules:

- Screenshots work on empty, loading, or error pages and never require body text.
- Viewport screenshots never change the page's layout size; image dimensions equal the CSS viewport used by coordinate input.
- Screenshots are JPEG at quality 80 and only return frames produced after the request, within the operation deadline.
- A backend without a capture surface is captured by the page engine with `Page.captureScreenshot`, clipped to the CSS visual viewport, the CSS content size for full-page screenshots, or the requested crop, at the scale that keeps image pixels equal to CSS pixels.
- A visible tab in a shown, unminimized window is captured in place. Any other tab is painted on an invisible, non-interactive capture surface at its current layout size, without changing panel visibility or focus.
- Full-page and cropped screenshots, including low-level `Page.captureScreenshot` with `captureBeyondViewport` and a clip, use a capture surface no smaller than the current layout size, so a small crop does not reflow the page.
- Visible pages and active automation are not background-throttled.
- Screenshot diagnostics carry bounded metadata (stage, elapsed time, dimensions, throttling, outcome), never image data or page content. Cancellation, timeout, debugger detachment, and page closure release all temporary resources; late results cannot affect a later operation.
- Screenshot commands serialize per page. A raw CDP screencast prevents an internal one from starting, and internal screencast events are never exposed to raw CDP subscribers.

## 12. Coordinate Input, Virtual Cursor, and DOM-CUA

Coordinate and DOM-CUA behavior is independent of the DOM snapshot path.

Virtual cursor rules:

- Backend commands that act on a tab mark it automation-active. Turn cleanup, release, retention, and cancellation deactivate it.
- The viewer renders the cursor in a non-interactive overlay above the page. It is never part of the page DOM, page screenshots, or DOM reads.
- The cursor is shown only while its tab is automation-active and visible. Deactivation hides it; release clears its position.
- `moveMouse` assigns each move an increasing sequence number. When the owner window is focused and the tab is visible, the move animates and the backend waits, bounded by 1500 ms, for the renderer's arrival acknowledgement for that sequence; otherwise the cursor snaps and the call returns immediately. `waitForArrival: false` never waits. Late acknowledgements for older sequences are ignored.
- Cursor failures never fail an action, and a cursor wait never exceeds the arrival bound.
- While a `NodeReplJs` run that has a `title` acts on a tab, the cursor shows that title in a label, the same words the chat shows for the run. A run without a title shows the cursor alone.
- The label sits below and to the right of the cursor tip, with its corner nearest the tip squared. Near the right edge it moves to the left of the tip, and near the bottom edge above it, so it stays inside the page. It is one line, at most 240 px wide, and longer titles end in an ellipsis.
- The label moves with the cursor and appears with it. It fades when the run ends or the tab stops being automation-active, and the next run replaces it. Like the cursor, it never takes input and is never part of the page DOM, page screenshots, or DOM reads, and it never delays an action.

Input rules:

- Coordinate actions require object-shaped finite coordinates such as `{ x: 940, y: 444 }` in CSS pixels of the current viewport, the same space as viewport screenshots. Positional calls such as `tab.cua.click(940, 444)` fail with `InvalidArgument` and a message showing the object form.
- Page input is dispatched only through CDP `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, and `Input.insertText`. Other `Input.*` methods fail with `UnsupportedApi`. Input waits for pending viewport emulation and runs with focus emulation enabled.
- On Windows x64, an automated guest can focus its own editor without taking over the host's system text-input target or canceling the host's IME composition, including when the guest is hidden or another thread is selected. Automated keyboard input and Escape stay within the targeted guest or its focused iframe.
- Native input isolation starts before the automated guest's initial navigation and is tied to the supported Electron build. If the native module or runtime validation is unavailable on Windows x64, browser automation fails rather than running through an unisolated path. Other platforms retain their existing focus handling.
- A real mouse press in the guest permits user takeover. Presentation updates do not rearm isolation after takeover. The next automated page command rearms it, and automation deactivation releases it. Guest destruction removes its native registration, including after navigation.
- Pointer sequences:
  - move: cursor move, then a button-less mouse move;
  - click: cursor move, mouse move, then one press/release pair per click count with increasing `clickCount`. If the page starts loading within 250 ms, the click waits up to 3 seconds for `DOMContentLoaded` or `load` without failing on timeout; a blocked navigation fails it;
  - drag: move and press at the start, a held-button move per later point, then release; a failure releases the button best-effort;
  - scroll: cursor move, mouse move, then a wheel event at the origin with the distance as `deltaX`/`deltaY`.
- Typing dispatches a synthetic paste to the focused element; when the page does not cancel it, the text is inserted into the focused input, textarea, or editable element.
- Key presses parse `+`-joined chords with a US keyboard layout; keys go down in order and up in reverse with full key metadata, and a key held with non-Shift modifiers produces no text. Copy, cut, and paste chords act on the virtual clipboard; other native clipboard shortcuts fail.
- Copy and cut from credential-like fields copy and delete nothing: input, textarea, or select elements that are hidden or whose `type`, `autocomplete`, `id`, `name`, `placeholder`, `aria-label`, or `title` names a username, email, one-time code, password, OTP, 2FA/MFA, or phone field. Copied markup drops the `value` of such inputs.
- Locator clicks require a visible, enabled target, scroll it into view, wait for a stable box, then use the click sequence. Locator `fill`, `type`, and `press` focus their target through the DOM without moving the cursor; `fill` and `type` then use the paste path and `press` the key sequence.
- CUA scroll treats `x`/`y` as viewport origin and `scrollX`/`scrollY` or `deltaX`/`deltaY` as distance. Zero-distance CUA scroll fails clearly.
- DOM-CUA scroll without a `node_id` treats `x`/`y` as distance from the viewport center. With a `node_id`, the node center is the origin and `x`/`y`, `scrollX`/`scrollY`, or `deltaX`/`deltaY` are distance aliases.

DOM-CUA node rules:

- Visible node discovery uses CDP DOM, accessibility, and layout data, not a parsed snapshot string.
- Node ids are numeric strings from a per-tab counter, never reused within a tab, and bound to their element's document (frame and loader), so the same element in the same document keeps its id across snapshots. An id fails with `NodeStale` when its element is absent from the latest snapshot, its document changed, or the element is detached. Remembered ids are dropped on top-level document change, beyond 5000 remembered ids, and on tab close.
- Actions resolve the current element box at action time and fail with `TabStale`, `NodeStale`, or `LocatorStrictModeViolation` when the target is invalid or ambiguous.

## 13. Timeouts, Cancellation, and Recovery

| Level | Owner | Effect |
|-------|-------|--------|
| Evaluation timeout/cancel | Desktop Node REPL manager | Cancels backend commands, then terminates the task process under the Node REPL contract, which stops page engine work. |
| Browser command timeout/cancel | Browser client, page engine, backend | Fails only the current browser promise and preserves thread REPL state. |

Rules:

- Browser commands carry a command id and the active `sessionId`, `turnId`, and `evaluationId`. Timeouts are clamped to `1..120000` ms.
- `CommandTimeout` errors include safe structured data such as operation, command type, CDP method, tab id, and URL summary when available.
- Operations that cannot safely overlap on one page or CDP session run through an ordered per-tab queue.
- MCP `notifications/cancelled` and outer evaluation timeout first cancel pending backend commands for the matching `evaluationId`, and late results are ignored.
- The page engine binds each page command to the evaluation that issued it. Once that evaluation ends, the engine sends no further primitives for the command and drops results that arrive later.
- When a pipe connection closes, the backend cancels that connection's pending commands.
- Debugger CDP events and detachment, including detachment the backend requested, are forwarded as `onCDPEvent` notifications with `{ tabId, sessionId? }` source metadata.
- In-app turn cleanup runs in the Desktop process through the `turn_ended` hook (§4) and terminal turn notifications. The same events send `turnEnded` to every extension backend in the namespace, which ignores sessions it does not know.
- Recoverable browser errors never clear `browser`, `tab`, or unrelated user-defined bindings.
- Outer process ownership and recovery follow [Node REPL](node-repl.md#process-ownership-and-cancellation).

## 14. Security, Privacy, and Policy

Desktop browser policy is authoritative.

- External navigation follows approval, allowed-domain, and blocked-domain settings.
- Browser automation never exposes cookies, passwords, localStorage, IndexedDB, browser history, cache databases, or hidden profile paths through diagnostics or helper APIs.
- On the in-app backend, `executeCdp` refuses the commands that return cookies, pause requests with their headers, or relay a raw command to another target, with `UnsupportedApi`. It also drops the network events that carry raw request and response headers. Page script still sees the cookies its own page can read. The extension backend does not apply these limits.
- URL diagnostics use safe summaries when a URL may contain credentials, tokens, search params, or fragments.
- Page bodies, DOM text, request and response bodies, and console payloads appear in diagnostics only as an explicitly requested command result within result-size limits.
- Native pipe paths, process ids with nonces, extension ids, and local profile paths never appear in UI or ordinary logs.
- Ambient browser-client network checks are disabled by default; policy enforcement never depends on them.

## 15. Error Categories and Diagnostics

Stable IAB error categories: `IabBackendUnavailable`, `SessionMetadataMissing`, `PolicyBlocked`, `ApprovalDenied`, `NavigationFailed`, `CommandTimeout`, `CommandCancelled`, `ResultTooLarge`, `DebuggerUnavailable`, `UnsupportedApi`, `InvalidArgument`, `LocatorStrictModeViolation`, `TabStale`, `NodeStale`, `PageClosed`.

Client-visible errors carry a stable `code`, short English fallback text, and safe structured params when useful, without the sensitive fields in [Section 14](#14-security-privacy-and-policy). The browser client preserves the backend `code` and safe `data` on the JavaScript `Error`, so callers can inspect fields such as navigation `validatedURL`, `finalURL`, and safe error descriptions.

Agent recovery guidance:

- `IabBackendUnavailable`: retry browser runtime setup in the current REPL context; if it repeats, ask the user to restart Desktop.
- `NavigationFailed`: inspect the safe error code and final URL summary before retrying; Chromium error pages are not success.
- `CommandTimeout`: narrow the command or increase that command's timeout; resetting the REPL is not the first step.
- `ResultTooLarge`: filter page-side, request smaller content, or chunk.
- `UnsupportedApi`: use the documented compatibility subset.
- `InvalidArgument`: fix the call shape before retrying.

## 16. Browser Skill Contract

The bundled Browser skill and the runtime documentation returned by `browser.documentation()` are part of the runtime contract because they teach the model how to call the browser API.

- The bundled plugin resource and the browser client's bundled documentation are the sources of truth; workspace-installed copies are derived artifacts.
- The skill covers surface choice, the choice between the in-app browser (`iab`) and the user's Chrome or Edge (`chrome`, `edge`, or `extension`, as [Browser Extension Runtime](browser-extension-runtime.md#9-backend-selection) defines), user-facing progress wording, bootstrap through `dotcraft.browserClientPath`, the `NodeReplJs` tool, output through `nodeRepl.write` and `nodeRepl.emitImage`, persistent bindings, and stale-tab recovery. It states that `agent` comes from the bundled browser client and requires reading the complete runtime documentation before the first browser action.
- The runtime documentation contains the supported API (tabs, the Playwright-compatible subset, DOM-CUA, coordinate actions), operating guidance (observation, locator discipline, strict locator failures, search-result narrowing, bounded evaluate, tab reuse, temporary-tab cleanup, search and URL fallback limits, and stopping repeated verification once an authoritative page signal is present), visibility guidance, browser safety, and the confirmation policy for data transmission, account and permission changes, uploads, messages, purchases, browser permission prompts, and actions that require user hand-off.
- Topic guidance for screenshots, viewport, page assets, and WebMCP is listed with when to read it, returned by `agent.documentation.get(name)`, and filtered by backend capabilities.
- Examples match the actual asynchronous API shape, including the explicit capability-handle form. `tab.playwright` is described as a supported subset; methods absent from the bundled client, such as `locator.evaluate()`, are not encouraged.
- The documentation never describes APIs missing from the client or unsupported by the backend. Plugin-root imports from other runtimes, alternate browser-control fallbacks, ordinary downloads, file choosers, uploads, raw CDP capability, and browsing history are not documented as capabilities.
- Model-facing text omits details the model cannot act on, such as internal ids, process and reset mechanics, backend command names, and internal product names.
