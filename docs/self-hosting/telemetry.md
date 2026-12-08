# Team telemetry

Team telemetry sends every developer's DotCraft usage to an OpenTelemetry collector your organization runs. You see in one place how the agents are used, what they cost, and which tools, skills, and hooks fail, so you can tune prompts, tools, and skills from evidence instead of anecdotes.

DotCraft exports through the OpenTelemetry Protocol (OTLP), so the destination can be any OTLP collector or backend you already operate. Nothing is sent until an exporter is configured.

## What gets sent

| Signal | Holds | Content |
|---|---|---|
| Logs | One event per prompt, model call, tool call, approval, skill load, hook run, final response, and finished Turn | Metadata by default. Prompts, tool details, and responses only when you turn them on |
| Traces | A span per Turn, with a child span for each model call and tool call | Never |
| Metrics | Counts, durations, token usage, and cost by model, tool, and skill | Never |

Records carry the chat they belong to, the model and provider, token counts, and cost when the price is known.

## Turn it on

### 1. Point DotCraft at your collector

Add a `Telemetry` section to each developer's personal configuration file, `~/.craft/config.json`. Configure one exporter per signal you want to collect:

```json
{
  "Telemetry": {
    "Environment": "prod",
    "Exporter": {
      "Kind": "otlpHttp",
      "Endpoint": "https://otel.example.com/v1/logs",
      "Headers": "Authorization=Bearer ${OTEL_TOKEN}"
    },
    "TraceExporter": {
      "Kind": "otlpHttp",
      "Endpoint": "https://otel.example.com/v1/traces",
      "Headers": "Authorization=Bearer ${OTEL_TOKEN}"
    },
    "MetricsExporter": {
      "Kind": "otlpHttp",
      "Endpoint": "https://otel.example.com/v1/metrics",
      "Headers": "Authorization=Bearer ${OTEL_TOKEN}"
    }
  }
}
```

With `otlpHttp`, each `Endpoint` is the full URL of that signal on the collector. With `otlpGrpc`, use the collector's gRPC address, such as `http://otel.example.com:4317`, for all three. Every field is listed in [Telemetry settings](../configuration/services#telemetry).

DotCraft reads `Telemetry` only from the personal file. A repository's `.craft/config.json` cannot send a developer's data anywhere.

### 2. Restart DotCraft

Exporters, `Environment`, and `ResourceAttributes` apply when the AppServer restarts. Restart Desktop, or the AppServer that `dotcraft exec` connects to.

### 3. Check the collector

Send a message in any chat. Log records and spans with `service.name` set to `dotcraft` arrive at the collector within a few seconds, and metrics within about a minute.

## Tell developers apart

Every record carries the operating-system account as `user.name` and the machine name as `host.name`. To identify people another way, such as by email, add your own attributes:

```json
{
  "Telemetry": {
    "ResourceAttributes": {
      "user.email": "dev@example.com",
      "team": "platform"
    }
  }
}
```

The standard `OTEL_RESOURCE_ATTRIBUTES` environment variable works too, and overrides `user.name` and `host.name`. An entry in `ResourceAttributes` wins over both.

## Include prompts and tool output

By default, prompt text, tool arguments and output, and the agent's final responses are replaced with `[REDACTED]`. Length fields still report how much text there was. Turn content on only when your collector's access controls fit what developers type and what tools return:

| Setting | Adds to log events |
|---|---|
| `LogUserPrompts` | The text of each prompt |
| `LogToolDetails` | Tool arguments, and tool output up to `ToolResult.MaxBytes` (2048 bytes by default) |
| `LogAgentResponses` | The final response of each Turn, up to 64 KiB |

These settings do not require a restart. Content goes to log events only; spans and metrics never carry it.

## Build dashboards

Log events are named by their `event.name` attribute:

| Event | Answers |
|---|---|
| `dotcraft.user_prompt` | How often people ask, and with how many images |
| `dotcraft.api_request` | Model latency, failures, tokens, and cost per call |
| `dotcraft.tool_result` | Which tools fail or run slowly |
| `dotcraft.tool_decision` | Which tools people approve or deny |
| `dotcraft.skill_invocation` | Which skills load, by explicit request or on the agent's own initiative |
| `dotcraft.hook_execution` | Which hooks fail or run slowly |
| `dotcraft.turn_completed` | Turn outcome, duration, tokens, and cost |
| `dotcraft.system_prompt` | Which instruction and tool set a Turn ran with, as hashes |

Spans and the `gen_ai.*` metrics follow version 0.1.0 of the OpenTelemetry semantic conventions for generative AI, so dashboards built for those conventions work as they are. Token usage, including cached and reasoning tokens, is in the `gen_ai.client.inference.usage.*` counters. DotCraft adds `dotcraft.*` metrics for threads, Turns, tools, skills, and cost.

Metrics use delta temporality. If your backend needs cumulative metrics, set `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE` to `cumulative`.

## Related docs

- [Team Observatory](./observatory) — host a page that shows the whole team's usage, Turns, and tools
- [Observability](./observability) — inspect one machine's chats in the local Dashboard
- [Settings lifecycle](../configuration/settings-lifecycle) — which changes need a restart
