# 团队遥测

团队遥测把每位开发者的 DotCraft 使用情况发送到你所在组织运行的 OpenTelemetry Collector。你可以在一处看到 Agent 的使用方式、花费，以及哪些工具、技能和 Hook 出了问题，从而依据证据而不是印象来调整提示词、工具和技能。

DotCraft 通过 OpenTelemetry Protocol（OTLP）导出，目标可以是你已经在运行的任何 OTLP Collector 或后端。配置导出器之前，不会发送任何数据。

## 发送哪些数据

| 信号 | 包含 | 内容 |
|---|---|---|
| 日志 | 每条提示词、模型调用、工具调用、审批、技能加载、Hook 运行、最终回复和结束的 Turn 各一条事件 | 默认只有元数据。提示词、工具详情和回复需要你主动开启 |
| 链路 | 每个 Turn 一个 span，每次模型调用和工具调用各一个子 span | 从不包含 |
| 指标 | 按模型、工具和技能统计的次数、耗时、token 用量和费用 | 从不包含 |

记录会带上所属对话、模型和提供商、token 数量，以及已知价格时的费用。

## 开启遥测

### 1. 让 DotCraft 指向你的 Collector

在每位开发者的个人配置文件 `~/.craft/config.json` 中添加 `Telemetry` 段。为每种要收集的信号配置一个导出器：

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

使用 `otlpHttp` 时，每个 `Endpoint` 都是 Collector 上该信号的完整 URL。使用 `otlpGrpc` 时，三种信号都填 Collector 的 gRPC 地址，例如 `http://otel.example.com:4317`。全部字段见 [遥测设置](../configuration/services#遥测)。

DotCraft 只从个人配置文件读取 `Telemetry`。仓库里的 `.craft/config.json` 无法把开发者的数据发往任何地方。

### 2. 重启 DotCraft

导出器、`Environment` 和 `ResourceAttributes` 在 AppServer 重启后生效。请重启 Desktop，或 `dotcraft exec` 所连接的 AppServer。

### 3. 检查 Collector

在任意对话中发送一条消息。`service.name` 为 `dotcraft` 的日志和 span 会在几秒内到达 Collector，指标大约在一分钟内到达。

## 区分开发者

每条记录都会以 `user.name` 带上操作系统账户，以 `host.name` 带上机器名。如果要用其他方式识别人员，例如邮箱，可以添加自己的属性：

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

标准的 `OTEL_RESOURCE_ATTRIBUTES` 环境变量同样有效，并会覆盖 `user.name` 和 `host.name`。`ResourceAttributes` 中的条目优先于这两者。

## 包含提示词和工具输出

默认情况下，提示词文本、工具参数和输出，以及 Agent 的最终回复都会替换为 `[REDACTED]`，长度字段仍会报告原文有多长。只有当 Collector 的访问控制足以承载开发者输入的内容和工具返回的内容时，再开启内容：

| 设置 | 为日志事件添加 |
|---|---|
| `LogUserPrompts` | 每条提示词的文本 |
| `LogToolDetails` | 工具参数，以及不超过 `ToolResult.MaxBytes`（默认 2048 字节）的工具输出 |
| `LogAgentResponses` | 每个 Turn 的最终回复，最多 64 KiB |

这些设置无需重启。内容只出现在日志事件中，span 和指标从不携带内容。

## 搭建看板

日志事件以 `event.name` 属性命名：

| 事件 | 回答的问题 |
|---|---|
| `dotcraft.user_prompt` | 大家多久提问一次，附带多少图片 |
| `dotcraft.api_request` | 每次模型调用的延迟、失败、token 和费用 |
| `dotcraft.tool_result` | 哪些工具失败或运行缓慢 |
| `dotcraft.tool_decision` | 哪些工具被批准或拒绝 |
| `dotcraft.skill_invocation` | 哪些技能被加载，是用户明确要求还是 Agent 自行加载 |
| `dotcraft.hook_execution` | 哪些 Hook 失败或运行缓慢 |
| `dotcraft.turn_completed` | Turn 的结果、耗时、token 和费用 |
| `dotcraft.system_prompt` | Turn 使用的指令和工具集，以哈希表示 |

Span 和 `gen_ai.*` 指标遵循 OpenTelemetry 生成式 AI 语义约定 0.1.0 版，为这些约定构建的看板可以直接使用。token 用量（包括缓存与推理 token）在 `gen_ai.client.inference.usage.*` 计数器中。DotCraft 另外提供 `dotcraft.*` 指标，覆盖对话、Turn、工具、技能和费用。

指标使用 delta 时间性。如果你的后端需要累积指标，把 `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE` 设为 `cumulative`。

## 相关文档

- [团队观测平台](./observatory) — 自建一个页面，查看整个团队的用量、Turn 和工具情况
- [可观测性](./observability) — 在本地 Dashboard 中查看单台机器上的对话
- [设置何时生效](../configuration/settings-lifecycle) — 哪些改动需要重启
