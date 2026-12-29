# Remote model service

| Field | Value |
|---|---|
| Version | 0.27.0 |
| Status | Living |
| Date | 2026-12-29 |

A DotCraft runtime reaches models through its own configured providers and, when connected, through
one remote model service. A service exposes multiple configured providers. The worker runs the
provider adapters, model loop, tools, native history, and compaction policy. The service owns
upstream credentials and network access.

## Connection

A runtime has at most one model service connection. It holds the service endpoint, the caller
credential, and an optional id and display name for the service. The connection adds the service's
providers to the runtime's provider set. Whether a request goes to the service or directly to a
vendor is a property of the provider it uses, so one thread can use a service provider while its
subagents use a local one.

- A service provider's id in the runtime is `<connection id>:<service provider id>`. Local provider
  ids cannot contain `:`, so the two never collide and a thread always resolves to the provider it
  was started with. The service itself only ever receives its own provider id.
- A connection without an id exposes the service's provider ids unchanged, and a service provider
  takes the place of a local provider with the same id. Hosts whose providers all come from the
  service use this form.
- Connecting, disconnecting, and changing the credential take effect without restarting the
  runtime. A request already sent keeps the credential it started with. A changed credential alone
  does not rebuild thread agents.
- When the service refuses the credential, the runtime reads the stored connection again and, if the
  credential changed, repeats the request once with the new one. A long Turn therefore survives a
  credential replaced while it runs, including in a runtime that receives no other request.
- Connecting never changes the selected provider or model. Disconnecting removes the service's
  providers and leaves selections that name them in place, so those threads report that the provider
  is not configured instead of moving to another provider and its bill.
- An unreachable service affects only its own providers. The runtime keeps the last catalog it
  received, retries on its refresh interval, and reports the connection as unavailable. When the
  service refuses the current credential, the connection reads as unauthorized.

## Transport boundary

Remote access replaces provider HTTP transport after native request construction. It carries
native request bodies, streaming responses, HTTP status, and protocol headers without translating
messages or tool calls into another inference format. Responses, Chat Completions, Anthropic,
native compaction, images, and catalogs use the same transport boundary. Runtime startup does not
require a reachable model service and waits only briefly for one that does not
answer. The provider catalog carries the [ChatGPT OAuth model
metadata](openai-subscription-auth.md) for Responses Lite selection and the worker's context budget.
It includes metadata for explicitly selectable models that are hidden from the picker. Picker
visibility applies to model listing, not runtime lookup by model ID.

The caller authenticates separately from the upstream provider. Each caller has a stable identity
and an allowed provider set. A provider that is not configured or not allowed returns
`403 provider_forbidden`. A configured, allowed provider that cannot be resolved for inference
returns `503 backend_unavailable`. The service selects the upstream address from its configuration
and accepts only supported model operations. Caller authorization, cookies, and hop-by-hop headers
never become upstream authentication. The service cannot execute workspace tools.

Provider descriptions contain protocol, authentication method, non-secret routing and model
metadata, and sanitized authentication status when known. They contain no API keys, OAuth tokens,
or server filesystem paths. An unknown upstream authentication status does not block provider
selection. A reported authentication failure does. The service authenticates each upstream request.
Workers keep provider request shaping and native history.

HTTP backends publish per-model protocol, effective output limit, reasoning options, prices when
known, and native request adaptation. Workers apply the effective output limit when building native
requests. A model explicitly rejected by the backend's resolver is omitted without removing other
models from the catalog. A backend must explicitly provide `IProviderNativeHttpRouter` to be served.
The worker selects a native protocol adapter from the model catalog and contacts only the service.
It does not load the backend or receive the upstream endpoint, authentication headers, or backend
settings. OpenRouter publishes only schema-defined supplier preferences for request shaping.

