# Context Compaction Pipeline

| Field | Value |
|---|---|
| **Version** | 0.26.0 |
| **Status** | Draft |
| **Date** | 2026-12-27 |
| **Parent Specs** | [Session Core](session-core.md), [Model Runtime](model-runtime.md), [Canonical OpenAI Responses Provider History](responses-provider-history.md), [OpenAI Subscription Auth](openai-subscription-auth.md) |

Purpose: Define the backend-neutral context compaction pipeline. This spec owns backend selection,
replacement domains, trigger phases, failure behavior, context usage, and recovery. Session Core
owns lifecycle and public events. Provider specs own wire formats and native history representation.

## Goals and non-goals

The pipeline:

- selects a compaction backend from the thread's effective model runtime and history mode;
- supports automatic, manual, and reactive compaction through one orchestration contract;
- supports both provider-neutral `ChatMessage` replacement and provider-native history replacement;
- preserves a provider-neutral history that can be used after a provider or protocol change;
- carries the active context window across model, provider, and protocol changes without returning
  to history that an earlier compaction already replaced;
- installs every successful replacement as an atomic context-window transition;
- keeps threshold accounting valid when a provider-native replacement cannot be represented as
  `ChatMessage`.

The provider-native backend targets ChatGPT OAuth with server-managed OpenAI Responses history.
Non-goals:

- decoding or summarizing an opaque provider compaction item locally;
- converting one provider's native records directly into another provider's records;
- provider-native compaction for client-managed history;
- a local fallback after a selected provider-native backend fails;
- Responses `context_management` server-side compaction on ordinary `/responses` requests.

## Core invariants

| Invariant | Requirement |
|---|---|
| **Neutral history remains available** | A provider-native replacement never replaces, truncates, or synthesizes the canonical `ChatMessage` history. Only a neutral checkpoint shortens it, including the checkpoint that a context handoff writes. |
| **No return past a compaction** | A model, provider, or protocol change never rebuilds the next window from history that an earlier compaction replaced. A long thread therefore stays within the size its last compaction established. |
| **One replacement domain** | One successful attempt has either a neutral or provider-native authoritative replacement. Projecting a neutral replacement into active provider history is derived state, not a second compaction result. |
| **No cross-backend fallback** | Once backend selection succeeds, an error from that backend is a compaction failure; no other backend is invoked within the attempt. A failed previous-model attempt is followed by a separate attempt for the new model, which selects its own backend. |
| **Provider ownership** | A provider adapter owns capture, validation, estimation, and installation of its native history. Generic compaction code does not interpret provider item types. |
| **Canonical provider output** | A standalone compact response is installed as a complete ordered window. Unknown and retained items remain in the returned order. |
| **Request-shape parity** | A provider-native compact request derives model, instructions, tools, reasoning, and other supported controls from the same mapping path as a normal provider request. |
| **Atomic installation** | A replacement becomes live only after its authoritative recovery record is durable. A provider-native record also carries the next context-window identity; derived state-store projections are reconciled from it. |
| **Private provider state** | Provider item JSON and encrypted content are recovery state. Events, search, export, and ordinary diagnostics never expose them. |

## Architecture

```mermaid
flowchart TD
    trigger["Auto, manual, or reactive trigger"] --> coordinator["Compaction coordinator"]
    coordinator --> resolver{"Backend resolver"}
    resolver -->|"Default runtimes"| local["Local summary backend"]
    resolver -->|"ChatGPT OAuth + Responses + server history"| remote["ChatGPT Responses compact backend"]
    local --> neutral["ChatMessage replacement"]
    remote --> native["Provider-native replacement"]
    neutral --> neutralInstall["Model-history checkpoint + provider projection"]
    native --> nativeInstall["Provider-history replacement"]
    neutralInstall --> lifecycle["Context usage, notice, hooks, and events"]
    nativeInstall --> lifecycle
```

The coordinator selects one backend; each backend returns its authoritative replacement domain.

An attempt carries its trigger (`Auto`, `Manual`, or `Reactive`), phase, immutable neutral history,
request options, context estimate, and any provider-native capability. Trigger and phase are distinct.
A successful result is either **neutral** (ordered model-visible messages) or **provider-native**
(protocol, ordered native items, covered message count and Turn, and replacement token estimate).

