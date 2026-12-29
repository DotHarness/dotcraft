# OpenAI Subscription (Sign in with ChatGPT) Auth

| Field | Value |
|---|---|
| Version | 0.26.0 |
| Status | Living |
| Date | 2026-12-29 |

DotCraft can authenticate outgoing model requests against a user's ChatGPT subscription (Plus,
Pro, Team, Business, Enterprise, Edu) as an alternative to a pay-as-you-go OpenAI API key. This
document specifies the OAuth protocol, credential storage, request routing, and host boundaries.

## Status & risk

This auth path is not part of any published OpenAI SDK. It targets the
`chatgpt.com/backend-api/codex` surface consumed by ChatGPT's official clients, using a public
OAuth `client_id` that OpenAI's backend honours for third-party use. The protocol may change at
OpenAI's discretion; it is a best-effort capability.

## Authentication mechanism

OAuth 2.0 Authorization Code Flow with PKCE (S256).

| Setting | Value |
|---|---|
| Issuer | `https://auth.openai.com` |
| Authorize URL | `https://auth.openai.com/oauth/authorize` |
| Token / refresh URL | `https://auth.openai.com/oauth/token` |
| Revoke URL | `https://auth.openai.com/oauth/revoke` |
| `client_id` | `app_EMoamEEZ73f0CkXaXp7hrann` |
| Scopes | `openid profile email offline_access api.connectors.read api.connectors.invoke` |
| `originator` query / header | `codex_cli_rs` |
| Redirect URI | `http://localhost:1455/auth/callback`, fallback `1457` |
| Refresh grant | `grant_type=refresh_token` (JSON body) |
| Refresh cadence | before expiry, after 8 days without refresh, or on demand after HTTP 401 |

The authorize URL additionally carries `id_token_add_organizations=true` and
`codex_cli_simplified_flow=true`, both required by the upstream backend.

The loopback listener accepts a callback only when its `state` matches the pending authorization.
It answers any other request with an error page and keeps waiting. A matching callback that
carries an OAuth `error` or no `code` ends the flow. The listener binds the host's `localhost`
resolution, which may be IPv6-only; port forwards to it target `localhost`, not a literal loopback
address.

## Credential refresh lifecycle

Token storage is host-owned: the local host uses `auth.json`; an embedded model service may use
encrypted database storage. Remote workers obtain only provider metadata and authentication
status. The model service owns token reads and refresh for their requests; workers never receive
credentials.

Token access is serialized within each process. File-backed reads share atomic replacement and deletion across processes; a file removed before opening represents missing credentials, while other I/O failures remain errors. A normal token read refreshes credentials when
`last_refresh` is absent or at least 8 days old, or the access-token JWT expires within 5 minutes.

A forced token read first reloads `auth.json` under the process auth lock. If the stored token
bundle changed and belongs to the same ChatGPT account, DotCraft adopts it without contacting the
token endpoint. A missing token bundle, a missing refresh token, or a known account-id mismatch
ends recovery as not signed in.

An authority refresh sends the refresh grant and persists the result atomically. An omitted
`id_token`, `access_token`, or `refresh_token` retains the current value. A returned `id_token`
may update the stored account id. Success sets `last_refresh` to the current time.

Refresh failures use the error code from `error.code`, a string `error`, or top-level `code`.
`refresh_token_expired`, `refresh_token_reused`, and `refresh_token_invalidated` are permanent
for every HTTP status; an HTTP 400 `invalid_grant` and an unclassified HTTP 401 are also
permanent. Before surfacing a permanent failure, DotCraft reloads `auth.json` once more so a
concurrent same-account rotation can satisfy the operation. Other HTTP and transport failures are
network failures and leave the current token bundle available.

## On-disk credential layout

`~/.craft/auth.json` (0600 on Unix; Windows ACL granting only the current user):

