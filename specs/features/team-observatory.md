# Team Observatory

| Field | Value |
|---|---|
| Version | 0.27.0 |
| Status | Living |
| Date | 2026-12-30 |

The team observatory is a self-hosted service that collects the [telemetry](../architecture/telemetry.md)
of every DotCraft runtime on a team and shows it in one place: usage and cost by person and model,
why model calls fail, each Turn with its spans and events, how tools and plugins are used, and the
recorded content of a conversation. It reads only what the telemetry contract exports, so it needs
no change to the runtime and no DotCraft code of its own beyond its query service.

The local Dashboard answers what one workspace runtime did. The observatory answers what a team's
runtimes are doing across people and machines, over a retention window.

## Components

| Component | Role |
|---|---|
| OpenTelemetry Collector | Receives OTLP over HTTP and gRPC, routes log records by event, and writes every signal to ClickHouse |
| ClickHouse | Stores all signals in the Collector ClickHouse exporter's standard tables |
| Query service | Read-only HTTP API over ClickHouse; serves the UI |
| UI | Single-page application built from the Desktop renderer's own components, styles, and tokens |

The three services run as one compose stack (`docker/observatory`). Only the query service port
and the OTLP ports are published. ClickHouse is reachable only on the stack's internal network.

## Storage

Tables and their schema are created by the Collector's ClickHouse exporter, not by the
observatory. The observatory never writes to them.

| Table | Holds | Default retention |
|---|---|---|
| `otel_logs` | Every event record except the content events below | 365 days |
| `otel_logs_content` | `dotcraft.user_prompt`, `dotcraft.tool_result`, `dotcraft.agent_response` | 30 days |
| `otel_traces` | Turn, model call, and tool call spans | 90 days |
| `otel_metrics_*` | The metric catalog | 365 days |

The content events are routed to their own table on `event.name`, so content can be kept for less
time than metadata. A content event whose sender did not admit its content is still routed there,
carrying `[REDACTED]`. Retention is a table TTL set when the exporter creates the table.

## Derivations

Each view reads the record that answers it exactly, rather than aggregating metrics:

| View | Source |
|---|---|
| Usage and cost | `dotcraft.api_request` records: one per model call, carrying its tokens and known cost |
| Model reliability | `dotcraft.api_request` records: failures with their status code and error, and duration percentiles of successful calls |
| Activity | `dotcraft.turn_completed` records: Turns per person |
| Turn list | `dotcraft.turn_completed` records, joined on `gen_ai.conversation.id` and `dotcraft.turn.id` to the `prompt` of `dotcraft.user_prompt` |
| Turn detail | All spans sharing the Turn span's trace id, with the log records of both log tables that carry that trace id |
| Tools | `execute_tool` spans: count, failures, and duration percentiles per `gen_ai.tool.name` and `dotcraft.tool.source`, joined on `gen_ai.conversation.id` and call id to `dotcraft.tool_decision` |
| Plugins | `dotcraft.skill_invocation` and `dotcraft.hook_execution` records by plugin id, and `execute_tool` spans whose source is `plugin:<id>` |
| Conversation | `otel_logs_content` records with one `gen_ai.conversation.id`, in time order |

Tool reliability uses spans because `dotcraft.tool_result` records sit in the content table and
leave with its shorter retention. People are told apart by the `user.name` resource attribute.

A failure is something that went wrong, not something a person stopped or refused:

- A model call that ended with a cancellation error was stopped, so it is not a failed call.
- A tool call whose `error.type` is `tool_approval_rejected` or `tool_cancelled` is not a failed call.
  Denied calls are counted on their own.
- A hook run failed when its status is `failed` or `timed_out`. `blocked` is a hook doing its job.

A model call's purpose is its `request_kind`, except that a SubAgent's `turn` calls count as
`subagent`. Approvals count the calls a person was asked about, which are decisions with source
`user`, and denials count decisions from any source.

A plugin's MCP tools are recorded under the server, `mcp:<server>`, so they appear among tools but
are not credited to the plugin.

Cost follows the telemetry contract: a call without a known cost adds nothing, so a total is a
lower bound. Every cost total states how many calls in it had no price.

## Query API

All endpoints are `GET` and read-only. List and aggregate endpoints take `from` and `to` (ISO 8601;
default the last seven days), and optional `user` and `model`.

| Endpoint | Returns |
|---|---|
| `/api/facets` | The people and models seen in the range |
| `/api/usage` | One row per bucket, person, model, channel, and purpose: calls, failed calls, token counts, known cost, unpriced calls |
| `/api/activity` | One row per bucket and person: Turns |
| `/api/models` | Per model: calls, failures, p50 and p95 duration of successful calls, distinct people |
| `/api/model-failures` | One row per bucket, model, person, status code, and error: failures |
| `/api/turns` | Turns, newest first; 50 per page; also `status` and `before` (the `endedAt` of the previous page's last Turn) |
| `/api/turns/{traceId}` | The spans and events of one Turn; `404` when it is not stored |
| `/api/tools` | Per tool and source: calls, failures, p50 and p95 duration, distinct people, calls a person was asked about, denied calls |
| `/api/plugins` | Per plugin: distinct people, last use, and each skill, tool, and hook event with its uses and failures. Skills and hooks outside any plugin share one entry with an empty plugin id |
| `/api/conversations/{id}/content` | The content events of one conversation, in time order |

Bucketed endpoints also take `bucket` (`day`, the default, or `hour`) and `timeZone` (an IANA name,
default `UTC`). A bucket is a local time in that zone: `2026-12-30`, or `2026-12-30T14:00`.

Request values reach ClickHouse only as query parameters, never in SQL text, and every query runs
with ClickHouse `readonly=2`.

## Pages

| Page | Shows |
|---|---|
| Overview | Cost, tokens, cached input, active members, Turns, and the failure rate of model calls, each with its trend and its change from the same span one range earlier, and the latest failed Turns |
| Usage | Cost, tokens, or calls over time, grouped by model, member, purpose, source, or token type, with totals by member and by model |
| Reliability | Failed model calls over time by reason, failure rate and latency by model, and the status codes behind the failures |
| Turns | Every Turn, newest first. A Turn opens on its timeline, with the arguments, output, and attributes of a chosen step beside it |
| Tools | Calls, failure rate, latency, approvals, and denials for each tool |
| Plugins | Skill loads, tool calls, and hook runs for each plugin, and the skills and hooks that belong to no plugin |

The range, person, and model filters live in the page address and apply to every page, so a filtered
view can be shared as a link. A range of one day is shown by hour. The UI follows the browser's
language, English or Chinese, and its light or dark preference.

A failed refresh keeps the last loaded data on screen and says so.

## Content and access

The service has no authentication. It is meant for an internal network, like the Dashboard's
default. Whether content exists is decided by each sender's content settings. Access control, when
added, belongs to the query API, which is the only reader of ClickHouse.