The provider owns read-only capture, replacement validation and installation, and native context
estimation. Capture may preview an uncovered neutral tail but never mutates live history or emits
rollout records.

## Backend selection

Selection is internal and automatic, evaluated from the effective runtime at the start of each
attempt. It is not a user configuration field.

| Runtime | History mode | Backend |
|---|---|---|
| ChatGPT OAuth + `openai-responses` | Server-managed | `chatgpt_responses_compact` |
| API-key OpenAI Responses | Server-managed | Local summary |
| Any non-Responses protocol | Server-managed | Local summary |
| Any runtime | Client-managed | Request-local compaction only; thread-level manual compaction is unavailable |

Changing provider, model, protocol, or authentication method invalidates the cached backend
selection along with the thread agent and compaction runtime.

If the selected provider-native capability is missing or corrupt, the attempt fails with
`provider_compaction_unavailable`.

A context handoff ([Model and provider changes](#model-and-provider-changes)) selects the context
handoff backend before ordinary selection runs.

## Orchestration

Each attempt follows this order:

1. Resolve the effective runtime, trigger, phase, and exactly one backend.
2. Evaluate the active context using a valid provider anchor or the selected backend's estimator.
3. Run `PreCompact`. A blocked hook skips or fails the attempt.
4. Capture an immutable input from the selected backend.
5. Consume a valid prepared result or execute the backend once. Bounded authentication recovery
   within a backend is not another compaction attempt.
6. Validate the result without mutating live history.
7. Persist one replacement domain, then install it from the committed recovery record.
8. Invalidate pre-replacement token anchors and request snapshots for the replaced domain.
9. Save replacement context usage, emit the terminal event and notice, then run `PostCompact`.

Manual compaction holds thread maintenance for the complete sequence. Auto and reactive compaction
remain serialized by the active Turn and Session Gate.

## Automatic trigger phases

Automatic compaction runs at three boundaries of a Turn. Each phase fixes what the compaction
input contains and which Turn the resulting replacement covers. A replacement never covers a Turn
later than its covered Turn: rollback that removes later Turns keeps it, and rollback that removes
the covered Turn discards it.

| Phase | When | Input | Covered Turn |
|---|---|---|---|
| **PreTurn** | At Turn start, after the persisted model history is loaded and instruction or guidance reconciliation is applied, before the Turn's context items and user input are appended. | The persisted neutral history only. | The newest surviving terminal Turn (`Completed`, `Failed`, or `Cancelled`); the current Turn when the Thread has no terminal Turn. |
| **MidTurn** | Every sampling boundary inside the Turn, including the first one when the new input itself crosses the threshold. | The complete sampling list. | The current Turn. |
| **PostTurn** | After the final assistant response, before the Turn reaches its terminal status. Requires `Compaction.PostTurnCompactThresholdPercent` above zero and a post-response active context at or above the auto threshold or `EffectiveContextWindow × percent / 100`. Skipped while the Turn is cancelling or queued inputs are pending. | The complete Turn history including the final response. | The current Turn. |

After a PreTurn replacement, the Turn's context items and user input are persisted as the current
Turn's model-history batch behind the checkpoint, so a later rollback of that Turn removes only the
batch. A PostTurn replacement is committed together with the Turn's terminal state. A PostTurn
failure emits `compactFailed`, keeps the completed Turn, and never fails it.

## Background preparation

`Compaction.PrecomputeCompactionEnabled` defaults to true and requires automatic compaction.
An interactive main Thread with server history may prepare one result per window when a successful
sampling request uses at least 85% of the effective context window (rounded down to whole tokens)
but remains below the automatic compaction threshold. Use the latest context measurement for
that request. A later billing-only update does not replace it. If the request's input count is
unknown, use the request estimate instead of cumulative billing.
The warning buffer does not affect preparation. If automatic compaction is due at or before 85%,
skip preparation.

Preparation uses the built-in local summary or the selected native backend. It skips model handoffs, custom
summarizers, tripped circuits and Threads with applicable PreCompact hooks. A local preparation
requires a usable cache-sharing snapshot, skips known cold caches and never retries without cache.

Preparation counts as model usage but does not change history, run hooks, emit compaction events,
block sampling, or count failures toward the circuit breaker. It may outlive the Turn. Auto and
reactive attempts can wait cancellably for the same request after normal admission, including any
applicable microcompaction. Interrupting the wait leaves the shared preparation running.
Manual attempts never use a prepared result. If the result is unavailable, stale or oversized,
the ordinary backend handles compaction. Installation and failure semantics are the same as
for synchronous compaction.

Only a completed candidate may survive restart, as private per-Thread state outside history,
forks, exports and search. Validate the window, effective runtime, request shape and covered prefix
against current input before reuse. A local summary replaces only the prefix it covers. Preserve
the current suffix exactly once and tell the model that later work can supersede the summary.
The [Responses adapter](responses-provider-history.md) owns native suffix validation.
Re-estimate the combined request before accepting it. A rollback, deletion, replacement, mode change
(including at Turn admission), incompatible configuration change or disabling preparation invalidates
obsolete work, including late results.
A missing or unreadable candidate does not prevent recovery of the Thread.

Diagnostics distinguish preparation time, lead time, foreground wait, reuse, recovery and discard
reason without exposing candidate contents.

### Idle preparation and reuse

`Compaction.IdleCompactionEnabled` defaults to true and requires automatic compaction and
background preparation. It applies only to resident interactive main Threads with server history
and [Anthropic Messages](prompt-cache.md#24-anthropic-messages) one-hour cache markers.
The last successful sampling request must report a cache read or write and at least 200,000 input
tokens. A missing cache measurement, a five-minute policy or a different protocol never implies
expiry.

After a completed Turn, an idle Thread may prepare a local summary at 90% of the cache lifetime,
even below the ordinary preparation threshold. Count from the sampling request, not UI activity.
For both idle and ordinary background preparation, restart the one-hour lifetime at the
summary request's start only if its cache read covers the entire measured main input.
Partial reads and cache writes alone do not extend it. Before sending, skip if the live provider, model or
effective compaction window has changed. Also skip if more than one minute late,
busy, queued, or already preparing or holding a candidate. A new Turn, maintenance or unloading
cancels pending scheduling. Preparation never keeps a Thread resident.

At PreTurn, before adding new input, an expired cache allows a ready local candidate from either
trigger to replace its covered prefix even below the automatic threshold. Require the same
validation and installation as ordinary preparation and a structured summary. Never wait for
idle work or request a fresh summary solely because of expiry. An early return drops idle-only
work, not ordinary preparation. Normal threshold and overflow handling remain independent.
Without a live cache observation, recovery can use ordinary preparation only at its usual triggers.

## Local summary backend

The local backend:

- may clear old tool-result content through cold-cache microcompaction;
- replaces an older prefix with a handoff summary (partial compaction);
- may use a full-history summary for manual compaction when no partial prefix exists;
- returns a neutral replacement, which Session Core persists as a model-history checkpoint before
  making it live; an active Responses adapter maps it once into a new provider-history generation.

The summary request consumes only the snapshot or trimmed message list supplied by the pipeline. It
may retain the active thread identity and prompt-cache routing, but it never reads from or appends to
the active Responses provider-history generation.

### Local summary contract

Snapshot validation and replay use the unmodified provider-visible history, including images and
instruction messages. A valid snapshot keeps its system, tools and message prefix. For native
Anthropic tool search, replay the captured tool inventory before the history and include it
in the cache boundary, not in conversation history or summary coverage. Only the maintenance
task is appended. Rebuilt world-state and SubAgent instruction items are excluded from
the summary's coverage and retained replacement tail, not removed from the replayed prefix. Image
descriptions, binary omission and input trimming apply only when constructing a non-cache summary
request or a successful replacement.

If a snapshot summary returns a tool call without summary text, the built-in summarizer does not
execute the call. It switches to the trimmed, non-cache summary path. That request can include prior
tool calls and results as history, but declares no callable tools. In this request, deferred tool
references in historical results become plain-text tool names. Responses tool search calls and outputs
remain paired, but their outputs contain no tool definitions. Only a usable summary replaces history.

Providers may expose `IProviderHistoryRewritePolicy` to prepare history whose prefix changes.
Anthropic providers without a reasoning-history adapter remove thinking and redacted-thinking,
including their native replay containers, from non-cache summary input and retained replacement
history. Providers with a reasoning-history adapter retain reasoning for tool continuation.
Preparation never mutates the source history or snapshot. Other providers retain their existing behavior.

Maintenance traces record the chosen path and why a snapshot was not used, with only mismatch
positions and fingerprints rather than message content. Provider failures preserve a classified
reason (`provider_bad_request` for HTTP 400); `summary_unavailable` denotes a response with no usable
summary. Details remain in maintenance traces, and failed attempts never install replacement history.

The synthetic handoff summary is installed with the User role, establishing an input boundary before
the retained tail rather than impersonating an Assistant response that lacks provider-required
reasoning.

Context compaction is a short-term context-window optimization, not long-term memory.

- The summary is a handoff for the next model-visible history. It preserves only the current task,
  key decisions, important files read or changed, critical errors and fixes, constraints, the
  unfinished steps of the task list, and concrete next steps. A Turn that is still working through
  its task list also restores the list itself ([Session Core §12.3.2](session-core.md#1232-task-list-reminders)).
  Skills the thread loaded are restored too ([Skills §4.3](skills.md#43-after-compaction)).
- Preserve the user's safety constraints and authorization limits verbatim. A one-time approval
  applies only to the action it covered.
- The summary keeps what other chats sent apart from the user's own words. It names the chat a
  message or report came from, keeps its conditions and doubts, and never records it as something
  the user said or approved.
- Summary prompts target a bounded output budget. They do not request a chronological analysis of
  every message, a separate `<analysis>` drafting block (one returned anyway is stripped), a list of
  all user messages, or full code snippets; a minimal excerpt is allowed only when exact text is
  required to continue.
- Every compaction request uses the compact-specific `MaxOutputTokens` budget from configuration,
  never the ordinary turn output budget, including snapshot forks that preserve the cache-sensitive
  input prefix. A returned summary over the compact-specific hard budget is `compact_summary_too_long`
  and falls back to a non-cache path or reports `compactFailed`.
- A cache-sharing snapshot or context-usage anchor is usable only while its captured messages remain
  a prefix of the current canonical history and its request-shape fingerprint matches. Any
  successful history replacement (compaction, rollback, deletion) invalidates older snapshots and
  anchors.
- A maintenance fork attempts the cache-sharing snapshot request only when its estimate fits the
  maintenance input budget. An over-budget estimate, or a provider rejection conservatively
  classified as prompt-too-long or context overflow, returns `maintenance_snapshot_too_large` and
  falls back to a trimmed non-cache path when one exists. An otherwise empty response containing
  provider error content returns `maintenance_empty_error_response` and also falls back. Other
  provider, authentication, rate-limit, model, or request-shape errors are never reclassified as
  context overflow.
- Cancellation, provider or network timeout, and overlong summaries are recorded in traces with a
  terminal maintenance-fork response. Manual compaction maps user cancellation to
  `compactCancelled`, and timeout or an overlong or invalid summary to `compactFailed` with a
  machine-readable `message`.

## ChatGPT Responses compact backend

### Activation

The backend is active only when the effective runtime uses `AuthMethod = chatgptOAuth`, the
effective protocol is `openai-responses`, the thread uses server-managed history, and its provider
history is active and replayable. API-key Responses runtimes do not use it.

### Transport and request

The backend uses the configured OAuth `POST /responses` streaming transport, including the
standard or Lite dialect selected for ordinary sampling. It appends exactly one request-local
`{"type":"compaction_trigger"}` after the immutable native input snapshot; the trigger is never
persisted. The Responses mapper and OAuth pipeline own tools, instructions, reasoning, service tier,
prompt cache, client metadata, streaming flags, and conversation routing. The request kind is
`compaction`.

The compact request must fit the effective context window, because it carries the same history
that may have just been rejected. When the provider-native estimate of the request exceeds its
request limit, which starts at that window, the backend shrinks the request only, never the
captured input:

1. From the newest item backward, it replaces the output of each tool result with a fixed
   truncation notice until the request fits or a non-tool-result item is reached.
2. If the request still exceeds the window, it replaces the remaining tool-result outputs from the
   oldest item forward, including the newest user-message segment, until the request fits.
3. If the request still exceeds the window, it drops the oldest items through the next user message
   boundary, keeping tool calls paired with their results, until the request fits or only the newest
   user-message segment remains.

Coverage and retained messages still derive from the complete captured input.

The estimate can undercount what the provider measures. When the provider rejects the compact
request for exceeding its context window, the backend lowers the request limit and fits the same
captured input again, up to three times within the one attempt. The reduction starts from the
current limit, or from the rejected request's estimate when that is lower. When the rejection
reports the measured and maximum token counts, the new limit is that base reduced by their
difference plus 5% of the maximum. Otherwise it is 80% of the base. A fourth rejection fails the
attempt with the provider's error code. These retries emit no additional hook, event, or notice.

The backend consumes raw SSE events and never passes compaction through the normal chat adapter or
tool loop, which would append provider outputs or execute tools in the live conversation.

### Completion and replacement

A successful stream reaches `response.completed` after exactly one `compaction` item has been
observed in `response.output_item.done`. Missing or duplicate compaction items, malformed events,
`response.failed`, `response.incomplete`, errors, and premature EOF fail the attempt. A provider error
event fails it with the provider error code. Extra output
items are ignored and never executed. The compaction item's unknown fields and encrypted content are
preserved as raw JSON.

The next native window is the captured input's user messages and client developer context, in
order, followed by the new compaction item. Old reasoning, assistant output, tool calls and results,
old compaction items, and request-local tool/instruction injection are excluded. Retained messages
are limited to 64,000 estimated tokens using the provider-native estimator, including media,
selected newest first. A boundary message may truncate text on Unicode boundaries but never splits
media payloads; whole content items are removed when needed. Unknown fields in retained messages
survive unchanged except for the boundary content. The replacement estimate includes this complete
window and request overhead.

Completion metadata (response id, usage, duration, terminal status, and protocol version) is
diagnostic only.

## Provider-native trigger phases and coverage

`CoveredMessageCount` describes how much of the neutral sampling list is represented by the
provider-native replacement; `CoveredThroughTurnId` describes the latest Turn boundary it represents.
They are coverage boundaries, not a claim that provider records can be converted back into neutral
messages. The message count is the active runtime cursor; the durable replacement stores the Turn,
and cold recovery derives the neutral cursor from that Turn boundary and later surviving
provider-history appends.

The sampling list includes persisted AGENTS.md instruction messages and uses the same history
sanitizer as ordinary sampling. Removing AGENTS.md updates is a local-summary policy applied after
backend selection; it never shortens native coverage. Manual context usage estimates include the
complete provider-visible history, and the replacement estimate after manual compaction keeps the
request overhead (instructions and tool schemas) as automatic compaction does.

Reactive compaction uses the failed turn's final captured sampling snapshot, including sanitizer
repairs. The failed turn remains failed after compaction; the user can resubmit against the
compacted history.

| Phase | Compact input | Coverage after installation |
|---|---|---|
| **PreTurn** | Current committed native generation. Excludes the new user message that has not entered provider history. | Restore any pending input from earlier failed or cancelled Turns after the compacted prefix and cover it with the replacement. Ordinary request preparation appends the new Turn's input exactly once. |
| **MidTurn** | Current native generation plus a read-only mapping of the active Turn's uncovered tool/guidance tail. | Covers the complete current sampling list and current Turn. |
| **PostTurn** | Current native generation plus a read-only mapping of the complete current Turn, including the final assistant response. | Covers the complete current sampling list and current Turn. |
| **Manual** | The current persisted generation after protocol-return alignment, if needed. | Covers the full neutral session and latest terminal Turn represented by that generation. |
| **Reactive** | The exact native input rejected by the provider for context overflow; the compact request is fitted to the window. | Covers that submitted sampling list and the failing Turn. |

If manual compaction finds that non-Responses Turns occurred after the stored Responses generation,
Session Core first performs a `protocol_return` replacement from neutral history, and the backend
then compacts that aligned generation.

A pre-turn attempt with no committed native prefix returns `Skipped` with
`provider_compaction_empty_input`. It does not summarize a new user message by itself.

## Model and provider changes

The active context window belongs to the thread, not to the model that produced it. Session Core
compares the effective runtime of a new Turn with the runtime that owns the active window: the
active provider-native generation for Responses history, or the provider and model recorded on the
newest Turn with a recorded pair ([Session Core](session-core.md)) otherwise.

### Model change on the same provider and protocol

A change of model alone keeps the active window. A Responses generation stays live, with earlier
entries keeping their producing model and new entries recording the new one, and a neutral window
stays as it is. Nothing is rebuilt.

Before the Turn's first request, Session Core compacts with the previous model when the new model's
effective context window is smaller than the previous model's and the active context has already
reached the new model's automatic compaction threshold. The previous model can still read the whole
window, whereas the new model could only compact a truncated copy of it. This attempt uses the
previous model's runtime with the PreTurn phase and coverage, the `Auto` trigger, and the backend
that runtime selects. If it fails, Session Core runs the same PreTurn attempt once with the new
model, and the ordinary failure policy applies to that result.

### Provider or protocol change

A change of provider or protocol cannot reuse a provider-native window, because no other provider
can read its opaque items. When the active window is a natively compacted Responses generation that
covers a Turn later than the newest neutral checkpoint, Session Core may request a handoff before
ordinary PreTurn compaction, independent of occupancy. This best-effort attempt uses backend id
`context_handoff` and produces a neutral replacement with PreTurn coverage:

1. **Handoff summary.** The previous runtime receives the active native window followed by the
   handoff summary task and returns a summary under the local summary contract. The previous
   runtime can read its own compaction items, and the window already fits its context, so the
   request fits it too. Nothing from this request is recorded in provider-native history.
2. **Replacement.** The neutral replacement is the restored context, the summary in the User role,
   and the neutral history of the Turns after the newest Turn the native window covers. Session Core
   commits it as a model-history checkpoint, which every later neutral load and protocol return
   starts from.

Success emits the ordinary compaction events and `compacted` notice and runs the compaction hooks.
An unavailable source or a rejected or invalid summary leaves neutral history intact. The target
runtime evaluates the projected neutral history against its own thresholds before sampling, without
waiting for a matching source request fingerprint. If target compaction is required at the blocking
limit, failure or a skipped attempt stops the Turn. After a successful target summary, the old
provider's measured overhead does not count toward the replacement. Cancellation, hook vetoes and
checkpoint write failures retain their existing semantics. A failed handoff never installs a checkpoint.

Do not start a handoff or show progress for a source known to be unavailable. Quota exhaustion
without a reset time and authentication rejection stop automatic attempts for that source window.
Honor retry deadlines from ordinary sampling and handoff requests alike. Cancelling a scheduled
retry or transport fallback does not shorten the provider's deadline. Restrictions belong to the
source Thread and native window for the running session. Changing the compaction budget,
including resetting it to Auto on a provider switch, does not clear them. Neither does a target
Turn that fails or is cancelled before sampling. Bound transient handoff failures separately from
the target's compaction budget.

Once a surviving Turn beyond the native window has used neutral history, the old window is no
longer eligible for handoff, including after reload. Apply the same coverage rules as protocol
return: a pre-sampling cancellation or failure alone does not supersede the window. Rollback
re-evaluates eligibility against surviving history. A newer neutral checkpoint supersedes the
native window without another handoff.

## Replacement installation

### Neutral replacement

A neutral replacement:

1. persists the replacement `ChatMessage` checkpoint and covered Turn;
2. replaces the in-memory neutral session;
3. advances the context window from the committed checkpoint;
4. rebuilds provider-native history from the neutral replacement when the active provider requires
   it.

Before installation, Session Core restores the current context in the replacement and captures its
matching world-state snapshot. Context precedes the last retained user input, or the summary when
no user input remains. A full world-state record follows the committed checkpoint, using the same
covered Turn. The next request and any rebuilt provider history use this complete replacement.

### Provider-native replacement

A provider-native replacement:

1. allocates the next context-window/generation identity without publishing it;
2. appends one `provider_history_replaced` baseline containing the complete client-built
   replacement, coverage Turn, protocol, generation, and reason `remote_compaction`;
3. treats that durable rollout record as the replacement commit point;
4. publishes the new provider generation and exact context-window identity only after the append
   succeeds;
5. updates the `thread_context_windows` state-store projection to the committed identity;
6. does not replace or truncate neutral `ChatMessage` history and appends no model-history
   checkpoint; restored context is recorded as new neutral local input.

Before native installation, Session Core supplies the current context and its matching world-state
snapshot. The provider maps that context into the replacement before the last retained user input,
or before the compaction item when no user input remains, replacing matching historical context.
A full world-state record follows the committed replacement and uses its covered Turn. Known old
context is identified by its preserved item identity or exact role and content, so a budget-truncated
copy is removed before its complete replacement is installed. Restored context is also recorded as
neutral local input; it never replaces the neutral transcript.
Subsequent context changes append to the same native generation.

The rollout replacement is authoritative because it contains its own context-window identity.
`thread_context_windows` is a routing projection, not a second commit record. Cold recovery selects
the newest valid replacement, uses its identity for the active Responses scope, and reconciles a
stale projection before the next request. A projection write failure after the rollout commit does
not make the previous generation live again. If the rollout append fails, the new generation never
becomes live and replay continues from the previous valid generation.

Both replacement kinds invalidate continuation tokens, prompt request snapshots, and provider usage
anchors that refer to the replaced request boundary. Both produce the `partial` successful outcome,
`compacted` event, and persistent compaction `SystemNotice`.

## Context usage

For a ChatGPT OAuth turn, streamed usage and compaction events report the budget used by that
turn's compaction decisions. Standalone context usage queries use the current budget.

Neutral history cannot estimate a provider-native compacted window because the opaque item has no
semantic `ChatMessage` representation. A valid provider usage anchor plus uncovered tail takes
precedence over the provider-native estimator, including across ordinary Plan/Agent mode changes.
A fork inherits a provider usage anchor only when it covers a matching prefix of the selected
model history and applies to the target request. A fork without a prior request of its own defers
its automatic compaction check until it has prepared the target request. The fork estimates the
uncovered tail and request changes. Without a matching anchor, it estimates the context the target
will actually send. The anchor is independent of cumulative token consumption. Native full-history
SubAgents use the spawning request as the fork boundary.

Prompt suggestion forks inherit context usage but do not run automatic or overflow-triggered
compaction. If the provider rejects the request for exceeding its context window, no suggestion is produced.

The OpenAI Responses estimator includes:

- base instructions and final tool/request controls;
- model-visible content for ordinary response items, excluding transport IDs, metadata, and outer
  JSON escaping;
- reasoning payload bytes estimated as `max(0, encoded length × 3 / 4 − 650)` to remove encryption
  overhead, and compaction payload bytes estimated as `ceil(encoded length / 3)` to normalize
  replay-cache expansion;
- adjusted image, audio, and encrypted tool-output payload costs;
- the mapped token estimate of any neutral tail not covered by the native generation.

After installation, Session Core saves the result as a context usage estimate with source
`provider_compacted_estimate` and `isEstimate = true`. This estimate may drive automatic compaction
because it describes the active provider generation. The next real provider usage snapshot replaces
it.

When no verified provider anchor matches the active neutral history, the estimator falls back to
`max(providerTokens, roughHistoryEstimate)` (with fixed multimodal image/document token costs)
and keeps automatic compaction enabled so anchor drift never silently disables compaction. A
persisted display-only value with empty neutral history still does not trigger compaction. While
an active native replacement exists, the coordinator uses the provider-native estimator and never
estimates the complete neutral transcript instead.

Without provider usage, the local context estimate counts the request's base instructions and tool
schemas as well as the history. Reasoning replay content is counted once, excluding transport
metadata. Encrypted reasoning uses its normalized payload size, not its serialized ciphertext and
replay metadata.

`thread/contextUsage/read` splits the current usage into categories: instruction sections and tool
schemas are rough local estimates captured with each sampled request and kept across compaction, and
messages take the remainder of the current usage.

## Failure and cancellation

| Failure | Stable reason | Behavior |
|---|---|---|
| Native capability absent or corrupt | `provider_compaction_unavailable` | Fail selected backend; no local fallback. |
| Empty phase input | `provider_compaction_empty_input` | Skip unless the caller's blocking policy requires failure. |
| Invalid or empty response | `provider_compaction_invalid_response` | Fail selected backend; keep old generation. |
| Authentication, transport, or provider error | The provider error code, such as `context_length_exceeded` from an SSE `error` or `response.failed` event, or `provider_compaction_failed` | Fail selected backend after normal bounded OAuth recovery. The provider message is kept in the failure message. |
| Replacement rollout append failure | `provider_history_persist_failed` | Keep old live generation and fail the attempt. |
| Previous-model PreTurn compaction fails | The previous attempt's reason | Retry once with the new model. The ordinary policy applies to that attempt. |
| Handoff summary unavailable | `provider_unavailable`, `summary_unavailable`, or the provider error code | Continue with neutral history under the [target runtime's policy](#provider-or-protocol-change). |
| Context-window projection is stale after commit | State-store diagnostic | Keep the committed generation live and reconcile before the next request. |
| User cancellation during manual compaction | `cancelled` | Emit `compactCancelled`; install nothing. |

Failure policy is trigger-specific:

- auto failure below the blocking limit emits `compactFailed` and may continue to the original
  sampling request;
- auto failure while the context is still above the blocking limit fails the Turn with
  `agent_context_compaction_failed` instead of sending the main provider request;
- manual failure returns `outcome = "failed"`;
- reactive failure preserves the original context-overflow failure;
- reactive success still fails the Turn after installing the repaired history and asks the user to
  resend the message.

The compaction failure tracker is backend-specific: failures from one backend never trip another
backend's circuit breaker. Manual compaction bypasses and resets the selected backend's failure
tracker so an operator can explicitly retry after prior failures.

## Recovery and protocol changes

- **Cold resume:** replay the newest valid provider replacement and later surviving entries. The
  opaque output is sent directly to the next Responses request.
- **Rollback:** reject a replacement whose covered Turn no longer survives, then select an older
  valid generation. PreTurn and PostTurn replacements cover only terminal Turns, so rolling back
  the newest Turn to edit and resend its input keeps them; a MidTurn or reactive replacement
  covering the removed Turn is discarded.
- **Fork:** copy an exact compatible provider prefix for whole-Turn forks. Partial or incompatible
  forks materialize from neutral history.
- **Leave Responses:** retain provider history and use neutral history for the new protocol under
  the [handoff policy](#provider-or-protocol-change).
- **Return without intervening Turns:** reuse the valid Responses generation.
- **Pre-sampling failed Turns:** a failed or cancelled Turn that never sampled a provider does not
  trigger a `protocol_return` replacement; the next Responses request or compaction reuses the valid
  generation and appends any uncovered neutral tail.
- **Return after non-Responses Turns:** create a new `protocol_return` generation from neutral
  history, which starts from the newest neutral checkpoint. Another provider's records are never
  translated.
- **Ephemeral thread:** apply the same state transitions in memory and persist them only through the
  normal promotion path.

The neutral transcript is the semantic interoperability fallback. On its own it does not reproduce
the token savings or hidden state of an opaque provider compaction item, which is why leaving a
natively compacted window can benefit from a context handoff.

## Observability and privacy

Compaction traces may record:

- backend id, trigger, and phase;
- request and output item counts;
- serialized byte counts and token estimates;
- context-window/generation ids;
- provider request id, duration, and terminal status;
- stable failure reason.

Traces, logs, context search, previews, and ordinary export never record provider item bodies,
encrypted content, OAuth credentials, or compact request instructions. Protected-data handling for
explicitly enabled HTTP capture applies equally to compact traffic.

`PreCompact` and `PostCompact` run once for the logical compaction attempt. Bounded OAuth 401
recovery and transport retries do not emit additional hook or Session Core lifecycle events.

## Public behavior

- `Compaction.PostTurnCompactThresholdPercent` (0–100; `0` disables turn-end compaction) controls turn-end compaction.
- `thread/compact/start` starts manual compaction.
- `outcome = "partial"` reports a successful summary-producing or provider-native replacement.
- Auto and reactive attempts that immediately reuse a prepared result emit only the terminal event.
  Waiting for preparation or falling back to foreground work emits `compacting` once, even if both occur.
- Successful partial or provider-native replacement adds a persistent `SystemNotice`.
- `contextUsage.source` is an extensible diagnostic string.

Clients do not need to know which backend produced the replacement.