```json
{
  "OPENAI_API_KEY": null,
  "tokens": {
    "id_token": "<JWT>",
    "access_token": "<JWT>",
    "refresh_token": "<opaque>",
    "account_id": "<chatgpt_account_id from id_token>"
  },
  "last_refresh": "2026-05-25T10:30:00Z"
}
```

DotCraft reads (but does not verify) the JWT payloads to extract `chatgpt_account_id`,
`chatgpt_plan_type` (`free`, `plus`, `pro`, `business`, `enterprise`, `edu`), `chatgpt_user_id`,
`email`, and `exp`. The plan type is exposed to clients as the account's plan tier.

## Installation identifier

`~/.craft/installation_id` (plain text UUID v4, 0644 on Unix) is a per-machine id generated on
first launch and reused across processes and sessions. The ChatGPT backend uses it to bucket
prompt-cache shards. It is sent as the `x-codex-installation-id` header on every Responses-family
request and in `client_metadata` on create-response `/responses` requests (not on compact
requests). It is not an auth secret, is not used on the API-key path, and is never tied to an
account; switching accounts preserves it. A missing or invalid file is regenerated.

## Model API routing

| Auth method | Base URL | Path | Auth header | Extra headers |
|---|---|---|---|---|
| API key | `https://api.openai.com/v1` | `/responses`, `/chat/completions`, `/models` | `Authorization: Bearer <api-key>` | — |
| ChatGPT OAuth | `https://chatgpt.com/backend-api/codex` | `/responses` | `Authorization: Bearer <access_token>` | `chatgpt-account-id: <account_id>`, `originator: codex_cli_rs`, `x-codex-installation-id: <uuid>`, `session-id: <root_thread_id>`, `thread-id: <current_thread_id>`, `x-client-request-id: <current_thread_id>`, `x-codex-window-id: <window_id>`, `x-codex-turn-metadata: <json>`, `x-codex-turn-state: <state>` when established in the same logical turn |
| ChatGPT OAuth | `https://chatgpt.com/backend-api/codex` | `/models` | `Authorization: Bearer <access_token>` | `chatgpt-account-id: <account_id>`, `originator: codex_cli_rs` |

OAuth `/responses` requests also carry `x-codex-exclude: tools,usage.attribution`,
`x-codex-exclude-stream-fields: delta.sequence_number,reasoning.added.encrypted_content`, and
`x-codex-routing-hint: model=<model>[;tier=<service_tier>]` when the effective model is known.

ChatGPT OAuth requests strip the OpenAI SDK's `X-Stainless-*` platform metadata headers; the OAuth
path owns its request identity through the headers above and the DotCraft user agent. API-key and
compatible endpoints keep SDK defaults.

`session-id` and the default `prompt_cache_key` use the root cache-session thread; `thread-id` and
`x-client-request-id` use the currently executing thread. They are equal for root threads and
ordinary forks; a subagent shares its root's cache session while keeping its own thread as the
execution identity. These per-thread hints give the backend a finer cache-affinity anchor than the
account id alone. Without an active thread id, DotCraft omits them and logs the degraded routing
shape once.

`chatgpt-account-id` is resolved per request from the signed-in token store.

Create-response `/responses` bodies carry a `client_metadata` map. `x-codex-turn-metadata` is the
canonical metadata envelope; flat fields expose the routing identities:

```json
{
  "client_metadata": {
    "x-codex-installation-id": "<uuid>",
    "session_id": "<root_thread_id>",
    "thread_id": "<current_thread_id>",
    "turn_id": "<turn_id>",
    "x-codex-window-id": "<window_id>",
    "x-codex-turn-metadata": "{\"installation_id\":\"<uuid>\",\"session_id\":\"<root_thread_id>\",\"thread_id\":\"<current_thread_id>\",\"turn_id\":\"<turn_id>\",\"window_id\":\"<window_id>\",\"request_kind\":\"turn\",\"turn_started_at_unix_ms\":1778544000000}"
  }
}
```

