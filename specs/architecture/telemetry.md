# DotCraft Telemetry

| Field | Value |
|---|---|
| Version | 0.17.2 |
| Status | Living |
| Date | 2026-12-08 |

This specification owns what a DotCraft workspace runtime reports through OpenTelemetry: the spans
and metrics the runtime emits, the log events the telemetry package adds, the attributes they carry,
which content may leave the machine, how export is configured, and the delivery guarantee. An
organization that runs DotCraft across a team needs one place to see how its agents are used, what
they cost, and where tools and skills fail, so that prompts, tools, and skills can be tuned from
evidence. Export uses the OpenTelemetry Protocol (OTLP), so the destination is any collector the
organization operates and DotCraft holds no vendor-specific exporter. Export is off until an
exporter is configured, records carry metadata unless the configuration opts into content, and only
the user's own [configuration](configuration.md) decides where records go.

## Layers

Telemetry has two layers, so that instrumentation and export can be adopted separately:

| Layer | Owner | Holds |
|---|---|---|
| Instrumentation | The workspace runtime | Spans on the `DotCraft` activity source and instruments on the `DotCraft` meter, emitted with the standard .NET diagnostics APIs |
| Export | The `DotCraft.Telemetry` package | The `Telemetry` configuration, the log events, the resource attributes, and the OTLP exporters |

Every process that runs a workspace runtime emits the spans and metrics, and with nothing subscribed
they cost almost nothing. Anything in the process observes them with the standard .NET listeners or
its own OpenTelemetry pipeline, including a .NET plugin and a host that embeds the runtime.

The AppServer loads the telemetry package when an exporter is configured. `dotcraft exec` runs its
Turns on an AppServer, so they are exported like any other. An embedding host loads the package
through its registration entry point ([NuGet packages](../sdk/nuget-packages.md)), and its
configuration descriptors must include the `Telemetry` section for the user-layer rule and live
content settings to apply. Hub, the remote model service, and clients export nothing. No process
relays another process's telemetry.

Telemetry is independent of the local trace store. `Tracing.Enabled` controls what the runtime keeps
for its own Dashboard and diagnostics, and `Telemetry` controls what leaves the machine. Neither
setting changes the other.

## Signals

| Signal | Source | Holds | Content |
|---|---|---|---|
| Traces | The runtime | A span per Turn, model call, and tool call | Never |
| Metrics | The runtime | Counters and histograms with bounded attribute values | Never |
| Logs | The telemetry package | One structured log record per event in the event catalog | Metadata, plus content the content settings admit |

Content appears only in log records. A span or metric never carries prompt text, response text,
system instructions, tool definitions, tool arguments, or tool output, whatever the content settings
or the `OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT` environment variable say. Organizations
often route traces and metrics to broader audiences than logs, and a model call's span would
otherwise repeat the whole conversation on every request.

Spans and metrics follow version 0.1.0 of the OpenTelemetry semantic conventions for generative AI
where those define an operation or attribute, so collectors and dashboards built for them read
DotCraft without mapping. Attributes and metrics the conventions do not define use the `dotcraft.`
prefix.

## Common attributes

Spans and log records carry the attributes of the thread and Turn they describe, when known:

| Attribute | Value |
|---|---|
| `gen_ai.conversation.id` | The thread |
| `dotcraft.turn.id` | The current Turn |
| `dotcraft.agent.type` | `main` for a root thread, `subagent` for a SubAgent thread |
| `dotcraft.parent_thread.id` | For a SubAgent thread, the thread that started it |
| `dotcraft.channel` | The thread's origin channel, such as `dotcraft-desktop` or `cli` |
| `gen_ai.provider.name` | The provider id of the thread's current model |
| `gen_ai.request.model` | The model id |
| `dotcraft.reasoning.effort` | The resolved reasoning effort, omitted when reasoning is off |

Metrics carry only the attributes the metric catalog lists for them, never a thread, Turn, or
parent thread id. Those ids would give every series a new label value, and a log query answers
per-thread questions without that cost.

## Spans