The service resolves the model and operation again from its authorized provider instance. An HTTP
backend maps the model to a standard Anthropic Messages, OpenAI Responses, or Chat Completions
request with a service-resolved HTTP(S) target and authentication. It accepts only the matching
POST inference operation, with a bounded UTF-8 JSON body and no query or compression. The request
context and body must identify the same model. The service does not rewrite that model or translate
the body. Native provider operations retain their own authorization and wire behavior. Backend
catalog refresh does not require preparing inference credentials.

Thread, root thread, Turn, and request-kind correlation remain explicit. The request context also carries
the service tier selected in the final native request options, so billing does not infer it from a
thread preference or inspect compressed request bodies. Cache routing identities are scoped by the
stable caller identity.

Cancellation closes the upstream request. OAuth recovery belongs to the service; model and
tool-loop retry remain in the runtime. An upstream response is not replayed after streaming starts.
Native failures retain their status, headers, and body. Service failures have stable codes and are
translated by the remote transport into DotCraft failures. A service refuses a caller that has spent
its allowance with `429 usage_limit_reached` and a message saying when it returns. That failure is
terminal: the runtime shows the message and does not retry. A failed service request never moves to
a local provider.

### Upstream Responses streaming

The worker sends the complete native request over HTTP and receives SSE. The service prefers
a persistent WebSocket for streaming `POST /responses` on the official ChatGPT OAuth and
OpenAI API-key endpoints. Non-streaming calls, other operations, custom endpoints and backend
routes use HTTP.

ChatGPT uses the [subscription transport](openai-subscription-auth.md), including its handshake,
subagent identity, Lite marker and per-Turn state. The service builds frames from the unencoded
worker request without remapping history, instructions or tools. HTTP fallback uses the original
encoded body, including when a request without a declared length exceeds the inspection limit.
The service keeps WebSocket turn state on the authenticated route instead of returning it to the
worker. Only the same caller, provider, credential, thread and Turn can reuse that state, whether
metadata arrives before or after streaming starts.

For `wss://api.openai.com/v1/responses`, a `response.create` frame omits HTTP streaming and
background flags and subscription-only metadata. The service uses one active response per
connection. Cancellation closes the public API socket rather than sending a subscription interrupt.

Connections and HTTP fallback are isolated by authenticated caller, provider, credential and
conversation. Only an exact extension of the last completed request and output on the same
connection can send just the new input with `previous_response_id`. Otherwise the service sends
full input. An unsupported upgrade puts that route on HTTP for 30 minutes. Accounting,
authorization and cancellation apply to the whole worker request, not to each transport attempt.

## Hosting and authentication

`DotCraft.Agents.Remote` supplies the client through Harness. `DotCraft.ModelService` supplies
registration and HTTP endpoints for an embedding ASP.NET host or the official `dotcraft
model-service` host. Neither service registration nor endpoint mapping creates a Session runtime.
The official host uses its own state directory. An embedded host supplies caller authorization,
provider resolution, credential storage, and usage recording. Hosts can register HTTP backends
directly, including [OpenRouter](openrouter.md), without enabling plugins. An embedded host carries
the stopping signal of the resolved backend generation for the complete HTTP request.

An embedding host resolves each inference request against its configured providers and caller
grants, independently of its catalog of available providers.

A host may opt into the shared [trusted .NET plugin runtime](dotnet-extensions.md) without starting
an Agent Session. It uses installed bundles, the same manifest and contribution contracts, and
explicit discovery and trust inputs. The official service scopes plugin enablement, trust, settings,
data, and credentials to its own state rather than inheriting the operator's workspace. Embedded
hosts bind those inputs and the provider credential store to their own authority and
provider-instance scope. Candidate plugins and dependencies must pass the host's admission policy
before activation. Trust grants apply to accepted contents, not just a plugin name. An embedded
host may omit the plugin ID allow-list (or pass `null`) to discover all bundles under its
configured plugin roots, while an empty list discovers none. Discovery still requires content
trust before activation.

