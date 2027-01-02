# DotCraft Thread History Loading Specification

| Field | Value |
|-------|-------|
| **Version** | 0.26.0 |
| **Status** | Living |
| **Date** | 2026-12-28 |
| **Parent Spec** | [AppServer Protocol](../protocols/appserver-protocol.md) (Section 4.4) |
| **Related Specs** | [Session Core](../architecture/session-core.md) |

Purpose: define bounded Turn and Item loading for thread transcripts, with summary-first presentation and viewport-driven hydration under the [Thread Restoration and Observation](thread-restoration.md) contract.

## 1. Overview

A completed Turn renders as its user message, a folded "Worked for" process, the results that stay outside the fold, and the final reply. Most of a Turn's stored bytes are tool output that appears only after the user opens the fold and then a tool row, so clients read completed Turns as summaries and read a Turn's full Items on demand. History reads on the server are served concurrently with each other and with the running Turn's writes.

## 2. Goals

- Opening an active thread applies an ordered resume snapshot with a five-Turn summary page. Clients can show cached content while the runtime prepares, without making the conversation actionable or fetching the first page twice.
- A summary Turn renders the same collapsed transcript as the fully loaded Turn: user message, activity boundary and duration, pinned results, final reply, and file changes.
- Opening a folded process or revealing an Item loads only the required bounded Item pages, preserving unread cursors and already usable content.
- History reads on a current projection neither wait for nor block each other or the running Turn's writes.
- Desktop and Mobile follow one loading contract.

## 3. Scope

- The `itemsView`, `summaryTools`, and `itemsRevision` fields of `thread/turns/list`, the `deferOutput` parameter of `thread/items/list`, and the summary Turn shape.
- The rules that select summary Items and bound history wire payloads through deferred references and on-demand hydration.
- Server cost and observability of `thread/read`, `thread/turns/list`, `thread/items/list`, and `thread/items/read`.
- Loading, expansion, reveal, and live-update behavior for the Desktop and Mobile conversation transcripts.

## 4. Non-goals

- Changing how Items are stored, the rollout format, or cursor semantics.
- Agent-facing retrieval, governed by [Thread Context Retrieval](thread-context-retrieval.md), and explicit thread/context export. Transcript viewers, side chats, and previews use bounded view selection rather than requiring full hydration.

## 5. Core design

### 5.1 Summary view

