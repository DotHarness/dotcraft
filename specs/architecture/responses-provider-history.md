# Canonical OpenAI Responses Provider History

| Field | Value |
|---|---|
| **Version** | 0.26.0 |
| **Status** | Living |
| **Date** | 2026-12-27 |
| **Parent Specs** | [Session Core](session-core.md), [Model Runtime](model-runtime.md) |

Microsoft.Extensions.AI (MEAI) `ChatMessage` history is DotCraft's provider-neutral agent
history. OpenAI Responses additionally requires the exact ordered response-item sequence that was
sent to and returned by the provider. Reconstructing that sequence from turn-aggregated MEAI
messages changes item grouping across turns and invalidates otherwise reusable prompt-cache
prefixes.

DotCraft therefore maintains a second, Responses-native history. It is the source of truth for the
Responses `input` array only. MEAI history is the source of truth for request-local model execution,
UI projection, provider-neutral recovery, and every non-Responses protocol. Token estimation uses
MEAI history or a valid provider usage anchor, except that an active opaque provider-native
compaction generation supplies its own context estimator. Session Core owns both histories and
persists them through the rollout contracts defined in [Session Core](session-core.md).

Session Core stores the producing provider/model identity, normalized protocol, and opaque JSON
items through the provider-neutral history contract. The OpenAI integration owns validation, projection, retry-abort
handling, compact transport, and all interpretation of those JSON items.

## Activation

The canonical provider-history capability is selected when the thread is created and persisted in
the canonical `thread_opened` baseline as `providerHistorySchemaVersion = 1`.

- Every thread and fork uses version 1.
- A missing or unsupported capability version is a rollout error and is not inferred.
- The capability is internal rollout state and is not part of the public SessionThread/AppServer
  schema.
- Both API-key and ChatGPT OAuth `openai-responses` runtimes consume the capability.
- The capability is consumed only for server-managed history. Client-managed history uses direct
  per-request mapping because the caller, rather than the rollout, owns its preceding prefix.
- Anthropic and OpenAI Chat Completions never consume or mutate Responses provider history.

## Canonical history

A provider-history generation is an ordered list of provider-visible JSON input items associated
with one context window. Items are stored as JSON objects rather than MEAI CLR content so item
type, property order, provider ID, `call_id`, reasoning summary, and `encrypted_content` survive
without aggregation or reinterpretation.

The thread rollout supports:

- `provider_history_items_appended`: ordered local-input or provider-output entries for a turn;
- `provider_history_replaced`: a complete baseline created by compaction, protocol return, or fork
  materialization;
- `provider_history_attempt_aborted`: a tombstone for provider-output entries from an attempt that
  the stream retry layer deliberately discards.

Append and replacement records retain their producing provider id and model in addition to schema
version, thread id, protocol, generation id, and context-window id. The replayed snapshot preserves
that ownership; assigning the currently selected provider to a loaded generation is forbidden.
Append entries additionally carry turn id, source, optional attempt id, a stable ledger entry id,
and the provider-visible item object. Provider-output entries are captured from completed raw
Responses output items before tool-search normalization and MEAI conversion.

Local items are appended before transport. Provider-output items are appended as soon as the raw
`response.output_item.done` event is consumed, so completed output survives a later cancellation or
terminal stream failure. A persistent append failure fails the model request before the
corresponding local tool is executed.

## Request construction

A normal Turn request's Responses input is:

1. the current canonical generation;
2. plus only the current MEAI sampling tail not already represented by that generation.

Auxiliary compaction requests use the messages supplied by their caller. They retain the active request identity and cache-routing
metadata, but they do not consume, append, abort, or otherwise mutate the active canonical
provider-history generation. A provider-native compact backend captures its input through the
provider compaction bridge instead of the ordinary Responses sampling adapter.

