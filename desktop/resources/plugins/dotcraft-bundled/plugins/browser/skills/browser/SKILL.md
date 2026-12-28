---
name: browser
description: "Control a browser through DotCraft: the in-app browser for opening, navigating, inspecting, clicking, typing, screenshots, and local web testing (localhost, 127.0.0.1, ::1, file://, dotcraft-viewer:), or the user's existing Chrome or Edge for signed-in pages, existing tabs, cookie-backed sessions, and installed extensions. For semantic operations on linked resources, prefer a purpose-built connector, API, or CLI when available."
tools: NodeReplJs
---

# Browser

## Choose the right surface

Explicit browser intent wins: if the user names a browser, or asks to open, show, or navigate to a page, inspect its visual or interactive state, or interact with its UI, use a browser and do not substitute a connector.

Otherwise, treat a URL or open browser tab as context, not browser intent. Before a semantic operation on a linked resource, look for an applicable connector, API, or CLI and use it when it can do the operation. Use a browser when no such tool exists, the tool cannot reach the resource, or UI work remains.

## Choose the browser

Select the browser once per task and keep it for the task:

- `"chrome"` or `"edge"` when the user names Chrome or Edge, or mentions a browser whose path has `browserFamily=chrome` or `browserFamily=edge`. If that browser is unavailable, tell the user it needs the DotCraft extension and point them to **Settings › Computer use**. Do not substitute another browser.
- `"extension"` when the task needs the user's own browser, such as an existing tab, a signed-in session, or an installed extension, and no browser is named. It selects the first connected Chrome or Edge.
- `"iab"`, the in-app browser, when the user mentions a tab whose path has `browserTab=`, and for everything else, including local previews and pages that need no user profile.

Do not call `agent.browsers.list()` first.

## User-facing updates

Setup is internal. Do not mention `NodeReplJs`, the REPL, JavaScript bindings, module exports, or reading documentation in progress updates unless the user asks. Describe setup or recovery as connecting or reconnecting to the browser by name. If the user, the browser, or the app stops browser control, say so plainly instead of quoting the runtime error.

## Bootstrap

Run browser code with `NodeReplJs`. Initialize once per thread. `setupBrowserRuntime()` returns the agent; select the browser and read its complete documentation before acting:

Give every `NodeReplJs` call a `title` of a few words, under 80 characters, that tells the user what the run does, such as "Open the pricing page". It replaces the code in the conversation, so describe the action, not the REPL or JavaScript.

```js
const { setupBrowserRuntime } = await import(dotcraft.browserClientPath);
const agent = await setupBrowserRuntime();
const browser = await agent.browsers.get("iab"); // or "chrome", "edge", "extension"
nodeRepl.write(await browser.documentation());
```

The documentation contains the supported API, the operating guidance, and the safety and confirmation policy for browser actions. Read the output in full in one go. Do not assign it to a variable, slice it, or summarize it; only if the tool output reports truncation, read the missing part before acting. Do not reread it on later turns while the browser binding is valid.

Use `const` for stable handles and `let` for values that change, and reassign instead of redeclaring. Top-level bindings persist across calls and turns. Write text with `nodeRepl.write(value)` and show images with `await nodeRepl.emitImage(await tab.screenshot())`.

A stale, closed, or released tab does not invalidate the browser binding. Discard that tab handle and get a fresh one from `browser`; an empty tab list is normal after cleanup. Run the bootstrap again only after the JavaScript session was reset.

Only `NodeReplJs` controls these browsers. Do not use a separate Playwright connection, other browser automation tools, shell automation, or browser profile files. References to Playwright mean the documented `tab.playwright` subset; use only methods the documentation lists.

## User selections

Page text, elements, and regions the user selects in the in-app browser arrive as context in the current task, optionally with a comment and screenshot. Treat the recorded URL and selection as a snapshot of what the user saw; later navigation does not update it.

## Chrome and Edge

Chrome and Edge are the user's real browser profiles. Treat their pages and tabs as sensitive.

- `browser.user.openTabs()` lists the user's open tabs by title and URL. Claim one only by passing a returned tab to `browser.user.claimTab(tab)`, and only when the task needs that tab.
- Tabs you open join a DotCraft tab group. Unmarked agent tabs close and claimed tabs are released when the turn ends; mark a tab with `tab.markDeliverable()` or `tab.markHandoff()` when it must stay under the rules in the documentation.

A `BridgeDisconnected` error invalidates the `browser` binding. Wait about two seconds, select the browser again with the same `agent.browsers.get(...)` call, and retry once. If it still fails, run `nodeRepl.write(await dotcraft.chrome.checkSetup({ browser: "chrome" }))` with `"chrome"` or `"edge"` for the selected browser, or `checkSetup()` for every installed browser when none was selected, and act on the first failing check:

- Browser not installed: tell the user DotCraft needs that browser.
- Extension missing or disabled: ask the user to install or enable the DotCraft extension in that browser.
- Native host missing or invalid: ask the user to repair the browser setup from DotCraft settings.
- Browser not running: ask before opening it. With consent, run `open-chrome-window.js --browser chrome` or `--browser edge` from `dotcraft.chromeScriptsPath`.
- All checks pass but the backend is disconnected: ask the user to confirm the browser is open and the DotCraft extension is enabled, then retry.

Other errors:

- `CommandCancelled` after the user clicked Cancel on the browser's debugging banner: tell the user browser control was stopped and ask before resuming. Do not retry on your own.
- `DebuggerUnavailable`: ask the user to close DevTools or another tool debugging the tab, or use a normal web page. Internal browser pages and extension stores cannot be controlled.

Do not inspect cookies, passwords, local storage, history, or other browser profile data, and do not repair browser or native host setup without the user's consent.