Augmentation applies only to request paths ending in `/responses`. Other caller-provided
`client_metadata` entries are preserved, but the reserved keys above are overwritten with
DotCraft's runtime values so header and body share one routing identity.

## Thread conversation and request identity

Session Core builds one immutable thread conversation identity at the model-invocation boundary:
current, root, parent, and fork-source thread ids; turn id; context-window id; request kind;
thread source; and subagent kind. Absent relationships stay absent. A new turn or context window
produces a new snapshot.

The Responses adapter derives one request identity from that snapshot:

| Request value | Source |
|---|---|
| `session-id` / `client_metadata.session_id` | Root thread id |
| `thread-id` / `client_metadata.thread_id` | Current thread id |
| `x-client-request-id` | Current thread id |
| Default `prompt_cache_key` | Root thread id |
| Turn, window, parent, fork, source, and subagent metadata | Corresponding snapshot fields |

For a subagent created through thread spawn, provider metadata uses the provider taxonomy:

| Provider projection | Value |
|---|---|
| `x-openai-subagent` header | `collab_spawn` |
| `client_metadata["x-openai-subagent"]` | `collab_spawn` |
| `x-codex-turn-metadata.subagent_kind` | `thread_spawn` |

This projection does not replace the subagent's Session Core lineage and does not affect
`session-id`, `thread-id`, `x-client-request-id`, or `prompt_cache_key`.

An explicit caller `prompt_cache_key` overrides the derived default. Requests outside a Session
Core scope resolve the active session once into the request identity; headers, mapping, and
`client_metadata` consume that resolved identity rather than inferring it from tracing state.
Routing identity comes from Session lineage, never from Responses item history.

`x-codex-turn-state` is not part of the snapshot. It is turn-scoped provider state: DotCraft never
fabricates it, captures the first non-empty response header in a logical turn, replays it on later
`/responses` requests and 401 recovery attempts in that turn, and discards it when the turn's
runtime scope ends. It is never persisted.

## Responses request contract

ChatGPT OAuth uses the Responses Lite HTTP dialect for models with `use_responses_lite=true`
and standard Responses when the value is false, missing, or unknown. The latest matching
endpoint/account/client-version catalog entry takes precedence over the bundled catalog. Sampling
and native compaction use the dialect and tool capabilities captured at turn admission. A catalog
refresh affects subsequent turns, not a running turn. API-key runtimes use standard Responses.

Both dialects share canonical Responses history, OAuth routing headers, `store=false`,
`reasoning.encrypted_content` inclusion, a `reasoning` object (empty or with configured effort and
summary), stable item ids, and prompt-cache identity. Standard uses top-level `tools` and the
model's default `parallel_tool_calls`. Lite:

- Carries `x-openai-internal-codex-responses-lite: true`.
- Moves tool definitions, when present, into a leading developer `additional_tools` input item
  before the base-instruction prefix and history. Its `at_` id is stable for unchanged tool
  definitions within the current thread.
- Removes top-level `tools` and `max_output_tokens`, strips image `detail`, and sets
  `reasoning.context=all_turns`.
- Sends `parallel_tool_calls=false`, including requests without tools.

Both dialects support `none`, `auto`, `required`, and requesting a specific tool. To require a
specific direct tool, Lite uses a distinct wire selector in the `functions` namespace and maps its
call to the same local tool. The named selector restricts the current call without removing
historical discovery results from the request.

Lite exposes otherwise unnamespaced tools under the provider's `functions` namespace. Wire
identities are stable and distinct for direct and discovered tools, including when a local namespace
collides with this reserved namespace. Calls dispatch to the original local tool identity and retain
the provider's wire identity in canonical history.

