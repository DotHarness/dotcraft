# Team Observatory

| Field | Value |
|---|---|
| Version | 0.17.2 |
| Status | Living |
| Date | 2026-12-08 |

The team observatory is a self-hosted service that collects the [telemetry](../architecture/telemetry.md)
of every DotCraft runtime on a team and shows it in one place: usage and cost by person and model,
each Turn with its spans and events, tool and skill reliability, and the recorded content of a
conversation. It reads only what the telemetry contract exports, so it needs no change to the
runtime and no DotCraft code of its own beyond its query service.

The local Dashboard answers what one workspace runtime did. The observatory answers what a team's
runtimes are doing across people and machines, over a retention window.

## Components

| Component | Role |
|---|---|
| OpenTelemetry Collector | Receives OTLP over HTTP and gRPC, routes log records by event, and writes every signal to ClickHouse |
| ClickHouse | Stores all signals in the Collector ClickHouse exporter's standard tables |
| Query service | Read-only HTTP API over ClickHouse; serves the UI |
| UI | Single-page application built on the Desktop design tokens |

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
| Turn list | `dotcraft.turn_completed` records, joined on `gen_ai.conversation.id` and `dotcraft.turn.id` to the `prompt` of `dotcraft.user_prompt` |
| Turn detail | All spans sharing the Turn span's trace id, with the log records of both log tables that carry that trace id |
| Tool reliability | `execute_tool` spans: count, `Error` status, and duration percentiles per `gen_ai.tool.name` and `dotcraft.tool.source` |
| Skill use | `dotcraft.skill_invocation` records |
| Conversation | `otel_logs_content` records with one `gen_ai.conversation.id`, in time order |

Tool reliability uses spans because `dotcraft.tool_result` records sit in the content table and
leave with its shorter retention. People are told apart by the `user.name` resource attribute.

Cost follows the telemetry contract: a call without a known cost adds nothing, so a total is a
lower bound. Every cost total states how many calls in it had no price.

## Query API

All endpoints are `GET` and read-only. List and aggregate endpoints take `from` and `to` (ISO 8601;
default the last seven days), and optional `user` and `model`.

| Endpoint | Returns |
|---|---|
| `/api/facets` | The people and models seen in the range |
| `/api/usage` | One row per day, person, and model: calls, failed calls, token counts, known cost, unpriced calls |
| `/api/turns` | Turns, newest first; 50 per page; also `status` and `before` (the `endedAt` of the previous page's last Turn) |
| `/api/turns/{traceId}` | The spans and events of one Turn; `404` when it is not stored |
| `/api/tools` | Per tool and source: calls, failures, p50 and p95 duration, distinct people |
| `/api/skills` | Per skill and source: invocations, explicit invocations, distinct people |
| `/api/conversations/{id}/content` | The content events of one conversation, in time order |

Request values reach ClickHouse only as query parameters, never in SQL text, and every query runs
with ClickHouse `readonly=2`.

## Content and access

The service has no authentication. It is meant for an internal network, like the Dashboard's
default. Whether content exists is decided by each sender's content settings. Access control, when
added, belongs to the query API, which is the only reader of ClickHouse.
