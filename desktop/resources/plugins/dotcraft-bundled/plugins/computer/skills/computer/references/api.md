# `dotcraft.computer` API

All methods return promises. Errors reject with an `Error` whose message starts with a stable code such as `app_not_approved:`.

## Types

- `App`: `{ id, displayName, isRunning, windows: Window[] }`. `id` identifies the application.
- `Window`: `{ id, pid, title, app: { id, displayName } }`. Pass the whole object back as `window`.
- `Screenshot`: `{ id, width, height }`. Coordinates are pixels of this image. The first is the window, with the id `window`. Open menus, dropdowns and other popups follow as `popup-1`, `popup-2` and so on.

## Finding apps and windows

| Call | Returns |
|---|---|
| `list_apps()` | `App[]` of installed and running apps with their open windows. |
| `list_windows()` | `Window[]` of visible windows. |
| `get_window({ id })` | The `Window` with that handle. |
| `launch_app({ app })` | Starts an app by an `id` from `list_apps()` in the current turn, or by the full path of an `.exe` file when the app is not listed. |
| `activate_window({ window })` | Brings the window to the front. |

## Observing

`get_window_state({ window, include_screenshot = true, include_text = false })` returns `{ window, screenshots: Screenshot[], accessibility: { tree, focused_element?, selected_elements?, selected_text? } | null }`. `tree` lists interactive elements with their indexes. The other fields say what has the keyboard focus and what is selected, when the app reports it. Images are attached to the tool result in the order of `screenshots`; do not emit them again.

## Acting

| Call | Notes |
|---|---|
| `click({ window, element_index })` | Clicks an element from the latest `include_text` observation. |
| `click({ window, x, y, screenshot_id = "window", click_count = 1, mouse_button = "left" })` | Clicks a pixel of that screenshot. To choose from an open menu, pass its `popup-N` id. `mouse_button` is `left`, `right` or `middle`; `click_count` is 1 to 3. |
| `type_text({ window, text })` | Types literal text into the focused control. |
| `press_key({ window, key })` | Presses a key or chord such as `Return`, `Tab`, `Escape`, `F5`, `ctrl+s` or `ctrl+shift+Tab`. |
| `scroll({ window, x, y, screenshot_id = "window", scrollX = 0, scrollY = 0 })` | Scrolls at a screenshot pixel. Positive `scrollY` scrolls down and positive `scrollX` scrolls right, in wheel notches. |
| `set_value({ window, element_index, value })` | Sets an editable element's value directly. |
| `perform_secondary_action({ window, element_index, action })` | Acts on an element without the mouse or keyboard. `action` is `invoke`, `expand`, `collapse`, `toggle`, `select`, `scroll_up`, `scroll_down`, `scroll_left`, `scroll_right` or `scroll_into_view`. |
| `drag({ window, from_x, from_y, to_x, to_y })` | Drags between screenshot pixels. |

## Example

```js
const windows = await dotcraft.computer.list_windows()
const notepad = windows.find((w) => w.app.displayName === "Notepad")
const state = await dotcraft.computer.get_window_state({ window: notepad, include_text: true })
nodeRepl.write(state.accessibility.tree)
```