All `openai-responses` requests, including API-key and compatible endpoints, carry effective base
instructions in one developer message before the original input and omit top-level
`instructions`. Instruction sources keep their merge order and caller overrides, including
explicit removal; whitespace-only instructions produce no prefix. The prefix identity stays stable
for unchanged instructions within the current thread across turns, retries, cold resume, and
compaction, and differs for changed instructions, child threads, and forks.

Every OAuth `/responses` request sends `x-codex-beta-features: remote_compaction_v2`. Sampling
requests use `stream=true`, `Accept: text/event-stream`, and Zstandard level 3 compression of the
complete JSON body with a maximum 1 MiB window (`windowLog=20`). This bound also applies to large
inline-image requests so compression does not introduce backend rejection. Compact requests are
not compressed. Compression runs only when a body is sent over HTTP, so a request carried by the
WebSocket is never compressed.

A request body can hold many megabytes of inline images. The conversation input is serialized once
into the body, and the pipeline policies and transports share those bytes instead of copying them.
Inline image data is written without JSON escaping of base64 characters. A request snapshot kept for
later use shares the recorded history items.

Every outbound input item that supports an id has a stable id of the form `<prefix>_<suffix>`.
Valid provider ids are preserved. Missing ids are assigned before first send and retained in
model history so tool loops, retries, and resumed sessions replay the same ids. Invalid ids are
replaced or omitted without changing tool `call_id`. Local prefixes follow the item type (`msg`,
`rs`, `fc`, `fco`, `tsc`, `tso`, `ig`). For Lite canonical history, each local user message
item that needs a new id receives a `msg_<UUIDv7>` identity. It is assigned once when the item
enters history and is reused across sampling, retries, and resume. This allocation does not
rewrite recorded items or change the identities of request-local instruction and tool prefixes.

For threads using provider-history schema version 1, completed raw provider items and newly mapped
local input items are durably appended to the canonical Responses history, and later requests
consume that sequence directly. A missing capability version is a rollout error.

Request-shape diagnostics report serialized input size and aggregate item-id coverage only, never
item contents, credentials, or protected reasoning data.

The OAuth transport omits `max_output_tokens` because the backend rejects it; the value remains a
local budget (compaction still enforces its summary limit). API-key requests may send it.

A sampling `response.incomplete` event ends the stream with its provider finish reason and usage.
End of stream before a terminal event is a transport failure.

When an OAuth stream completes with only a `server_error` frame and no delivered output, DotCraft
replays the sampling request under a bounded budget. Usage, error, and echoed tool-result updates
from failed attempts stay buffered and are neither surfaced nor executed. Exhausting the budget
surfaces the final provider message and request id. A stream that breaks after delivering output
falls under the turn-level retry contract in [Model Runtime](model-runtime.md).

Each completed stream attempt records a sanitized `ProviderResponseDiagnostic` trace event with
`eventType=stream_attempt`: request index, one-based attempt number, retry limit, outcome, retry
decision, normalized failure kind, duration, whether visible output was emitted, and, for OpenAI
Responses, SDK response status and upstream request id. The request index and attempt context
are captured before streaming and survive yielded updates. Routing values appear only as SHA-256 hashes
of `session-id`, `thread-id`, and `prompt_cache_key`; credentials, account ids, bodies, prompts,
and raw routing values are never persisted.

## Responses compaction transport

Server-managed compaction sends a streaming `POST /responses` with a trailing
`compaction_trigger`, using the same endpoint, dialect, body shaping, compression policy, client
metadata, routing, and turn-state rules as sampling. DotCraft consumes raw SSE events without
executing tools or appending intermediate output to live history. Exactly one raw compaction item
and `response.completed` are required. The retained-message window followed by that item becomes
the next canonical generation after the rollout commit.

Native compaction retries the same request after a premature stream close, a `server_error`
event, or a retryable transport failure. If the stream ends mid-JSON, the attempt can retry.
Malformed JSON in an event terminated by a blank line is a terminal error.
Input refits share the same `StreamMaxRetries` budget. Post-turn compaction allows at most two
retries. Retry waits honor server deadlines and cancellation. Failed attempts discard all output.