`thread/turns/list` accepts `itemsView`: `none` (default) returns Turns without Items; `summary` returns each Turn with its summary Items. Resume initial pages also accept explicit `full` for selected Turns and default to `summary`. These views apply to running, waiting, completed, failed, and cancelled Turns. With `summary`, a client may also pass `summaryTools` ([5.2](#52-summary-tools)). A summary Turn carries:

- `itemsView: "summary"`.
- `items`: the Turn's summary Items in stored order, with file edit details deferred as below.
- `itemCount`: the number of Items `thread/items/list` returns for the Turn on this connection, so a client knows whether the summary omitted any.

Summary selection preserves pinned results and the final reply without copying process-only Items merely because the Turn has no final reply or is still active. A summary includes every Item that is one of:

1. a `userMessage`, `agentMessage`, `error`, or `systemNotice`;
2. an `imageGeneration` in a terminal status;
3. a `webSearch`, so citations in later replies resolve;
4. a terminal `mcpToolCall` that is an MCP App candidate;
5. a `toolResult` whose `structuredContent` carries a `fileChange`, with its `toolCall`;
6. a `toolCall` or `dynamicToolCall` of a tool named in `summaryTools`, with its `toolResult`.

Every other Item is omitted: reasoning, other tool calls and results, command and tool executions, other dynamic tool calls, approvals, and user input requests and responses. File-change pairs retain their identities, paths, change kinds, line counts and write status. In a summary, file tool arguments omit edit content. An empty change report retains the attempted path in the arguments. For repeated edits to one path, line identities scoped to that Turn and path allow net counts without file contents. `structuredContent.diffDeferred: true` marks the omission of per-file diff bodies. This does not mean the original diff was truncated. A client opening a change fetches the original pair with `thread/items/read` by call ID and merges by stable Item ID. Summary data must not replace already loaded details.

History wire projection also bounds large payloads across summary and paged views:

- `userMessage.materializedInputParts` is omitted in history queries and restoration responses, because clients render `text` and `nativeInputParts` while the server reconstructs model context from storage.
- Inline base64 `image` parts in `userMessage.nativeInputParts` are replaced with `imageRef` (`{ turnId, itemId, index, mediaType }`) and loaded on demand through `thread/image/read`, matching tool-result and generated images.
- In Turn-scoped `thread/items/list` with `deferOutput: { commandExecution?, mcpToolCall? }`, completed successful items with non-empty deferrable output omit that output body and set `outputDeferred: true` on the outer `ThreadItemListEntry` envelope, keeping Item payloads free of deferral flags. `commandExecution` defers `commandExecution.aggregatedOutput` (`exitCode === 0`) and its paired successful shell `toolResult.result`, while `mcpToolCall` defers plain-text-only `mcpToolCall.content` without `structuredContent`, `meta`, or `mcpAppResourceUri`. Active, in-progress, and failed Items are never deferred. Expanding a deferred tool card hydrates the full Item through `thread/items/read`, and subsequent summary or deferred reads must not overwrite already hydrated outputs.

These are DotCraft's summary rules. An external protocol adapter must perform its own selection rather than exposing this view unchanged when its summary contract differs.

### 5.2 Summary tools

Which tool results stay outside a folded process is a client layout decision, so the client names those tools. `summaryTools` is a list of at most 32 `{ name, namespace? }` entries. An entry matches a call whose `toolName` equals `name` and whose `namespace` equals `namespace`, or has none when `namespace` is omitted. Desktop and Mobile name the tools whose results they pin: plan creation, workflow launch, automation changes, and thread creation and messaging. Desktop also names server starts, whose results the preview cards show.

### 5.3 Server reads

- A history read whose projection is current serves the last committed projection without acquiring the thread's write gate, opening a write transaction, or deserializing the thread snapshot.
- State database connections keep private caches under WAL, so a reader never waits on another connection's open write transaction.
- A projection that is missing, stale, or corrupt is repaired under the write gate before the read is served.
- `thread/items/list` reads only the selected Item page; connection-scoped filtering is applied to the Items themselves. Metadata and summary views are selected in the database query and current-view projection before payload hydration or copying, not after loading all Items. Explicit full hydration reuses selected payloads and reads only missing Item identities.
- Each history query logs its scope, row count, duration, and gate wait; a read taking longer than one second logs a warning with those fields.

### 5.4 Client loading

Both clients follow these rules for conversation transcripts:

1. Reuse a warm attached view when available, including after a workspace switch while its originating connection remains valid. Keep loaded Turn/Item pages and cursors without rereading them on return. Otherwise stage incoming notifications and requests while resuming, keeping any cached or background read-ahead summary turns visible read-only until authoritative state lands. For cold idle remote threads, Desktop may pair a cached, in-flight, or concurrent five-Turn summary `thread/turns/list` read with `thread/resume({ excludeTurns: true })`, reusing that summary page when `itemsRevision` matches and falling back to a warm `thread/resume` with `initialTurnsPage` on mismatch or live divergence. Read history separately only for read-only views, bounded remote read-ahead or concurrent cold-open preview reuse, archival checks, or fallback when resume cannot supply the initial page.
2. Direct resume requests `initialTurnsPage: { limit: 5, itemsView: "summary", summaryTools }`. Apply its header, current interaction state and reconciled (or revision-matched preview) page as one coherent view before exposing actions. A preview alone is not readiness, and no additional head-read barrier follows the authoritative response.
3. Preserve summary rendering for every Turn status. A running, waiting, failed, or cancelled Turn is not forced to full view. Live updates merge by stable identity without marking partial content fully loaded.
4. Opening detail reads at most one 100-Item page per selected Turn within the five-Turn head with `deferOutput: { commandExecution: true, mcpToolCall: true }`, using at most four concurrent workers. Preview hydration uses at most two concurrent jobs. Retain a cursor per Turn and publish usable content without waiting for a large Turn to drain. Expanding an individual deferred tool row hydrates its full payload through `thread/items/read`.
5. Viewport demand and explicit process/Item expansion drive further pages. A page of older Turns keeps the reading position, so one approach to the top does not load page after page. Restoring a runtime flag or opening the transcript does not drain remaining Turn or Item cursors. Stale target/viewport work does not keep launching reads.
6. Reuse summary Items and loaded payloads. A missing original input or known interaction Item uses a small targeted read. Unknown targets use bounded page/navigation reads rather than fully expanding unrelated Turns.
7. Loading or failed detail pages retain the existing summary, usable payloads, retry behavior and scroll anchor. Desktop shows a local loading status for active detail reads. A Turn is fully loaded only when its Item cursor is exhausted.
8. Hydrating changing content in the observed current Turn uses the ordered current-view response boundary without acquiring another observation. Apply the selected Item base before its later deltas; do not infer overlap from text prefixes. Older committed history retains independent paged reads.
9. File changes, citations and other summary-derived content use available summary Items. Mobile offline history preserves partial/summary state and unread cursors, not an invented fully-loaded state.

Above 1,000 loaded Items (at least one per Turn), Desktop may return completed Turns above the mounted window to their original summaries, aiming for 500 Items. Only paged details recoverable on the same connection are eligible. When restoration retains paged details, a matching completed Turn summary with the same Item count and summary Item IDs preserves eligibility. Protect ongoing work, interactions and pending reveals. Mark released Turns partial and reload details on demand through Item paging.

Pending approvals/questions and plan implementation choices use current interaction state and the matching entities; they do not wait for full history or process expansion. Waiting flags continue gating submission until the corresponding request arrives. Archived transcripts use header/pages only, without resume or Agent activation.

## 6. Workflows

### 6.1 Open a long thread

The client shows cached content while resume prepares or reuses the runtime. It then applies the authoritative five-Turn page, current state and staged feed updates before making the selected interaction actionable. Older Turn pages and per-Turn Item pages load only as the viewport or an explicit expansion needs them.

### 6.2 Open a folded process

The user opens "Worked for" on a summary Turn. The process retains its summary and shows a local loading status while detail arrives. Automatic viewport demand reads bounded pages; an explicit complete expansion may exhaust the selected Turn's remaining cursor. Opening an already loaded row does not read it again.

Desktop synchronously restores its window-local disclosure choice by workspace, thread, and Turn. The default follows final-answer/Turn state; cancelled processes stay expanded. Initial presentation uses the restored state without an interaction transition.

### 6.3 Reveal a call in older history

A background task card asks to reveal its starting call. When the Turn/Item identity is known, the client reads that target directly or loads a bounded segment around it. Otherwise it searches bounded summary/navigation pages, hydrates the required Item pages, opens the enclosing disclosures, and highlights the call without expanding every intervening process.

## 7. Behavioral contracts

- A summary is a connection-scoped projection of selected committed Items or the ordered current view. Only deferred file-change details differ from the corresponding full Items at that boundary.
- `itemCount` and the summary are consistent with each other and with Turn-scoped `thread/items/list` for the same connection at the time of the read.
- Rollback, fork, and archive invalidate summaries with the same rules as other history pages.
- A Turn page in `summary` view has the same cursor, ordering, and limits as in `none` view.
- `summaryTools` without `itemsView: "summary"`, more than 32 entries, an entry without a name, or an unsupported `itemsView` returns `InvalidParams`. Explicit `full` is supported by resume initial pages; ordinary Turn listing supports `none` and `summary`.
- When a projection cannot be produced, the methods return `ThreadHistoryUnavailable`; there is no fallback to full Items.
