# DotCraft Browser Extension Runtime Specification

| Field | Value |
|-------|-------|
| **Version** | 0.18.4 |
| **Status** | Living |
| **Date** | 2026-12-12 |
| **Parent Specs** | [Plugin Architecture](../architecture/plugin-architecture.md), [Desktop In-App Browser Runtime](desktop-inapp-browser.md) |

Purpose: define how DotCraft automates the user's own Chromium browsers, Google Chrome and Microsoft Edge, through the DotCraft browser extension. Each running extension instance is a browser-use backend of its own. It serves the shared backend primitives with `chrome.tabs` and `chrome.debugger`, and owns tab ownership, tab groups, and the automation overlay in its browser. A native messaging host only bridges it into the browser-use pipe namespace. Page semantics run in the Node REPL page engine that drives every backend, so the in-app browser and the extension share one implementation and differ only where a user-owned browser profile requires it.

## 1. Scope

This spec covers:

- Supported browsers and how an extension backend identifies itself.
- The extension backend: sessions, tab ownership, turn end, differences from the in-app backend, debugger attachment, and the automation overlay.
- The native host bridge and how extension backends join the browser-use pipe namespace.
- Backend selection, connection recovery, setup checks, diagnostics, and agent recovery.

This spec does not define:

- The browser client API, the page engine, backend primitives, timeouts, cancellation, or result limits. [Desktop In-App Browser Runtime](desktop-inapp-browser.md) owns them for every backend.
- Extension store publication, enterprise policy, or extension branding.
- Access to cookies, passwords, local storage, history, or other profile storage.

## 2. Goals

1. **One page engine**: locators, snapshots, frames, waits, input, and screenshots run in the Node REPL page engine for every backend, so a fix applies to the in-app browser and the extension alike.
2. **Thin backends**: an extension backend serves primitives and browser-local state only. It holds no page semantics.
3. **One backend per browser**: every connected extension instance is an independent backend with a stable browser family.
4. **Self-healing transport**: the extension and native host reconnect without user action after either restarts, and selecting the browser again recovers a session from a disconnect.
5. **Observable automation**: a controlled tab shows the automation overlay and agent cursor.
6. **Privacy preservation**: diagnostics never include page bodies, cookies, storage, full URLs, profile paths, pipe paths, extension ids, instance ids, or native host manifest paths.

## 3. Supported Browsers

| Family | Display name | Detected by | Internal schemes | Extension management page |
|--------|--------------|-------------|------------------|---------------------------|
| `chrome` | Google Chrome | User agent contains `Chrome/` and no other family marker | `chrome:` | `chrome://extensions` |
| `edge` | Microsoft Edge | User agent contains `Edg/` | `edge:`, `chrome:` | `edge://extensions` |

The extension determines its family from the user agent when its service worker starts. Desktop setup tooling reads one browser descriptor per family with its display names, extension management page, internal schemes, and each platform's commands, install locations, process names, user data directory, and native messaging location. Adding a Chromium browser means adding a descriptor and a detection rule, without new transport or engine code.

Every family runs the same extension bundle, either from its browser extension store (when published) or unpacked in local development using a fixed manifest public key. The native messaging host manifest allows every configured store and development extension origin (`allowed_origins`), so store-installed and local development builds both connect without extra configuration.

## 4. Architecture

| Layer | Runs in | Responsibility |
|-------|---------|----------------|
| Browser client and page engine | Node REPL task process | Discovers backends in the browser-use pipe namespace, exposes `agent.browsers`, and runs page semantics through backend primitives. |
| Native host | Process started by the browser | Registers one browser-use pipe for its extension instance and forwards frames between pipe connections and the extension's native messaging port. It never interprets commands. |
| Extension backend | Extension service worker | Serves the backend primitives with `chrome.tabs` and `chrome.debugger`, owns tab ownership, tab groups, and the overlay, and reports its identity. |
| Desktop | Desktop main process | Sends `turnEnded` to every extension backend in the namespace when a Node REPL thread's turn ends, and checks backend reachability for setup status. It holds no extension backend state. |

The extension, its native host, and the setup scripts ship in the bundled `browser` plugin together with the in-app browser, so one plugin enables the in-app browser, Chrome, and Edge.

The extension keeps its native messaging port open while the browser runs. When the port closes, the extension detaches every tab, hides every overlay, and forgets session state, because no client can reach it to finalize.

## 5. Backend Identity, Sessions, and Tabs

`getInfo` returns:

| Field | Value |
|-------|-------|
| `id` | The family, `chrome` or `edge`. |
| `type` | `extension` |
| `family` | The family. |
| `name` | The family's short display name, `Chrome` or `Edge`. |
| `version` | The extension version. |
| `capabilities` | The capabilities this backend supports (§6). |
| `metadata.extensionInstanceId` | A random id the extension creates once and keeps in its local extension storage. It distinguishes two profiles of the same family. |