| Span | Name | Covers | Attributes beyond the common ones |
|---|---|---|---|
| Turn | `invoke_agent`, or `invoke_agent {role}` for a SubAgent with a named role | A Turn from start to terminal state | `gen_ai.operation.name` `invoke_agent`, `gen_ai.agent.name`, `gen_ai.agent.invocation.root`, `dotcraft.turn.status`, the Turn's token totals as `gen_ai.usage.*`, `dotcraft.cost_usd` when known |
| Model call | `chat {model}` | One model call, as a child of the Turn span when a Turn made it | `gen_ai.operation.name` `chat`, the request, response, and usage attributes the conventions define, `dotcraft.request_kind` |
| Tool call | `execute_tool {tool}` | One tool call, as a child of the Turn span | `gen_ai.operation.name` `execute_tool`, `gen_ai.tool.name`, `gen_ai.tool.call.id`, `gen_ai.tool.type` `function`, `dotcraft.tool.source` |

`gen_ai.agent.name` is the SubAgent's role and is omitted for a main thread and for the `default`
role, because the conventions reserve it for a name the application gives the agent.
`gen_ai.agent.invocation.root` is `true` on a main thread's Turn and omitted on a SubAgent's. A failed
span has status `Error` and `error.type`. `dotcraft.request_kind` and `dotcraft.tool.source`
take the values of `request_kind` and `tool_source` in the event catalog. A tool call is any dispatch
of a registered tool, including one rejected before it runs. A call to an unknown tool name produces
no tool span, metric, or record, so a model's invented names never become label values.

## Metric catalog

The model-call and Turn metrics are the conventions' metrics. Each model-call metric carries
`gen_ai.operation.name` `chat`, `gen_ai.provider.name`, `gen_ai.request.model`,
`gen_ai.response.model` when the response named one, and `error.type` when the call failed:

| Metric | Kind | Unit | Recorded | Further attributes |
|---|---|---|---|---|
| `gen_ai.client.inference.duration` | Histogram | s | Every model call | |
| `gen_ai.client.inference.operation.input_tokens` | Histogram | `{token}` | Every model call, `0` when the provider reported no usage | |
| `gen_ai.client.inference.operation.output_tokens` | Histogram | `{token}` | Every model call, `0` when the provider reported no usage | |
| `gen_ai.client.inference.usage.input_tokens` | Counter | `{token}` | A positive count | `gen_ai.token.modality` |
| `gen_ai.client.inference.usage.output_tokens` | Counter | `{token}` | A positive count | `gen_ai.token.modality` |
| `gen_ai.client.inference.usage.cache_read.input_tokens` | Counter | `{token}` | A positive count | `gen_ai.token.modality` |
| `gen_ai.client.inference.usage.cache_write.input_tokens` | Counter | `{token}` | A positive count | `gen_ai.token.modality` |
| `gen_ai.client.inference.usage.reasoning.output_tokens` | Counter | `{token}` | A positive count | |
| `gen_ai.invoke_agent.duration` | Histogram | s | Every Turn that reaches a terminal state | `gen_ai.operation.name` `invoke_agent`, `gen_ai.agent.name`, `gen_ai.agent.invocation.root`, `error.type` on failure, and the attributes of `dotcraft.turn.count` |

The usage counters are the totals to sum, and the per-call histograms are for
percentiles only. Cache-read and cache-write tokens are part of the input count, and reasoning tokens
are part of the output count. Providers do not report usage by modality, so `gen_ai.token.modality`
is `unknown`. The histograms use the bucket boundaries the conventions recommend.

DotCraft adds what the conventions do not cover:

| Metric | Kind | Unit | Attributes |
|---|---|---|---|
| `dotcraft.thread.count` | Counter | `{thread}` | `dotcraft.agent.type`, `dotcraft.channel` |
| `dotcraft.turn.count` | Counter | `{turn}` | `dotcraft.turn.status`, `dotcraft.agent.type`, `gen_ai.request.model` |
| `dotcraft.cost.usage` | Counter | USD | `gen_ai.provider.name`, `gen_ai.request.model` |
| `dotcraft.tool.call.count` | Counter | `{call}` | `gen_ai.tool.name`, `dotcraft.tool.source`, `dotcraft.success` |
| `dotcraft.tool.call.duration` | Histogram | s | `gen_ai.tool.name`, `dotcraft.tool.source`, `dotcraft.success` |
| `dotcraft.skill.invocation.count` | Counter | `{invocation}` | `dotcraft.skill.name`, `dotcraft.skill.source`, `dotcraft.invocation_type` |

