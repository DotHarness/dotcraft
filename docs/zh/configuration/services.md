# 入口与服务

ACP、Dashboard 和 AppServer 的开关与监听地址，以及运行日志和团队遥测。AppServer 在运行中的行为见 [AppServer 模式](../contribute/lifecycle/appserver)，渠道注册见[渠道](./channels)。

## 入口

| 配置项 | 说明 | 默认值 |
|--------|------|--------|
| `Acp.Enabled` | 是否启用 ACP 模式 | `false` |
| `DashBoard.Enabled` | 是否启用 Dashboard | `true` |
| `DashBoard.Host` | Dashboard 监听地址 | `127.0.0.1` |
| `DashBoard.Port` | Dashboard 监听端口 | `8080` |
| `AppServer.Mode` | AppServer 传输模式：`Disabled`、`Stdio`、`WebSocket` 或 `StdioAndWebSocket` | `Disabled` |
| `AppServer.WebSocket.Host` | WebSocket 监听地址 | `127.0.0.1` |
| `AppServer.WebSocket.Port` | WebSocket 监听端口 | `9100` |
| `AppServer.WebSocket.Token` | 远程 WebSocket 客户端需要使用的 token | 空 |

`DashBoard.Host` 和 `DashBoard.Port` 只用于配置独立 Dashboard。

独立 Dashboard 示例：

```json
{
  "DashBoard": {
    "Enabled": true,
    "Host": "127.0.0.1",
    "Port": 8080
  }
}
```

## 运行日志

DotCraft 将工作区宿主的诊断信息写入 `<workspace>/.craft/logs`，将 Hub 的诊断
信息写入 `~/.craft/logs`。

| 字段 | 说明 | 默认值 |
|---|---|---|
| **`Logging.Enabled`** | 将运行诊断信息写入滚动日志文件 | `true` |
| **`Logging.Console`** | 同时将诊断信息写入控制台。协议宿主使用 stderr，确保 stdout 只承载协议数据 | `false` |
| **`Logging.MinLevel`** | 最低日志级别：`Trace`、`Debug`、`Information`、`Warning`、`Error` 或 `Critical` | `Information` |
| **`Logging.Directory`** | 相对于宿主 `.craft` 目录的日志目录 | `logs` |
| **`Logging.RetentionDays`** | 启动时删除更早的滚动日志，`0` 表示不清理 | `7` |
| **`DebugMode`** | 控制台不截断工具调用参数输出 | `false` |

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

运行日志包含时间、级别、进程 ID、类别、消息、异常和当前诊断 scope。原始 ACP 流量与按需启用的
session stream debug 记录使用独立文件，因为它们可能包含敏感内容或大量数据。

## 遥测

将使用情况导出到组织的 OpenTelemetry Collector。此段只能写在 `~/.craft/config.json` 中：DotCraft 会忽略工作区 `.craft/config.json` 里的 `Telemetry`，并拒绝在那里修改它。设置步骤和发送内容见 [团队遥测](../self-hosting/telemetry)。

| 字段 | 说明 | 默认值 |
|---|---|---|
| **`Telemetry.Exporter`** | 日志事件的导出目标 | `none` |
| **`Telemetry.TraceExporter`** | span 的导出目标 | `none` |
| **`Telemetry.MetricsExporter`** | 指标的导出目标 | `none` |
| **`Telemetry.Environment`** | 资源属性 `deployment.environment.name` 的值 | `dev` |
| **`Telemetry.ResourceAttributes`** | 额外的资源属性，值均为字符串的对象 | 空 |
| **`Telemetry.LogUserPrompts`** | 在日志事件中包含提示词文本 | `false` |
| **`Telemetry.LogToolDetails`** | 在日志事件中包含工具参数和输出 | `false` |
| **`Telemetry.LogAgentResponses`** | 在日志事件中包含每个 Turn 的最终回复 | `false` |
| **`Telemetry.ToolResult.MaxBytes`** | 包含的工具输出上限，按 UTF-8 字节计 | `2048` |

导出器为 `"none"` 或一个对象：

| 字段 | 说明 |
|---|---|
| **`Kind`** | `otlpHttp`（HTTP + protobuf）或 `otlpGrpc` |
| **`Endpoint`** | `otlpHttp` 填该信号的完整 URL，例如 `https://otel.example.com/v1/logs`。`otlpGrpc` 填 Collector 地址 |
| **`Headers`** | 每次导出携带的请求头，格式为逗号分隔的 `name=value`。按密钥保存 |

修改 `Log*` 字段和 `ToolResult.MaxBytes` 无需重启。其余字段在重启后生效。
