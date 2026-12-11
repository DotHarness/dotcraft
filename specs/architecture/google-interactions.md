# Google Interactions API Integration

| Field | Value |
|---|---|
| Version | 0.18.3 |
| Status | Living |
| Date | 2026-12-12 |
| Parent Spec | [Model Runtime](model-runtime.md) |

## 1. Overview

DotCraft supports Google Gemini models natively through the Gemini Interactions API using the
`google-interactions` protocol owned by `DotCraft.Agents.Google`. The provider implements
`IModelProvider` and `IModelCatalogProvider` directly over HTTP and Server-Sent Events (SSE)
through `Microsoft.Extensions.AI` (`IChatClient`).

## 2. Protocol and Endpoints

- The protocol identifier is `google-interactions`.
- The default endpoint is `https://generativelanguage.googleapis.com/v1`, matching the GA `v1`
  default of the official Google GenAI SDKs.
- Users may configure an explicit versioned endpoint such as
  `https://generativelanguage.googleapis.com/v1beta` or a compatible proxy URL.
- Interaction requests target `<endpoint>/interactions` (or `<endpoint>/v1/interactions` when a bare
  Google host is supplied with no version segment). Model catalog requests target
  `<endpoint>/models`.
- API key authentication sends `x-goog-api-key: <apiKey>` and must not send `Authorization` when
  using API key mode.

## 3. Request Contract

Every request runs statelessly so DotCraft's rollout remains the single history authority:

- Requests must set `store: false` and `stream: true` for streaming calls (and `stream: false` for
  non-streaming calls).
- System instructions are merged into `system_instruction`.
- Conversation history is serialized into ordered `input` steps:
  - User turns emit `user_input` steps containing `text`, inline base64 `image`, or inline base64
    `document` content parts.
  - Assistant reasoning emits `thought` steps preserving `signature` (from
    `TextReasoningContent.ProtectedData`) and optional `summary` text.
  - Assistant text emits `model_output` steps.
  - Assistant tool calls emit `function_call` steps with `id`, `name`, and JSON object `arguments`.
    When a tool-call turn contains no prior signed `thought` step (for example after switching
    models mid-conversation), the mapper must prepend a synthetic `thought` step carrying
    `signature: "skip_thought_signature_validator"` so Gemini accepts the turn.
  - Tool outputs emit `function_result` steps with `call_id`, `name`, `result` (string or content
    array when images are present), and optional `is_error: true`.
- Tool declarations map MEAI `AIFunction` definitions to `{ type: "function", name, description, parameters }`.
- `generation_config` sets `thinking_level`, `thinking_summaries` (`"auto"` when visible summaries
  are requested, `"none"` when hidden), `max_output_tokens`, `stop_sequences`, and `tool_choice`
  (`"auto"`, `"none"`, `"any"`). Thinking levels outside a model's supported range are clamped to
  the nearest supported level.

## 4. Streaming, Thought Replay, and Usage

- The SSE stream decodes `interaction.created`, `step.start`, `step.delta`, `step.stop`,
  `interaction.completed`, and `error` events.
- `step.delta` projects `text` to `TextContent`, `thought_summary` to `TextReasoningContent`,
  `thought_signature` onto the active thought step's `ProtectedData`, and `arguments_delta` to
  `ToolCallArgumentsDeltaContent` while accumulating arguments for the completed
  `FunctionCallContent` emitted on `step.stop`.
- Thought signatures received on `step.start` or `thought_signature` deltas must be preserved in
  `TextReasoningContent.ProtectedData` so stateless multi-turn requests replay them verbatim.
- A stream that closes before `interaction.completed` must fail with a disconnected-stream error
  rather than returning a truncated turn as complete.
- `interaction.completed` maps `status`: `completed` to `ChatFinishReason.Stop`,
  `requires_action` to `ChatFinishReason.ToolCalls`, `incomplete` to `ChatFinishReason.Length`, and
  any other terminal status to an error.
- Usage reports `InputTokenCount = total_input_tokens`, `CachedInputTokenCount = total_cached_tokens`,
  and `OutputTokenCount = total_output_tokens + total_thought_tokens`, with `total_thought_tokens`
  also recorded as reasoning token usage.

## 5. Failure Classification

Error parsing handles JSON error objects, `google.rpc.Status` JSON arrays, SSE `error` frames, and
`Retry-After` headers:

- HTTP `429` distinguishes per-minute rate limits (`RateLimitExceeded`, retryable) from daily quota
  exhaustion or models unavailable on the account plan (`UsageLimitExceeded` or `BadRequest`,
  terminal).
- HTTP `402` (such as depleted Prepay balance) classifies as `UsageLimitExceeded`.
- HTTP `401` and `403` classify as `Unauthorized`.
- Context-length errors classify as `ContextWindowExceeded`.
- HTTP `503` and `529` classify as `ServerOverloaded`.

## 6. Model Catalog and Remote Routing

- Model catalog retrieval queries `GET <endpoint>/models`, strips any leading `models/` prefix from
  model identifiers, and merges pricing, context windows, and reasoning defaults with
  `BuiltInModelCatalog`.
- `DotCraft.ModelService` allows `GET models` and `POST interactions` for `google-interactions`,
  forwards `x-goog-api-key` for API-key providers, and observes SSE/JSON token usage via
  `GoogleHttpUsageObserver`.

## 7. Extensibility for Per-User Quota OAuth

Authentication and operation-path selection are isolated behind a transport/authentication seam so
future Google AI plan OAuth (`POST /v1beta/interactions:createPerUserQuota`, `Authorization: Bearer`,
PKCE + DPoP refresh binding, and plan-specific parameter restrictions) can layer on top of the same
Interactions wire mapper and SSE reader without duplicating protocol handling.