A [precomputed compact](context-compaction.md) uses a frozen, committed sampling input before
the responding items arrive. Only a complete call group can end that prefix. Consumption requires
the same generation, window, ledger boundary and ordered prefix content. The adapter appends the
surviving native suffix to the prepared compact window without reconstructing it from MEAI,
including reasoning, provider item identities, unknown fields and call correlations. It maps only
the still-uncovered local tail appropriate to the consuming phase. A changed prefix, a call crossing
the cut, or a suffix that would require repairing or duplicating records disqualifies reuse.
Coverage, restored context and token accounting apply to the combined window at consumption.
Only its installation advances the generation.

The turn runtime captures the MEAI baseline before the current user input enters the agent.
Coverage includes persisted AGENTS.md messages. Native compaction and ordinary sampling use the same
complete projection; filtering instructions is confined to local summary requests and does not
shorten the list used to capture or install native coverage.

Coverage is an append-only message boundary measured against the sanitizer-normalized sampling
projection used for provider requests, not against the raw MEAI collection shape. Raw baselines,
replacement histories, and compaction inputs are normalized when they enter that projection. The
live tool loop reuses the already-prepared sampling buffer, and provider-history preparation and
coverage marking use it without sanitizing again, so newly appended tool results stay beyond the
covered provider-output prefix and the next request maps them without rewriting the canonical
generation.

Request-local history sanitization is not a conversation-history replacement. A sanitizer may
repair an incomplete tool pair or remove content that is invalid for a role in the current request,
but that projection never replaces, truncates, reorders, or regenerates the canonical Responses
generation. Object identity or collection shape changes produced by sanitization are never evidence
that canonical history changed.

The Responses mapper is authoritative for converting local MEAI content, assigning
locally generated item IDs, and sanitizing invalid IDs. A correlation index derived from canonical
calls is supplied when mapping a tail so a result for a native tool-search call remains a
`tool_search_output` and a result for a `custom_tool_call` remains a `custom_tool_call_output`.

Canonical history supplies the original input sequence. Base-instruction prefixes are request-local:
they never enter persisted history, advance message coverage, or change existing item IDs and
tool-call correlation. Developer messages already in history keep their positions.

Sampling and compaction use the same instruction prefix. Standard requests place it before
history; Lite places its tool catalog before the prefix. Compaction puts its trigger last and builds
replacement history from the original canonical input without the prefix. Request diagnostics
describe the final input sent to the provider.

When tools are present, `ChatOptions.ToolMode` maps to the final Responses `tool_choice` field:

- `None` maps to `none`;
- `Auto` maps to `auto`;
- `RequireAny` maps to `required`;
- a required function name maps to a function choice for that exact name.

An explicitly configured provider-native tool choice takes precedence. No `tool_choice` is added
when the request has no tools.

Before transport, request-local normalization supplies a deterministic `aborted` output for a
client function, custom, or tool-search call that has no output and removes orphan client outputs. Synthetic
items are not persisted; their IDs are derived from the source call item ID so repeated sampling
has the same byte shape.

## Lifecycle

One provider-history context belongs to one active Thread/Turn sampling chain and has one consumer.
Preparing input, beginning or ending an attempt, appending provider output, marking MEAI projection
coverage, replacing history, aborting, and snapshotting are transitions of that single state
machine.

- **Retry:** provider-output entries carry an attempt id. Immediately before an attempt is
  deliberately retried, DotCraft appends an abort tombstone and removes that attempt from live
  history. If a streaming consumer cancels, disposes, or stops enumeration before normal
  completion, its attempt is aborted even when no retry is issued. A normally completed attempt
  becomes part of the canonical prefix.
- **Cold resume:** replay selects the newest valid replacement and appends surviving, non-aborted
  entries in rollout order.
- **Rollback:** entries for removed turns are excluded. A replacement whose covered turn no longer
  survives is invalid and replay continues to an earlier baseline.
