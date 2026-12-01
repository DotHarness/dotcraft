---
name: chrome
description: "Use the user's existing Chrome or Edge browser through the DotCraft browser extension. Use for authenticated or profile-dependent pages, existing browser tabs, cookie-backed sessions, and installed extensions. For local previews and pages that need no user profile, use the in-app browser instead."
tools: NodeReplJs
---

# Chrome and Edge

Chrome and Edge are the user's real browser profiles. Treat their pages and tabs as sensitive.

## User-facing updates

Setup is internal. Do not mention `NodeReplJs`, the REPL, JavaScript bindings, or reading documentation in progress updates unless the user asks. Describe setup or recovery as connecting or reconnecting to the browser by name. If the user or the browser stops browser control, say so plainly instead of quoting the runtime error.

## Bootstrap

Run browser code with `NodeReplJs`. Initialize once per thread, select the browser, and read its complete documentation before acting:

Give every `NodeReplJs` call a `title` of a few words, under 80 characters, that tells the user what the run does, such as "Check the order status". It replaces the code in the conversation, so describe the action, not the REPL or JavaScript.

```js
const { setupBrowserRuntime } = await import(dotcraft.browserClientPath);
const agent = await setupBrowserRuntime();
const browser = await agent.browsers.get("extension");
nodeRepl.write(await browser.documentation());
```

Select the browser once per task and keep it for the task. When the user names Chrome or Edge, pass exactly `"chrome"` or `"edge"` to `agent.browsers.get`. If that browser is unavailable, tell the user it needs the DotCraft extension and point them to **Settings › Computer use**. Do not substitute another browser. A browser mention whose path has `browserFamily=chrome` or `browserFamily=edge` names that browser. Otherwise pass `"extension"` for the first connected browser. Do not call `agent.browsers.list()` first.

The documentation contains the supported API, the operating guidance, and the safety and confirmation policy for browser actions. Read the output in full in one go. Do not assign it to a variable, slice it, or summarize it; only if the tool output reports truncation, read the missing part before acting. Do not reread it on later turns while the browser binding is valid.

Use `const` for stable handles and `let` for values that change, and reassign instead of redeclaring. Top-level bindings persist across calls and turns. Write text with `nodeRepl.write(value)` and show images with `await nodeRepl.emitImage(await tab.screenshot())`.

A stale, closed, or released tab does not invalidate the browser binding. Discard that tab handle and get a fresh one from `browser`. Run the bootstrap again only after the JavaScript session was reset.

Only `NodeReplJs` controls the browser. Do not use a separate Playwright connection, other browser automation tools, shell automation, or browser profile files.

## User tabs

- `browser.user.openTabs()` lists the user's open tabs by title and URL. Claim one only by passing a returned tab to `browser.user.claimTab(tab)`, and only when the task needs that tab.
- Tabs you open join a DotCraft tab group. Unmarked agent tabs close and claimed tabs are released when the turn ends; mark a tab with `tab.markDeliverable()` or `tab.markHandoff()` when it must stay under the rules in the documentation.

## Recovery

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