`ping` and `getInfo` need no session metadata. Every other command carries `session_id` and `turn_id`, and fails with `SessionMetadataMissing` without them. An extension backend serves every DotCraft session. It keys tabs, attachments, marks, and tab groups by `session_id`, and omits `metadata.dotcraftSessionId`. A command carrying `is_subagent: true` marks its session as a SubAgent session.

Tab ownership states, typed finalization, and marks follow the shared tab ownership rules. Backend tab ids are the browser's own tab ids. A tab is controlled by at most one session: claiming a tab another session controls fails with `InvalidArgument`, and a session that only listed a tab never stops, detaches, or releases it. `claimUserTab` accepts only a tab from the session's latest `getUserTabs` result.

Turn end:

- Every session command records browser use for its `turn_id`. `turnEnded { session_id, turn_id }` finalizes the session's tabs with the turn's marks only when that turn used the browser and was not already finalized.
- `turnEnded` with `isSubagent: true`, or for a SubAgent session, closes every agent-created tab and releases every claimed tab regardless of marks, then forgets the session.
- A backend ignores `turnEnded` for a session it does not know.

## 6. Differences from the In-App Backend

| Area | Extension behavior |
|------|--------------------|
| Tabs | Backend tabs are tabs in the user's profile. Agent-created tabs open in the last focused normal window, in one tab group per session titled with the session name (`DotCraft` until the session is named). Naming the session retitles its groups. The first created tab of a session is activated, later tabs, hidden tabs, and SubAgent tabs open in the background. |
| User tabs | `getUserTabs` lists normal `http`, `https`, and `file` tabs with title, URL, loading, and the browser's active state only. Agent-created tabs under agent management are not listed. Listed tabs are not controlled until claimed. Released agent-created tabs are listed as user tabs. |
| Presentation | No viewer tabs, panel focus changes, or `visibility` capability. |
| Navigation policy | In-app domain approval does not apply: the user's own profile is the trust boundary. Navigation accepts `http`, `https`, `file`, and `about:blank`. Internal pages of every supported family, `devtools:`, extension pages, and every supported family's extension store cannot be controlled or listed. |
| Viewport | The natural size is the tab's content size. The `viewport` capability applies as in the in-app browser. |
| Screenshots | The backend declares no capture surface, so the page engine captures through CDP. A background tab is activated in its window before capture. |
| Cursor | Rendered by the automation overlay (§8), with the arrival rules of the in-app virtual cursor. |
| Backend-specific commands | Tab marks, viewport set and reset, tab state, close, back, forward, and reload. Every other command type fails with `UnsupportedApi`. |
| Downloads, uploads, file choosers, history | Unsupported, as in the in-app browser. |

## 7. Native Host Bridge

The browser starts the native host when the extension connects its native messaging port. The host listens on one browser-use pipe for as long as the port is open:

| Platform | Address Shape |
|----------|---------------|
| Windows | `\\.\pipe\dotcraft-browser-use-extension-<pid>-<nonce>` |
| macOS/Linux | `<tempdir>/dotcraft-browser-use/extension-<nonce>.sock` |

Pipe connections speak the same framed JSON-RPC as every browser-use backend. Several Node REPL processes can connect at once, so the host assigns each pipe connection an id and wraps every frame it forwards as `{ connection, message }`, in both directions. The extension answers on the connection that asked, and sends CDP events and detach notifications to the connections that attached the tab, explicitly or through a CDP command. When a pipe connection closes, the host tells the extension, which cancels that connection's pending commands. When the native messaging port closes, the host removes its pipe and exits.

Native messaging limits a message from the host to the extension to 1 MB, so the host answers a larger request with `InvalidArgument` without forwarding it. Responses and events are not subject to that limit. A frame that is not JSON is answered with a parse error.

The native host manifest uses one host name, `com.dotcraft.chromeextension`, for every family. Setup installs it for one family or for every supported family. On macOS and Linux it writes the manifest into each family's per-user native messaging directory. On Windows it writes one manifest file under the DotCraft local application data folder and points both `HKCU\Software\Google\Chrome\NativeMessagingHosts` and `HKCU\Software\Microsoft\Edge\NativeMessagingHosts` at it, so Edge never depends on reading another browser's key.

## 8. Debugger Attachment and Automation Overlay

- The backend attaches a tab on the first CDP-backed command for it and keeps the attachment, so the browser's debugging banner appears once and stays while the session controls the tab.
- Release, close, retention at finalization, turn end, and native port closure detach the tab.
- A detach with reason `canceled_by_user` means the user stopped automation from the browser's banner. The backend reports it as a detach event, commands in flight on that tab fail with `CommandCancelled`, and the overlay hides. The next command re-attaches, so the agent asks the user before resuming.
- Another debugger on the tab, or an uncontrollable page, fails with `DebuggerUnavailable`.
- A tab shows the overlay while it is automation-active. The overlay renders an edge glow and the agent cursor in a closed shadow root on the top document, above page content, with no pointer events. Snapshots, locators, DOM-CUA, and screenshots exclude it. Navigation removes the overlay with the document, and the extension restores it on the new document while the tab is still active. `moveMouse` animates the overlay cursor when the tab is active in a focused window, and waits for arrival within the in-app bound. Overlay failures never fail a command.