## Responses WebSocket transport

ChatGPT OAuth streaming `POST /responses` requests (sampling and compaction) prefer the Responses
WebSocket at the same endpoint (`wss://chatgpt.com/backend-api/codex/responses`). The transport
sits below every OAuth pipeline policy, so headers, body shaping, `client_metadata`, 401 recovery,
retry, and diagnostics are identical to HTTP. Non-streaming requests, `/models`, and local API-key
runtimes stay on HTTP. Remote workers use HTTP to the [model service](model-service.md), which
owns its upstream WebSocket and OAuth recovery. `DOTCRAFT_CHATGPT_OAUTH_TRANSPORT=http` disables
the subscription WebSocket path on the host making the upstream connection.

### Handshake

The upgrade request carries the request's OAuth headers except `Accept`, `Accept-Encoding`,
hop-by-hop headers, `x-codex-turn-state`, and the Lite marker header, plus
`OpenAI-Beta: responses_websockets=2026-02-06`. The client offers permessage-deflate. Connect times
out after 15 seconds. An `x-codex-websocket-max-message-bytes` response header bounds
outgoing frames for that connection.

### Request frame

Each request is one text message `{"type":"response.create", ...}` built from the shaped,
unencoded HTTP body: `type`, `model`, `stream`, `service_tier`, `previous_response_id`, and `input` lead,
followed by the remaining fields. Messages larger than 1 MiB are fragmented. Turn-scoped values
travel in `client_metadata` instead of headers:

| Key | Value |
|---|---|
| `x-codex-turn-state` | Captured turn state, when present |
| `ws_request_header_x_openai_internal_codex_responses_lite` | `true` for Lite requests |
| `x-codex-ws-stream-request-start-ms` | Unix ms at frame build |

### Connection reuse and incremental input

A connection is pooled per `session-id` and connection identity (endpoint, credentials, account,
thread, and subagent headers) and reused across requests and turns. It is closed after 30 minutes
idle. One request owns a connection until its terminal event.

After `response.completed`, the connection remembers the request (minus `input`,
`client_metadata`, `stream_options`, and `previous_response_id`), its input, the
completed output items, and the response id. It remembers the input as one digest per item, so an
idle connection does not hold the conversation. The next request on that connection sends only the
new input items with `previous_response_id` when its non-input fields are equal and its input
starts with the previous input followed by the previous output. Any other request sends full
input. Incomplete, failed, interrupted, or errored responses leave no continuation.

### Events

Server text messages are SSE event payloads. They are forwarded to the Responses SSE reader
unchanged, except transport events that are consumed: `response.metadata`,
`codex.response.metadata`, `codex.rate_limits`, `responsesapi.websocket_timing`, and
`response.interrupt.accepted` / `.failed`. Turn state from `response.metadata` headers follows the
same capture rule as the HTTP header. `response.completed`, `.incomplete`, `.failed`, and `error`
end the request.

A wrapped `error` event before output is mapped to an HTTP error response with its status, headers,
and `{"error": ...}` body, so 401 recovery and retry classification behave as on HTTP. Error codes
`websocket_connection_limit_reached` and `previous_response_not_found` discard the connection and
retry once on a new connection without consuming a stream attempt. A reused connection that fails
before any server message is retried once the same way. After output starts, provider errors
retain their classification and retry advice. A close or binary message is a transport failure.
A statusless nested error with a recognized rejection or capacity code has the same meaning
as in the HTTP stream. Other statusless nested notifications allow the response to continue.

### Cancellation

Disposing a stream before its terminal event sends
`{"type":"response.interrupt","response_id":<id>,"mode":"discard_partial_items"}` in the
background. The connection returns to the pool (without continuation) only after a matching
`response.interrupt.accepted` and a completed or incomplete terminal event within 5 seconds;
otherwise it is closed.