- **Compaction:** a neutral replacement maps the final compacted MEAI history once. A
  provider-native replacement installs the client-built Responses replacement without changing
  MEAI history. Both atomically install a new provider-history generation and context-window identity.
  A replacement produced by pre-turn compaction covers the newest terminal Turn, the same Turn as its neutral checkpoint, so
  rolling back the Turn that triggered it keeps the generation. When a thread already has a valid
  natively compacted generation covering the newest terminal Turn (or only pre-sampling failed tail
  Turns) on the same provider and protocol, same-protocol execution and same-protocol ephemeral
  forks may run directly from that canonical baseline plus any uncovered tail without replaying
  pre-compaction neutral MEAI history into memory. Per-turn neutral history continues to persist on
  commit for cross-provider recovery.
- **Protocol change:** leaving Responses leaves the generation untouched. Returning after
  non-Responses turns creates a replacement from current MEAI history and advances the context
  window before the next Responses request.
- **Fork:** a whole-turn fork copies an exact compatible canonical prefix when available, whether or
  not the source history is natively compacted. A full-history SubAgent copies the spawning
  request's canonical input, including its pending local tail, before appending child context.
  The copy retains provider/model ownership and native-compaction state under the child's own
  generation and context-window identity. A partial fork retains compatible canonical history
  through the preceding whole Turn and projects only its retained tail. When no compatible
  canonical prefix exists, the fork projects its selected neutral history. Fork state is copied,
  never linked.
- **Thread context items:** canonical input carries the SubAgent role item materialized at the fork
  boundary and any client context item appended for the turn. Both are ordinary input items: later
  requests append after them, and adapters do not move them at request time. A role-instruction
  update or clear rebuilds canonical input from the neutral replacement. An item added to MEAI
  history before the turn's canonical baseline is already covered and is never projected, so client
  context is appended after the baseline is taken.
- **Ephemeral threads:** use the same runtime state in memory and persist nothing until normal
  thread-promotion behavior makes the thread durable.

A model change on the same provider keeps the active generation. Its entries, including encrypted
reasoning and compaction items, keep their producing model and are sent to the new model unchanged,
because a provider accepts its own items across its models. New entries record the new model.