The standalone CLI discovers installed bundles beneath `<state>/plugins`. Only IDs explicitly supplied with
`--plugin <id>` can activate, including dependencies. `plugin trust <id>` grants trust to the accepted
fingerprint. `plugin revoke <id>` removes all persisted grants for that plugin from the state-scoped
trust authority in one operation, even if its installed bundle has changed or is missing. Trust
administration does not require inference-ready provider configuration. The CLI validates provider
readiness for `serve` and `check`. Provider-specific authentication uses that same state scope, and
changes to file-backed provider credentials take effect without restarting the service.

The service registers admitted plugins' contributions through the shared runtime and composes only
model backend and provider Usage consumers. It does not compose tool execution, tool projection, or
plugin authoring. This limits what the host uses, not what admitted plugin code can execute.
Provider-instance login, logout, status, and
account Usage are management operations, separate from per-request inference accounting. A backend
supplies its own account Usage reader. A Usage contribution can supply it for an authorized native
API-key provider. Worker inference credentials never grant management access. Revocation prevents
new calls and stops work owned by the active plugin generation. Hosts can restart to apply package
or settings changes, or reconcile installed bundle mutations explicitly through the plugin runtime
coordinator. Custom chat clients without native HTTP routes are outside the remote inference
boundary.

OpenAI authorization, exchange, refresh, and revocation have one implementation in DotCraft.
File storage and host-owned encrypted storage implement the same token-store contract. A credential
has one refresh owner per service instance. Login, logout, and refresh coordinate state updates;
new refresh tokens are persisted before being used by subsequent requests. Permanent authentication
failures require a new login. Browser interaction remains the responsibility of the calling host.

Service usage is extracted from upstream responses by provider-owned readers. Hosts receive
normalized token counts and nullable decimal USD `CostUsd` with caller and request correlation.
The service uses an upstream-reported amount, including zero, when present. Without one,
Anthropic fallback requests follow [iteration accounting](model-runtime.md) and leave cost
unknown. Other requests use the built-in model catalog and the shared per-request estimator.
Cache read and write rates fall back to the input rate, and unknown prices remain unspecified. OpenAI Responses applies the service-tier
rules in [Model options](../features/model-options.md), using the response tier before the requested
tier and preserving the Codex `default` echo exception. This adjustment follows the actual
`responses` or `responses/compact` operation, not the provider's default protocol. Other operations
receive no inferred Fast multiplier. This price is per HTTP model call, not a Session Turn total.

Usage-recording or cost-estimation failures do not fail model responses. Request bodies and
credentials are not included in these records. Usage reading never alters the forwarded response.

## Deployment

The official Compose model service is independently deployable and may serve multiple Stacks.
Each Stack has a separate inference credential. Only the model service and its login helper mount
the upstream credential directory. Worker containers retain their own workspace and user state.
The service's providers are managed on the service. Worker clients can select their models and read
their status, but cannot change them or start or revoke upstream authentication.

## DeepSeek search

Provider catalogs optionally advertise `webSearchBackend: "deepseek"` for official DeepSeek API-key providers; its absence disables remote DeepSeek search. This metadata contains no credentials and is carried through the worker's effective provider metadata and AppServer provider list.

`POST tools/search` uses the provider HTTP transport, caller authorization, correlation context, timeout, cancellation, and observers. The service accepts it only for a configured official DeepSeek provider, independently of whether its model protocol is OpenAI or Anthropic. It maps the logical operation to `https://api.deepseek.com/v1/tools/search` and injects the provider's API key using Bearer authentication. Client authorization and Anthropic model authentication headers are never forwarded as search credentials. Search does not require a model, does not execute workspace tools, and never falls back to worker credentials. Other providers cannot use this operation.

## Anthropic upstream contract

Anthropic requests use API version `2026-10-21` and `Authorization: Bearer` authentication, including model catalog requests. The service discards worker credentials and injects its configured upstream credential; remote SDK placeholder credentials never reach the upstream.
