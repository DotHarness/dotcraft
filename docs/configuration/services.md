# Entry points and services

Switches and listen addresses for ACP, Dashboard, and AppServer, plus operational logging and team telemetry. For AppServer in a running host, read [AppServer mode](../contribute/lifecycle/appserver); channel registration is in [Channels](./channels).

## Entry points

| Field | Description | Default |
|-------|-------------|---------|
| `Acp.Enabled` | Enables ACP mode | `false` |
| `DashBoard.Enabled` | Enables Dashboard | `true` |
| `DashBoard.Host` | Dashboard listen address | `127.0.0.1` |
| `DashBoard.Port` | Dashboard listen port | `8080` |
| `AppServer.Mode` | AppServer transport mode: `Disabled`, `Stdio`, `WebSocket`, or `StdioAndWebSocket` | `Disabled` |
| `AppServer.WebSocket.Host` | WebSocket listen host | `127.0.0.1` |
| `AppServer.WebSocket.Port` | WebSocket listen port | `9100` |
| `AppServer.WebSocket.Token` | Token required by remote WebSocket clients | Empty |

`DashBoard.Host` and `DashBoard.Port` configure standalone Dashboard only.

Standalone Dashboard example:

```json
{
  "DashBoard": {
    "Enabled": true,
    "Host": "127.0.0.1",
    "Port": 8080
  }
}
```

## Logging

DotCraft writes workspace host diagnostics to `<workspace>/.craft/logs` and Hub
diagnostics to `~/.craft/logs`.

| Field | Description | Default |
|---|---|---|
| **`Logging.Enabled`** | Writes operational diagnostics to rolling files | `true` |
| **`Logging.Console`** | Also writes diagnostics to the console. Protocol hosts use stderr so stdout remains protocol-only | `false` |
| **`Logging.MinLevel`** | Minimum level: `Trace`, `Debug`, `Information`, `Warning`, `Error`, or `Critical` | `Information` |
| **`Logging.Directory`** | Log directory relative to the host's `.craft` directory | `logs` |
| **`Logging.RetentionDays`** | Deletes older rolled files at startup; `0` disables cleanup | `7` |
| **`DebugMode`** | Prints untruncated tool arguments in the console | `false` |

```json
{
  "Logging": {
    "Enabled": true,
    "Console": false,
    "MinLevel": "Information",
    "Directory": "logs",
    "RetentionDays": 7
  }
}
```

Operational logs contain timestamps, severity, process ID, category, messages, exceptions, and
active diagnostic scopes. Raw ACP traffic and opt-in session stream debug records use separate
files because they can contain sensitive or high-volume payloads.

## Telemetry

Exports usage to your organization's OpenTelemetry collector. Set this section in `~/.craft/config.json` only: DotCraft ignores `Telemetry` in a workspace `.craft/config.json` and rejects changes to it there. For setup and what gets sent, read [Team telemetry](../self-hosting/telemetry).

| Field | Description | Default |
|---|---|---|
| **`Telemetry.Exporter`** | Destination for log events | `none` |
| **`Telemetry.TraceExporter`** | Destination for spans | `none` |
| **`Telemetry.MetricsExporter`** | Destination for metrics | `none` |
| **`Telemetry.Environment`** | Value of the `deployment.environment.name` resource attribute | `dev` |
| **`Telemetry.ResourceAttributes`** | Extra resource attributes, as an object of strings | Empty |
| **`Telemetry.LogUserPrompts`** | Includes prompt text in log events | `false` |
| **`Telemetry.LogToolDetails`** | Includes tool arguments and output in log events | `false` |
| **`Telemetry.LogAgentResponses`** | Includes the final response of each Turn in log events | `false` |
| **`Telemetry.ToolResult.MaxBytes`** | Largest tool output included, in UTF-8 bytes | `2048` |

An exporter is `"none"` or an object:

| Field | Description |
|---|---|
| **`Kind`** | `otlpHttp` (HTTP with protobuf) or `otlpGrpc` |
| **`Endpoint`** | For `otlpHttp`, the full URL of the signal, such as `https://otel.example.com/v1/logs`. For `otlpGrpc`, the collector address |
| **`Headers`** | Headers sent with every export, as comma-separated `name=value` pairs. Stored as a secret |

Changes to the `Log*` fields and `ToolResult.MaxBytes` do not require a restart. The other fields apply after a restart.