`dotcraft.cost.usage` adds only known costs, so its total is a lower bound when
some calls have no price.

## Event catalog

Each event is a log record whose `event.name` is listed below, carrying the common attributes. Fields
marked as content follow the content settings.

| Event | Emitted when | Fields |
|---|---|---|
| `dotcraft.thread_started` | A thread is created or forked | `fork` (`true` for a fork) |
| `dotcraft.user_prompt` | A user prompt or steering input is admitted into a Turn | `prompt_length`, `text_input_count`, `image_input_count`, content `prompt` |
| `dotcraft.system_prompt` | A thread's first model call, and each later call whose system prompt or tool set differs from the thread's previous call | `system_prompt_hash`, `system_prompt_length`, `tool_schema_hash`, `tool_count` |
| `dotcraft.api_request` | A model call ends, including refused and interrupted calls | `request_kind`, `success`, `status_code` when the provider returned an HTTP error, `duration_ms`, `input_tokens`, `output_tokens`, `cached_input_tokens`, `cache_write_input_tokens`, `reasoning_output_tokens`, `cost_usd`, `error` |
| `dotcraft.tool_decision` | A tool call that requires approval is approved or denied by a person (`user`), approved by configuration such as an auto-approve policy or a remembered approval (`config`), or denied by a `PermissionRequest` hook (`hook`) | `tool_name`, `call_id`, `decision` (`approved` or `denied`), `source` (`user`, `config`, or `hook`) |
| `dotcraft.tool_result` | A tool call ends | `tool_name`, `tool_source`, `call_id`, `success`, `duration_ms`, `result_size_bytes`, `error`, content `tool_arguments`, content `tool_output` |
| `dotcraft.skill_invocation` | A Turn loads a skill | `skill.name`, `skill.source`, `skill.plugin_id`, `invocation_type` (`explicit` or `implicit`) |
| `dotcraft.hook_execution` | A lifecycle hook run ends | `hook_event`, `hook_source`, `hook.plugin_id`, `status`, `duration_ms`, `exit_code` |
| `dotcraft.agent_response` | A main or SubAgent thread completes its final assistant message of a Turn | `item.id`, `response_length`, `response_truncated`, content `response` |
| `dotcraft.turn_completed` | A Turn reaches a terminal state | `status`, `duration_ms`, the Turn's token totals as in `dotcraft.api_request`, `cost_usd`, `tool_call_count` |

A model call is one request from the runtime's model pipeline to the provider. Retries inside a
provider client are part of that call. `request_kind` is `turn` for a sampling step of a Turn,
`compaction` for a context compaction or other maintenance call, and `cache_warm` for a prompt cache
warm-up. A SubAgent's calls are told apart by `dotcraft.agent.type`, not by kind. `cost_usd` is the
cost the remote model service or the built-in price catalog reports, omitted when unknown, so an
unknown cost stays distinguishable from a known zero.

`tool_source` is `builtin`, `mcp:<server>`, `plugin:<id>`, or `client`. `skill.source` is the skill
loader's source, and `skill.plugin_id` names the plugin when a plugin contributed the skill. A skill
invocation loads the skill body on demand. It is `explicit` when an admitted input in the current
Turn references that skill and `implicit` otherwise. A reference alone and always-active prompt
context are not invocations.

`dotcraft.system_prompt` lets an evaluation group Turns by the exact instructions and tool surface
they ran with. It carries hashes, never the prompt text, because the text is already in the
thread's own history and repeating it per call would multiply the volume of the most sensitive
content.

`dotcraft.agent_response` covers the final assistant message only. Intermediate commentary,
streaming deltas, internal helper threads, and history replays emit nothing.

## Resource attributes

Records the telemetry package exports carry these resource attributes:

| Attribute | Value |
|---|---|
| `service.name` | `dotcraft` |
| `service.version` | The DotCraft version |
| `deployment.environment.name` | `Telemetry.Environment` |
| `user.name` | The operating-system account the process runs as |
| `host.name` | The machine name |
| Each `Telemetry.ResourceAttributes` entry | Its configured value |