### HTTP fallback

The table describes direct subscription calls. The [model service](model-service.md) scopes
fallback to an authenticated upstream route and bounds its lifetime.

| Condition | Effect |
|---|---|
| Handshake 426, or any non-101 status below 400 | HTTP for that `session-id` until the provider is disposed |
| Frame over the max-message size, or close 1009 before any server message | HTTP for 5 minutes, then WebSocket again |
| Stream retries are spent on a retryable stream failure, transport error or retryable HTTP status | The retry layer switches the session to HTTP for 5 minutes (or until `retry-after` if later) and retries over HTTP with a fresh retry budget |
| A retryable stream fails after partial output | The same request budget applies, and any HTTPS continuation uses the updated history |
| 429 | Subscription throttling without retry advice is terminal. With advice, the request waits before retrying |
| Other handshake status | Returned as that HTTP response (401 enters OAuth recovery) |

For requests outside the sampling retry scope, including native compaction, a transport error
or 408 or 5xx status switches the session at once, and the request is resent over HTTP once any
`retry-after` deadline has passed. Fallback state is keyed by `session-id`; an HTTP resend reuses
the original encoded body. A cooldown never shortens an active fallback.

### Transport diagnostics

Local subscription stream attempts and native compaction report the observed `transport`
(`websocket` or `http`). A WebSocket attempt begins at connection checkout or connect. Only
entering the HTTP send path marks HTTP. An HTTP resend in the same attempt records
`fallbackFrom=websocket` and `reason` (`upgrade_required`, `message_too_large`, or
`retries_exhausted`). Across attempts the failed WebSocket attempt keeps
`retryDecision=transport_fallback`. Only the first HTTP attempt after that decision records
`fallbackFrom=websocket`. Further retries stay on HTTP without another switch. Direct HTTP uses
`forced_http`, `non_streaming`, `session_fallback`, or `cooldown` without `fallbackFrom`.
Reconnecting, receiving a wrapped error, or scheduling a retry does not prove HTTP was used.
Missing transport is unknown. Dashboard labels only actual HTTP status as HTTP, not the SDK's
synthetic WebSocket response. An observed handshake status uses `handshakeStatus` separately.

Each WebSocket frame send records a separate `ProviderResponseDiagnostic` with
`eventType=openai.responses.websocket`, `connectionReused`, `continuation` (`full` or
`incremental`), `continuationReason`, `frameBytes`, and `outcome` (`succeeded` or `failed`).
Send success does not imply stream completion. A rejected handshake has no frame. Record its
status without inventing frame data. Use the current local thread as the trace session, not the
upstream routing header. Include turn id, request index and attempt number when available.
These details do not count as additional model calls or usage.

## Speech transcription

The ChatGPT provider transcribes speech through two backend endpoints with the same credentials and
`originator` as model requests. Both detect the language.

A whole recording is one `POST https://chatgpt.com/backend-api/transcribe` with a multipart `file` part in
its actual media type. Only `text` is read from the response. HTTP 401 refreshes the token and retries
once.

Live transcription is a WebSocket at
`wss://chatgpt.com/backend-api/dictation/stream?dictation_surface=composer&client_type=desktop` with the
`chatgpt-dictation` subprotocol. The client sends `session.start` with mono PCM16 at the capture rate,
server voice detection and `segment` delivery, and sends `audio.append` frames in order after
`session.started`. Ending a stream that carried audio appends 250 ms of silence and sends `session.close`.

- The provider keeps the latest revision per utterance in first-seen order, and a `transcript.final`
  replaces that utterance's segments. The result is the finals after the server reports the session
  closed. An utterance left without a final fails the stream.
- `session.stop_requested` becomes the stream's stop request.
- `session.started` must arrive within 10 seconds and the closed session within 8 seconds of
  `session.close`.

A bot challenge or other unexpected response is reported as a failure. DotCraft identifies itself
truthfully on these requests and never imitates a browser to pass a challenge.