A provider change, including between two Responses-compatible providers, creates a replacement
before sampling and advances the context window. The replacement is built from neutral history
projected for the target provider/protocol/model: foreign reasoning and native metadata never enter
the new generation. When leaving a natively compacted generation, the
[context handoff policy](context-compaction.md#provider-or-protocol-change) determines whether
the target starts from a new summary or the surviving neutral history. A replacement built from
the pre-Turn baseline covers only the last Turn in that baseline. If sampling never starts, the
next request or compaction includes the pending input exactly once. A generation without
attributable ownership cannot replay private provider state.

Canonical replacement is an explicit lifecycle transition. Successful compaction, provider
change, protocol return, and fork materialization may create `provider_history_replaced`; request-local sanitization,
provider adapter normalization, retry preparation, and ordinary tool-loop projection may not.

## MEAI projection boundaries

Responses reasoning `content`, `summary`, and `encrypted_content` are distinct replay fields.
Plain `reasoning_text` must survive projection, local compaction, fork materialization, and cold
resume; encrypted content is not a substitute for it, and summary text is never reclassified as
plain reasoning. The OpenAI adapter stores a versioned replay item in content-scoped additional
properties within the model-history encoding, without changing the rollout schema.

Streaming fragments share an attempt-local reasoning item envelope which is finalized from the
completed native item. Agent aggregation preserves provider-declared content groups, so adjacent
reasoning items remain separate even when neither has encrypted content. Group identity is internal
metadata, not a ChatMessage ID. Completion does not repeat text already emitted as deltas.

The neutral reasoning text preserves native part boundaries: deltas within one part concatenate
unchanged, while different non-empty parts are separated by `\n\n`. A part is identified by its
field (`summary` or `content`) and native part index. Empty deltas and part lifecycle events do not
emit separators. When no non-empty delta was emitted, completion projects the non-empty summary
parts followed by content parts with the same separators. When adjacent reasoning items stream into
one Session `ReasoningContent` item, Session Core separates their non-empty texts with `\n\n` too,
keyed by the reasoning group. These separators affect only the neutral
text, never the native replay envelope or encrypted content.

When rebuilding neutral history, the mapper prefers this envelope, then an available native raw
reasoning item, then encrypted content. Invalid or unsupported envelopes fail with
`responses_reasoning_metadata_invalid` instead of silently losing replay data. Text without a known
source is not guessed to be plain reasoning. Canonical generations remain authoritative and are not
rewritten or automatically repaired. Replay envelopes are excluded from display-history
projections, context exports, and diagnostics.

Responses reasoning output is assistant-authored content even when the provider SDK leaves the
corresponding MEAI streaming update role unset. Before an update enters a cross-service-call
aggregate, the Responses adapter assigns it `Assistant` role so a reasoning item following a local
tool-result update starts a new MEAI message instead of inheriting the `Tool` role.

The provider response-item ID remains content-scoped metadata and is not promoted to
`ChatMessage.MessageId`. A valid provider ID is preserved on every streamed reasoning fragment and
on its encrypted completion fragment so MEAI content coalescing, model-history persistence, and
outbound mapping retain one identity. Missing or invalid item IDs do not suppress the Assistant
message boundary.

### Hosted web search

A provider-executed `web_search_call` is a native history item, not a client tool invocation.
Completed raw items use the existing canonical append path and remain in subsequent Responses
input, including after cold resume. No local search or synthetic function output is produced.

MEAI projects each native item into `WebSearchToolCallContent` and `WebSearchToolResultContent`.
Both are assistant-authored even when SDK updates omit a role. Call progress and completion may
arrive separately; the adapter leaves coalescing to the existing aggregation pipeline. The completed
Result alone carries `openai.responses.web_search = { version: 1, item: <native item> }` in its
content extension properties, so the Call/Result pair never duplicates the native item on replay.
Provider response-item ids remain content-scoped and are not promoted to message ids.

Direct MEAI mapping and neutral-history replacements prefer this envelope, then an available native
SDK raw item. They preserve the original id, status, action, encrypted content, and item order rather
than inferring an action from query strings or result links. Informational Call-only progress emits
no request item. A Result with missing, invalid, or unsupported replay metadata fails with
`responses_web_search_metadata_invalid`; it never becomes an unsupported-content placeholder.
Canonical generations remain authoritative and are not regenerated from their MEAI projection.

Search envelopes follow the existing provider/model/protocol origin boundary: private native items
from another origin are not sent to the target provider. They are excluded from display-history
projections, ordinary context exports, search indexes, and diagnostic text.

## Recovery and privacy

Unknown capability versions or malformed records required by the active generation produce the
stable internal error `responses_provider_history_corrupt` for Responses sampling. They do not
prevent the domain thread or generic MEAI history from being read or used by another protocol.

Provider-history records are internal recovery state. Context search, previews, and ordinary
context export do not index or expose their item JSON. Encrypted reasoning is intentionally
durable but is never copied into diagnostics.

### Display-history projection boundary

The paged Thread history projection defined by [Session Core §9.4.2](session-core.md#942-paged-thread-history-projection)
is provider-neutral. `provider_history_*` records never create or update `thread_turns` or
`thread_items` rows. The projector reads only the rollout envelope needed to identify and skip
these records, then advances the projection checkpoint without deserializing, copying, indexing,
searching, or exposing their raw JSON.

Malformed provider-history payload does not block domain Turn or Item pagination. It is an error
only when the active Responses sampling path requires that provider-native recovery state. The
display projection never contains Responses item JSON, encrypted reasoning, provider response IDs,
or other provider-native recovery payload.

## Maintenance isolation

Maintenance forks create a detached auxiliary request context for each work item, including
fallback requests. Identity and diagnostics are explicit; provider history, compaction bridges,
mutable conversation state, and parent tool-loop/retry callbacks are not shared. Auxiliary HTTP
attempts do not overwrite parent attempt diagnostics, tool argument normalization does not modify
captured source messages, and auxiliary requests never acquire a provider-history bridge. Normal
Turn coverage validation remains strict.