`user.name` and `host.name` let an organization tell its developers and machines apart with no
setup, because a collector sees only what each record says. Resource attributes from the standard
`OTEL_RESOURCE_ATTRIBUTES` environment variable apply as well and override these two, so a team that
identifies people by email or employee number adds its own key the same way. A
`Telemetry.ResourceAttributes` entry wins over an environment entry or a built-in attribute with the
same key. A host that exports through its own pipeline sets its own resource.

## Content settings

Content fields are replaced by the literal `[REDACTED]` unless their setting admits them:

| Setting | Admits | Default |
|---|---|---|
| `Telemetry.LogUserPrompts` | `prompt` on `dotcraft.user_prompt` | `false` |
| `Telemetry.LogToolDetails` | `tool_arguments` and `tool_output` on `dotcraft.tool_result` | `false` |
| `Telemetry.LogAgentResponses` | `response` on `dotcraft.agent_response` | `false` |

An admitted `tool_output` is a preview cut to `Telemetry.ToolResult.MaxBytes` UTF-8 bytes, 2048 by
default, at a character boundary and followed by a truncation notice. An admitted `response` is cut
to 65,536 UTF-8 bytes at a character boundary, and `response_truncated` says whether it was.
Length fields always report the original size, so a redacted or truncated record still says how
much there was.

No record carries a credential: provider keys, OAuth tokens, configuration values the configuration
service treats as sensitive, and the exporter headers are never exported. Content fields carry user
and tool text as written, and an organization that admits them takes responsibility for what that
text contains.

## Configuration

The telemetry package is configured by the `Telemetry` section:

| Key path | Type | Default | Meaning |
|---|---|---|---|
| `Telemetry.Exporter` | exporter | `none` | Destination for log records |
| `Telemetry.TraceExporter` | exporter | `none` | Destination for spans |
| `Telemetry.MetricsExporter` | exporter | `none` | Destination for metrics |
| `Telemetry.Environment` | string | `dev` | `deployment.environment.name` |
| `Telemetry.ResourceAttributes` | object of strings | empty | Extra resource attributes |
| `Telemetry.LogUserPrompts` | boolean | `false` | See content settings |
| `Telemetry.LogToolDetails` | boolean | `false` | See content settings |
| `Telemetry.LogAgentResponses` | boolean | `false` | See content settings |
| `Telemetry.ToolResult.MaxBytes` | integer, at least 1 | `2048` | Tool output preview limit |

An exporter is the string `none` or an object:

| Field | Meaning |
|---|---|
| `Kind` | `otlpHttp` (HTTP with protobuf) or `otlpGrpc` |
| `Endpoint` | An absolute HTTP or HTTPS URL. For `otlpHttp`, the full URL of this signal, such as `https://collector.example/v1/logs`. For `otlpGrpc`, the collector address |
| `Headers` | Headers sent with every export, such as a collector token, as comma-separated `name=value` pairs. Sensitive. |

Settings from the standard `OTEL_EXPORTER_OTLP_*` environment variables do not change an exporter's
destination, headers, or transport, so the configuration alone decides where records go.

The trace and metrics exporters subscribe to the `DotCraft` source and meter only. Metrics use delta
temporality unless the standard `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE` environment
variable selects `cumulative` or `lowmemory`, for collectors that require it.

`Telemetry` is a user-only section ([Configuration](configuration.md)): a workspace configuration
file comes with the repository, and a repository must not decide where a user's prompts and tool
output are sent.

The content settings and `Telemetry.ToolResult.MaxBytes` apply to records emitted after the change.
Every other `Telemetry` field takes effect when the process restarts.

## Delivery

Export is best effort. Records are batched in memory and sent in the background. A collector that
is unreachable, slow, or rejecting costs dropped records, never a delayed or failed Turn, and DotCraft
keeps no on-disk queue and makes no exactly-once promise. On runtime shutdown the process flushes
pending batches for a bounded time and drops what remains. The AppServer that runs a `dotcraft exec`
Turn outlives exec, so exec's exit flushes nothing.

Telemetry is for aggregates and investigation. A complete, ordered copy of a thread for replay and
evaluation is not a telemetry record, and nothing in this specification guarantees one.
