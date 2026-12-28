# Desktop browser and context feedback

| Field | Value |
| --- | --- |
| Version | 0.26.1 |
| Status | Living |
| Date | 2026-12-29 |
| Parent Specs | [In-app browser](desktop-inapp-browser.md) |

## Purpose and scope

Provide accurate embedded-browser interaction and preserve user-selected context from pasted text, web pages, assistant responses, code diffs, and file previews through the Desktop composer. The [in-app browser runtime](desktop-inapp-browser.md) owns page hosting, command identity, supported APIs, readiness, browser policy, and turn-terminal tab cleanup; this specification owns the user workflows and the context contract.

Included: the browser toolbar, user downloads, find/zoom/context-menu controls, page references, pasted-text attachments, response annotations, and user and model line comments on diffs and file previews.

Out of scope: general document editing, cross-origin iframe input, accessibility-tree APIs, and new browser permission systems.

## Runtime boundaries

Electron Main owns downloads, page-selection capture, and browser controls, scoped to the requesting window. Renderer overlays stay above live pages without hiding or recreating them. Selection capture targets its source page. Browser runtime cleanup continues while the renderer shows another task or workspace.

## Reply text interactions

One reply-selection overlay is active per window. A new selection replaces it.
It offers **Add to chat** and **Comment**, plus **Ask in side chat** when
[Side Chat](../clients/desktop-client.md#5112-side-chat)
is available for the reply. Only a non-empty selection within one completed
reply can become a response annotation.

Releasing the pointer after selecting text opens the overlay in either drag
direction, even outside the reply. Moving away from the highlight and back
does not change its visibility. Clearing the selection closes the overlay
without reopening it for the old selection. The overlay keeps its source
selection while the comment editor has focus and follows scrolling and
resizing.

**Add to chat** adds the selected text without sending. When the reply belongs to the active chat, the action also focuses its composer so the user can keep typing.

Outside pointer-down, Escape, an outside context menu, task changes, and source unmount dismiss the overlay. Passive dismissal keeps an unfinished comment in memory keyed by source and selection; explicit cancel or save clears it. Opening or closing a native menu never clears the text selection or reopens the overlay.

Reply bodies use native context menus. With a selection they offer Search with Google (opened in the system browser), Copy, and Select All; without one, only Select All. macOS omits Select All, following platform convention. The composer's text menu follows [Desktop client §5.5](../clients/desktop-client.md#55-input-rules). Link, file, and embedded-page menus keep their own behavior; link and file reference menus follow [Desktop client §10.1](../clients/desktop-client.md#101-viewer-panel).

## Browser user workflows

### Toolbar

The toolbar holds Back, Forward, Reload or Stop, the address field, the annotation toggle, and the options menu. The address field fills the space between the navigation controls and the page tools. Open-in-system-browser stays at the trailing edge of the field and is revealed when the field is hovered or contains keyboard focus. Escape in the address field closes its suggestions, then returns focus to the page. While a page loads, Reload becomes Stop and a decorative progress indicator shows, static under reduced motion.

### Address suggestions

Typing in the address field lists matches below it: the chat's other open browser tabs, then visited pages, then a web search for text that is not an address. An empty field lists recent pages. Tabs and pages match when every typed word occurs in the title or address. Pages rank by host prefix, then visit count, then recency, one row per address.

No row is selected at first, so Enter opens what was typed. Up and Down select a row and Enter opens it. A tab row switches to that tab. A page row has a control that removes the page from the browsing history. Keys that belong to an input method composition neither select nor navigate. The list closes when the field loses focus.

### Browsing history

Main records each `http` or `https` page that a browser tab of any project shows, with its address, title, time, and whether an agent was controlling the tab. Credentials in the address are dropped. Error responses, reloads, restored tabs, temporary automation pages and local previews are not recorded, and a page that replaces its own history entry updates its record. The newest 5,000 visits are kept across restarts, together with one icon per site that still has a visit.

The options menu's History action and Settings › Browser open the history page. It groups visits by day, newest first. Each visit takes one row with the site's icon, the title, the host and the time, and marks agent visits. The page searches titles and addresses, opens a page, removes one visit, and clears all. Icons come from the stored history only, so showing the page or the address suggestions sends no visited address anywhere. Agents have no access to the browsing history.

### Downloads

User downloads save automatically to the configured directory (system Downloads by default) without prompting, with numbered names on collision. Browser settings exposes the download location and download history. A changed location persists and applies only to later downloads.

Main owns active transfers and persisted records. A record holds source tab and thread, file name, byte progress when known, state, and completed local path. Interrupted downloads remain recognizable after restart; resuming them is not required.

The options menu's Downloads action opens download history, which groups downloads by day and supports search, cancellation, opening completed files, removing individual records, and Clear all. Clearing removes finished records only, never local files or active transfers. Navigation does not clear records. User download support does not enable agent download, upload, or file-chooser APIs.

### Find, zoom, and context actions

Find exposes query, current match, total matches, next/previous, and close. Results belong to the initiating tab and query. Ctrl/Cmd+F, Enter/Shift+Enter, and Escape work while the page has focus. Find floats over the page and never resizes it.

Zoom belongs to the page and supports increase, decrease, and reset to 100%. The options menu separates its actions into five groups: Find in page and Print, then zoom, then the device toolbar and Copy screenshot, then History, Downloads and Inspect, then Browser settings. Zoom actions keep the menu open, and keyboard dismissal restores focus to the trigger. Copy screenshot puts an image of the visible part of the page on the clipboard, and Print opens the system print dialog. Both are unavailable while no page is showing. Page context actions attach an image to the chat, copy a link, open it in a new browser tab or externally, and inspect the element. Selected text can be copied, and an editable field offers Cut, Copy and Paste. Away from links, selected text, media and form fields, they start with Back, Forward and Reload. Inspect targets the embedded page, not the application.

Attaching an image is offered for a loaded image outside a link, when the page belongs to a chat that can take a draft. Main reads the image with the page's own session, and the image joins that chat's draft as an ordinary image attachment. An image in a format other than PNG, JPEG, GIF or WebP is converted to PNG.

### Device toolbar

The device toolbar sits under the browser toolbar and gives the page a size of its own: a preset menu, width and height fields, Rotate, and Close. Presets set a size only and never change the user agent, touch input, or pixel ratio. It opens as Responsive at 390 x 844. Any size that matches no preset is Responsive, and handles beside the page resize it by dragging. Sizes follow the limits and fitting of [In-app browser §11](desktop-inapp-browser.md#11-viewport-and-screenshots).

The size belongs to the tab and lasts until the toolbar or the tab closes or DotCraft restarts. While an agent sets its own viewport on the tab, that viewport applies, the open toolbar shows it, and its controls are unavailable. The user's size returns when the agent's viewport ends.

### Page references

Users select text, an element, or a region. A selection captures a fixed URL and title, the text or element summary, and an image when needed, at the page's current scale. The result goes to the originating task's draft with an editable comment and a removable reference; later navigation never changes it.

The annotation toggle is a mode. While active, an interaction layer covers the page: hover and click are blocked, wheel scrolling still reaches the page, and the element under the pointer is outlined in the application accent. Click selects an element; drag selects a region. A native text-selection context action captures selected text. Escape cancels an in-progress drag, otherwise leaves the mode; Escape in the comment editor discards the comment.

The outline and the comment editor follow the page's position and scale when it has a size of its own. The selected element or region stays outlined while the compact comment editor is open beside it. While commenting, a captured image holds the page in place and blocks interaction with it. Only the selected image is stored as a task attachment; any full-page preview is transient.

## Composer context

### Pasted text

Pastes of at least 5,000 characters become UTF-8 text attachments without truncation. The composer shows a preview and offers open and remove; attachments with known length up to 25,000 characters also offer restoring into the text field. Pasted text and files share one attachment row. A pending attachment blocks submission until it is ready or removed.

Submission carries a reversible file reference, not the expanded file. The file stays accessible through the task host's file capabilities; a reference does not imply AppServer reads or materializes the file body.

### Line comments

Line comments belong to the Changes panel diff (unified and split) and to text file previews, shown as cards at their lines. The in-transcript edited-files card and external-change review carry no line comments.

In a diff, a comment starts from a per-row add control on the line-number edge (hover or keyboard focus). Line numbers select lines, Shift+click extends on the same side, and the add control on a selection comments on the whole selection; dragging from it selects a range. In a file preview, a comment starts from a Comment action beside a non-empty text selection; rendered Markdown switches to source first. A line that already ends a comment or open draft does not start another.

A draft opens focused with Cancel, dictation, and Comment, which stays disabled while empty. Enter submits and returns focus to the task composer, Ctrl/⌘+Enter submits and sends the task composer, Shift+Enter inserts a newline, Escape or Cancel discards. Any number of drafts may be open; they persist in memory per thread until submitted or discarded. A submitted comment stays on its line and can be edited (with Cancel restoring the saved text) or deleted. The card names its author and its line as `L` (old side) or `R` (new side) with the line number or range.

### Composer summary

The composer summarizes feedback in two counts: line comments, and page plus response annotations. Each opens its list; its remove action clears everything it counts.

- A line comment row names its file (opening it), side, and line or range, then the comment. It does not repeat the code; editing happens on the card.
- The annotations list shows page annotations first, then numbered response annotations with their selected text and comment, each editable and removable.
- Sent messages show the same summaries read-only.

The compact annotation editor offers dictation while empty and a confirm action once populated, never submits empty text, and keeps its height stable as actions change. Enter adds the annotation to the task composer. Ctrl/⌘+Enter adds it and sends the task composer as its send action would, including queueing or steering while a turn runs. The confirm action's tooltip names both shortcuts. Editing a saved annotation only saves. If the task composer is not mounted, the annotation is still added and Desktop says it was not sent. Dictation targets the active comment and never replaces the task composer draft.

### Annotation data

- Response annotations keep source thread, turn, and item, the selected text, and the comment.
- Diff annotations keep file, old/new side, line range, the selected code snapshot, and the comment. A file-preview comment is a diff annotation on the new side.
- Model review comments come from `code-comment` directives in completed assistant responses, mapped to file and line. Commentary text is never a source. User annotations and model review comments are separate sources. There is no multi-user review state or remapping across revisions.

### Submission and recovery

Pasted-file references, page references, and response and diff annotations are submitted as typed `contextRef` input parts, and Desktop submissions carry a `clientUserMessageId` (see [AppServer Protocol](../protocols/appserver-protocol.md#inputpart)). A page image belongs to its context and is not also submitted as an ordinary image. Context uses the same start, enqueue, update, and steer paths as normal input; attachment-only and feedback-only drafts count as non-empty.

Native input parts are the source of truth for message presentation, queue editing, and draft restoration; model text is never decoded into UI state. An operation whose preconditions cannot be established from the metadata, such as restoring an unknown-length paste, is not offered. Optimistic messages reconcile only by `clientUserMessageId`, never by content or timing; queue edits keep the id and a new submission gets a new one.

Sent messages show read-only feedback with each image once, including a missing-image state. Live, acknowledged, and reloaded messages present identically.

Plain-text drafts persist locally. Unsent attachment and feedback drafts survive task navigation in memory, not necessarily application restart. Sending clears a draft only after acceptance; failure preserves it. Welcome and task drafts follow the same conversion rules.

## Presentation

UI follows [Desktop DESIGN](../architecture/DESIGN.md#line-comments) and shared component conventions. Design-system previews do not validate Electron input, view stacking, downloads, or capture coordinates.