## HTTP 401 recovery

OAuth `/responses` requests use a bounded sequence:

1. Send with the current access token.
2. On HTTP 401, reload `auth.json`. If a same-account token bundle changed, reapply all headers and
   retry.
3. If nothing changed, or that retry also returns 401, perform a forced token read (authority
   refresh only when no newer token exists), reapply headers, and retry once.
4. Return the final provider response; no request enters a second recovery cycle.

At most three provider requests are sent. Each attempt captures `x-codex-turn-state` for later
attempts in the same turn. Recovery failures preserve the most recent provider 401 for the caller.

The direct `/models`, usage, and image-edit clients send at most two requests: after a 401 they
perform one forced token read and retry once.

### Optional request profiles

By default OAuth requests use the `DotCraft/<version>` User-Agent, and HTTP requests carry no
`OpenAI-Beta` header (the WebSocket handshake always sends its own). Opt-in environment variables
exist for controlled A/B testing; their backend effects are not a
public contract:

| Variable | Effect |
|---|---|
| `DOTCRAFT_CHATGPT_OAUTH_UA_PROFILE=codex` | Use `codex_cli_rs/<version> (<os>; <arch>) dotcraft` as the User-Agent on OAuth-bound SDK requests |
| `DOTCRAFT_CHATGPT_OAUTH_OPENAI_BETA=<value>` | Send `OpenAI-Beta: <value>` on OAuth Responses-family requests |
| `DOTCRAFT_CHATGPT_OAUTH_TRANSPORT=http` | Disable the Responses WebSocket transport |

### Provider normalization and model catalog

Session Core establishes the provider turn scope before invoking the model. Requests outside
Session Core still carry auth headers and installation metadata but may omit turn/window metadata.

When `AuthMethod = chatgptOAuth`, `Protocol` is normalized to `openai-responses` and the
provider's configured Endpoint and ApiKey are ignored. The model catalog comes from
`GET https://chatgpt.com/backend-api/codex/models?client_version=<accepted-version>` with the same
credentials, cached per account in `~/.craft/model-catalog-cache.json` for five minutes, with the
bundled catalog as the offline fallback. `client_version` is a fixed compatible client version, not
DotCraft's app version, because the backend uses it to decide model eligibility. Local turn
admission loads this catalog before using the model budget, even without a prior model listing.
It reuses a fresh account snapshot and limits the wait for a refresh. A failed refresh keeps
the last catalog for that account when available, otherwise it uses the bundled catalog.
The cache lookup uses the current persisted account. The bearer, account header and catalog
cache identity for each request, including a retry, come from the credentials used by that
request. A response for a different account does not fill the original account's cache.

The effective catalog starts with the account entries. If none are visible, it also includes
bundled entries whose IDs are absent from the account catalog. Runtime lookup and ModelService
use these same entries. The picker filters them by visibility, so a hidden account entry does not
reappear through a bundled entry with the same ID.

The subscription catalog's `max_context_window` is a ceiling on the client's long-context budget.
The ordinary `context_window` is a default, not that ceiling. For the exact model ID, valid fields
from the current account take precedence over the bundled catalog's known values. If neither
source supplies a ceiling, the ordinary client budget rules apply.

For a budget with a subscription ceiling, the usable window is limited to
`effective_context_window_percent` of the bounded window (95% if absent). Independently, automatic
compaction is limited to 90% of the bounded window or the smaller `auto_compact_token_limit` when
present. Neither limit expands the client's local budget or applies to API-key providers.

## Configuration shape

Per-provider entry in `~/.craft/config.json`:

```json
{
  "Providers": {
    "openai": {
      "DisplayName": "OpenAI (ChatGPT)",
      "Protocol": "openai-responses",
      "AuthMethod": "chatgptOAuth"
    }
  }
}
```