## 9. Backend Selection

The browser client discovers every backend in the namespace. When a requested backend is not among those found, `agent.browsers.get` discovers again once before failing, so a browser connected after setup is still found.

| Request | Selects |
|---------|---------|
| `get("iab")` | The in-app browser. |
| `get("chrome")`, `get("edge")` | The first connected backend of that family. |
| `get("extension")` | The first connected extension backend of any family. |

A family or `extension` request with no connected backend fails with `BridgeDisconnected` naming the browser. `agent.browsers.list()` discovers newly connected extension backends, drops closed ones, and returns every backend with its `id`, `name`, `type`, `family`, and capabilities.

The bundled Browser skill selects once per task. When the user names Chrome or Edge, it uses exactly that family and, when that family is unavailable, says so instead of substituting another browser. A mention of the Browser plugin whose path carries `browserFamily=chrome` or `browserFamily=edge` names that browser. A request for the user's own browser, its tabs, or a signed-in session with no named family uses `extension`; other browser work uses `iab`.

## 10. Connection Recovery

- The extension connects its native messaging port when its service worker starts. After a disconnect it retries after 5 seconds and through a 30-second alarm until connected. The popup reports `connected`, `reconnecting`, or `disconnected`.
- A pipe connection that closes fails its pending and later commands on that browser handle with `BridgeDisconnected`, and the handle stays invalid. Selecting the browser again with `agent.browsers.get` discovers a backend of that family, and fails with `BridgeDisconnected` while none is connected.
- A backend that is unreachable at turn end has already released its tabs when its native port closed.

## 11. Setup Status, Diagnostics, and Errors

`dotcraft.chrome.checkSetup({ browser })` returns normalized setup checks keyed by family. With `browser` it returns that family, and without it every installed family:

```json
{
  "edge": {
    "installed": { "ok": true, "code": "browserInstalled", "message": "Microsoft Edge is installed." },
    "running": { "ok": true, "code": "browserRunning", "message": "Microsoft Edge is running." },
    "extension": { "ok": true, "code": "extensionReady", "message": "DotCraft extension is ready." },
    "nativeHost": { "ok": true, "code": "nativeHostReady", "message": "Native host is installed." },
    "backend": { "ok": true, "code": "backendConnected", "message": "Microsoft Edge is connected." }
  }
}
```

Each check has `ok`, a stable `code`, a short user-safe `message`, and optional `action` and `safeDetails`. Messages that concern the browser name the family's display name. Codes are the same for every family:

| Check | Codes |
|-------|-------|
| `installed` | `browserInstalled`, `browserMissing` |
| `running` | `browserRunning`, `browserNotRunning` |
| `extension` | `extensionReady`, `extensionMissing`, `extensionDisabled` |
| `nativeHost` | `nativeHostReady`, `nativeHostMissing`, `nativeHostNeedsRepair` |
| `backend` | `backendConnected`, `backendDisconnected` |

The `backend` check succeeds when an extension backend of that family answers `getInfo`. Overall status per family follows this priority: browser missing, extension not ready, native host missing, browser not running, backend disconnected, connected.

Setup scripts that concern one browser accept `--browser chrome|edge`, default to `chrome`, and read that family's descriptor. The installed browsers check reports every installed supported family. The extension check inspects all accepted store and development extension ids for the family in the last used profile of the family's user data directory, preferring an enabled installation. The native host check verifies every family's manifest location, all expected origins for that family, and on Windows every family's registry key, unless `--browser` limits it to one family. It reports `nativeHostNeedsRepair` when the installed launcher does not start the current plugin's native host script or does not allow the expected origins. Installing a missing extension registers the native host if needed and opens the family's published store listing URL in that browser (falling back to the family's extension management page when no store URL is configured); opening the extension management page targets the family's own extensions page.

Allowed diagnostics: session, turn, evaluation, and command ids, backend family, method, status, elapsed time, timeout, cancellation flag, error category, and candidate count. Forbidden diagnostics are listed in §2.

Extension backends add these categories to the shared ones: `BrowserNotInstalled`, `BrowserNotRunning`, `ExtensionMissing`, `ExtensionDisabled`, `NativeHostInvalid`, `BridgeDisconnected`. Messages name the family's display name.

Agent recovery:

- `BridgeDisconnected`: run `dotcraft.chrome.checkSetup({ browser })` for the selected family. If setup is otherwise healthy, ask the user to confirm that browser is open with the DotCraft extension enabled, then retry once.
- `CommandCancelled` after the user stopped the debugging banner: tell the user browser control was stopped and ask before resuming.
- `DebuggerUnavailable`: ask the user to close DevTools or another debugger on the tab, or choose a normal web page.
- Other categories follow [Desktop In-App Browser Runtime](desktop-inapp-browser.md#15-error-categories-and-diagnostics).
