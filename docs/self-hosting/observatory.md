# Team Observatory

The Team Observatory collects [team telemetry](./telemetry) from every developer's DotCraft and shows it on one internal page: what the team spends by person and model, every Turn with its model and tool calls on a timeline, why model calls fail, how tools and plugins are used, and, when content collection is on, the full text of each chat.

It runs as one Docker Compose stack on a server your team can reach. The local [Dashboard](./observability) still answers what one machine just did. The observatory answers what the whole team is doing over the past weeks.

## Start the observatory

On the server, from a checkout of the DotCraft repository:

```bash
cd docker/observatory
docker compose up -d --build
```

The page opens at `http://<server>:8080`. The stack publishes three ports: `8080` for the page, `4318` for OTLP over HTTP, and `4317` for OTLP over gRPC. Its database is not published.

> [!CAUTION]
> The observatory has no sign-in. Anyone who can reach port `8080` sees everything it holds, including prompts, tool output, and responses when developers send them. Run it only on an internal network.

## Send DotCraft telemetry to it

In each developer's `~/.craft/config.json`, set up the exporters as [Team Telemetry](./telemetry#_1-point-dotcraft-at-your-collector) describes, with these endpoints:

| Exporter | `Endpoint` |
|---|---|
| `Exporter` | `http://<server>:4318/v1/logs` |
| `TraceExporter` | `http://<server>:4318/v1/traces` |
| `MetricsExporter` | `http://<server>:4318/v1/metrics` |

Use `otlpHttp` as the `Kind` of each one. After DotCraft restarts, its Turns appear in the observatory within a few seconds.

To read prompts, tool details, and responses in the observatory, developers also turn on the [content settings](./telemetry#include-prompts-and-tool-output). Without them, every page still works and content shows as not collected.

## What you can see

- **Overview**: the team's cost, tokens, active members, Turns, and failed model calls, each with its trend and its change from the previous period, and the latest failed Turns.
- **Usage**: cost, tokens, or model calls over time, by model, member, purpose, source, or token type. When some calls have no known price, the total says so and is a lower bound.
- **Reliability**: failed model calls by reason, such as rate limits or an unavailable service, and the failure rate and latency of each model.
- **Turns**: every Turn with its person, request, model, status, duration, tool calls, tokens, and cost. Open one to follow its model and tool calls on a timeline, and choose a step to read its arguments and output. From there, open the whole chat to read prompts, tool calls, and replies in order.
- **Tools**: calls, failure rate, latency, approvals, and denials for each tool.
- **Plugins**: skill loads, tool calls, and hook runs for each plugin, how many members use it, and when it was last used. Tools from a plugin's MCP server are listed on the Tools page only.

Filter every page by time range, person, and model. The filters stay in the page address, so you can share a filtered view as a link.

## Change retention and the port

Set these variables in the environment of `docker compose`:

| Variable | Default | Effect |
|---|---|---|
| `OBSERVATORY_CONTENT_TTL` | `720h` | How long prompts, tool details, and responses are kept |
| `OBSERVATORY_TRACES_TTL` | `2160h` | How long Turn timelines and tool statistics are kept |
| `OBSERVATORY_METADATA_TTL` | `8760h` | How long usage, cost, Turn lists, and skill and hook statistics are kept |
| `OBSERVATORY_PORT` | `8080` | The port of the page |

The retention variables take effect when the stack first starts. To change retention later, change it on the table in the database. For example, to keep content for 14 days:

```bash
docker compose exec clickhouse clickhouse-client --user observatory --password observatory \
  -q "ALTER TABLE otel.otel_logs_content MODIFY TTL toDateTime(Timestamp) + INTERVAL 14 DAY"
```

The other tables are `otel_traces` and `otel_logs`, which use the same `Timestamp` column. To change how long Turn timelines are kept, change `otel_traces_trace_id_ts` by the same amount, using its `Start` column, because Turn detail finds its spans through that table:

```bash
docker compose exec clickhouse clickhouse-client --user observatory --password observatory \
  -q "ALTER TABLE otel.otel_traces_trace_id_ts MODIFY TTL toDateTime(Start) + INTERVAL 180 DAY"
```

## Related docs

- [Team Telemetry](./telemetry) — what DotCraft sends and how to choose what content leaves each machine
- [Observability](./observability) — the local Dashboard for one machine