`AuthMethod` is `apiKey` (default) or `chatgptOAuth`, which requires an OpenAI protocol.
Configuration never stores account metadata; account id and plan come from the signed-in token
store.

## Sign-in

ChatGPT sign-in is the `chatgptOAuth` method of the built-in OpenAI provider in [provider
authentication](../protocols/provider-auth.md). A provider must be configured with this method, or
supplied as an unsaved draft to the CLI, before signing in. Login reports the authorize URL as an
`auth_url` event and completes on the loopback callback; logout revokes the refresh token and deletes
`auth.json`. Neither writes configuration. One sign-in serves every `chatgptOAuth` provider on the
host.

## Usage / rate-limit telemetry

DotCraft polls the ChatGPT rate-limit endpoint for the signed-in account and projects it as provider
usage for every `chatgptOAuth` provider:

| Item | Value |
|---|---|
| HTTP method | `GET` |
| URL | `https://chatgpt.com/backend-api/wham/usage` |
| Headers | same Bearer / `chatgpt-account-id` / `originator` triple as Responses |
| Polling | 5 min default; debounced 30 s for manual triggers |
| Fields read | `plan_type`, `rate_limit.primary_window.{used_percent,limit_window_seconds,reset_at}`, `rate_limit.secondary_window.*`, `credits.{has_credits,unlimited,balance}`, `rate_limit_reached_type.type` |

Polling runs while an account is signed in. Failures back off exponentially (10m, 20m, 40m, 60m
cap) without affecting other features.

`primary_window` and `secondary_window` are upstream slot names, not display semantics. Clients
classify a window as 5-hour or weekly from `limit_window_seconds` (18,000 or 604,800, ±5%). Either
slot may be absent, and a weekly-only promotion may put the weekly window in `primary_window`.
Absent windows are omitted rather than shown as empty placeholders; unknown durations use generic
primary/secondary labels.

## CLI commands

Sign-in uses the provider authentication commands, for example
`dotcraft auth login openai [--no-browser]`. `--no-browser` prints the URL only.

`dotcraft setup` and the setup wizard accept `--auth-method chatgptOAuth`. The wizard signs in
before completion with `auth login --stdin` and the unsaved provider draft: tokens are saved
immediately, provider configuration only when setup is submitted. Login and setup model discovery
use the same host-selected user data directory.

A containerized deployment keeps this user data in one deployment-local mount, shared by the
DotCraft container and a headless auth helper that uses a host-network loopback listener for
login. Separate deployments must not share the directory, since they refresh tokens independently.

## Host access boundary

Hosts expose sign-in, sign-out, status, and usage through the same credential owner. A caller may
explicitly request the current access token through `provider/auth/status` only from a host that
stores those credentials locally.
Remote model-service clients receive sign-in metadata but no token. Refresh failure omits the token;
clients must never persist or log an exposed token.

## Failure handling

| Source | Symptom | DotCraft behaviour |
|---|---|---|
| 401 from `chatgpt.com/backend-api/codex/responses` | Access token rejected | Same-account disk rotation, then authority refresh, at most two retries |
| `refresh_token_expired` / `_reused` / `_invalidated` | Refresh token permanently invalid and no newer same-account credentials | Auth failure with explicit reason; user must sign in again |
| Network error during refresh | Transient | Network failure; old access token stays in place |
| User cancels browser flow | Matching callback carries `error` or no `code` | Sign-in reported as not completed |
| Stray request on the callback port | Missing or mismatched `state` | Error page; listener keeps waiting |

## Limitations

- The `client_id` is shared with other third-party clients; the backend cannot distinguish
  DotCraft, and rate limits and usage caps apply to that identity.
- Model requests use only `/backend-api/codex`. Chat Completions, Assistants, Batch, and Files are
  unavailable on the ChatGPT backend.
- The bundled catalog is only an offline/setup fallback; signed-in providers use
  `/backend-api/codex/models` as the source of truth.
