# Desktop E2E and developer debugging

| Field | Value |
| --- | --- |
| Version | 0.23.1 |
| Status | Living |
| Date | 2026-12-23 |

This specification defines explicit CDP startup, the performance readout it adds, the renderer
readiness driver, and non-owning automation attachment. It does not define a scenario suite or state-reset service.

## Architecture

Electron owns the CDP endpoint from process startup. The active Desktop extension generation owns
its renderer driver. An automation
client owns only its CDP connection, never the Desktop, tray, Hub, or AppServer lifecycle.

## Startup contract

CDP is disabled unless startup explicitly enables a remote debugging port. Source development
uses `npm run dev:debug` (port `9222` by default); packaged builds accept
`--remote-debugging-port=<port>`. The CDP debugging switch in Settings › General is a persisted
startup choice: while it is on, each later start of the Desktop process enables port `9222`
unless its command line names a port. Changing the switch never affects the running process, so
the switch says that it applies after a restart. Turning the switch on first asks the person to
confirm a warning that any program on this computer could then read and control DotCraft, and
canceling leaves it off. Turning it off needs no confirmation. When another process already holds port `9222`, the
switch leaves CDP off for that start and Desktop declares no endpoint. A requested-port collision fails
rather than scanning for another endpoint. Installing a renderer plugin cannot enable CDP after startup.

Tray and New Window child processes do not inherit a debugging port; each debuggable process
requires an explicit, independent startup choice.

## Visible disclosure

An active CDP endpoint has a persistent indicator across all Desktop surfaces. The indicator is
owned by the application shell, so plugin failure, disposal, or an absent automation client cannot
hide it. It identifies a startup capability, not current client activity. Opening local DevTools
alone does not show the indicator; reduced motion preserves a static disclosure.

## Performance readout

While CDP is enabled, the indicator carries a readout of frame rate and total memory. Clicking the
indicator opens the detail panel, which also holds the switch that hides or shows the readout. It
starts shown, and the choice persists on this computer. Without CDP nothing is sampled.

| Reading | Meaning | Interval |
| --- | --- | --- |
| Frame rate | Frames the window's renderer produced over the last second | 1 s |
| Longest frame | The longest gap between two frames in that second | 1 s |
| Main process delay | The most a main-process timer ran late since the previous reading | 2 s |
| Memory | The sum of the Electron processes, Hub, and the AppServers Hub lists | 2 s |

- Sampling runs only while the readout or the panel is visible in a visible window. Time spent
  hidden never counts as a long frame.
- Memory is private memory on Windows, where the working set shrinks as the system trims idle
  processes, and resident memory elsewhere. The two are not comparable across platforms.
- The panel groups memory into AppServers with their count, the window's own renderer, GPU, main
  process, Hub, and everything else Electron runs.
- Hub and its AppServers come from Hub's
  [process endpoint](hub-architecture.md#6-hub-local-api). Reading never starts Hub. When Hub does
  not answer, its rows are absent and the total covers Electron only.
- Child processes an AppServer starts, such as script workers, and AppServers on other machines are
  not counted.
- The readout covers this computer's DotCraft processes, so every window shows the same memory
  total but its own frame rate.

## Driver contract

The active generation installs `globalThis.driver` with one method:

`whenWorkbenchRestored(): Promise<void>`

Readiness requires the application surface to be mounted and the generation to be active.
Disposal before readiness rejects the wait. Activation must not replace a foreign driver, and
disposal may remove only the object owned by that generation. Private stores, preload APIs,
generic AppServer requests, and host process controls are not automation contracts.

## Playwright CLI session

The supported attachment flow uses the repository's official Playwright CLI dependency:

1. Validate the caller-supplied loopback CDP endpoint.
2. Attach a named session, select the page carrying the driver, and await readiness.
3. Reuse that session for accessible-DOM interaction and diagnostics.
4. Detach without closing the browser or terminating Desktop processes.

## Agent access

On local connections, a Desktop started with CDP declares `additionalContext["desktop.cdp"]` on
its threads ([Desktop client §5.14](../clients/desktop-client.md#514-desktop-runtime-thread-tools)).
It gives the loopback endpoint and tells the agent that the endpoint is the window the user is
working in, so it attaches with the session flow above and never closes, reloads, or restarts it.
Remote threads do not receive it, because their commands run on another machine.

## Security

CDP is unauthenticated and highly privileged. Only explicit startup and caller-provided loopback
endpoints are supported; the workflow does not discover or scan for instances, and Desktop
advertises its own endpoint only to its local threads.
Desktop extension trust does not add a second CDP permission system.

## State and lifecycle

Attachment uses the existing profile and workspace. It does not seed, reset, snapshot, or restore
application state. Detach or automation-client failure leaves Desktop and its services running.
