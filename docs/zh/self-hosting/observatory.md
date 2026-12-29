# 团队观测平台

团队观测平台收集每位开发者 DotCraft 发出的[团队遥测](./telemetry)，并在一个内网页面上展示：团队按人和模型的花费，每个 Turn 的模型调用和工具调用时间线，模型调用为什么失败，工具和插件的使用情况，以及开启内容采集后每个对话的完整文本。

它以一套 Docker Compose 运行在团队能访问到的服务器上。本地 [Dashboard](./observability) 仍然回答某台机器刚才做了什么，观测平台回答整个团队过去几周在做什么。

## 启动观测平台

在服务器上，进入 DotCraft 仓库的检出目录：

```bash
cd docker/observatory
docker compose up -d --build
```

页面地址是 `http://<server>:8080`。这套服务对外开放三个端口：`8080` 用于页面，`4318` 用于 OTLP over HTTP，`4317` 用于 OTLP over gRPC。数据库不对外开放。

> [!CAUTION]
> 观测平台没有登录。任何能访问 `8080` 端口的人都能看到其中的全部数据，开发者发送内容时也包括提示词、工具输出和回复。只在内网中运行它。

## 让 DotCraft 发送到观测平台

在每位开发者的 `~/.craft/config.json` 中，按[团队遥测](./telemetry#_1-让-dotcraft-指向你的-collector)的说明配置导出器，使用以下地址：

| 导出器 | `Endpoint` |
|---|---|
| `Exporter` | `http://<server>:4318/v1/logs` |
| `TraceExporter` | `http://<server>:4318/v1/traces` |
| `MetricsExporter` | `http://<server>:4318/v1/metrics` |

每个导出器的 `Kind` 都填 `otlpHttp`。DotCraft 重启后，几秒内就能在观测平台看到它的 Turn。

如果要在观测平台阅读提示词、工具详情和回复，开发者还需要开启[内容设置](./telemetry#包含提示词和工具输出)。不开启时，所有页面照常可用，内容显示为未采集。

## 能看到什么

- **概览**：团队的成本、token、活跃成员、Turn 和失败的模型调用，各自的趋势和相比上一时段的变化，以及最近失败的 Turn。
- **用量**：成本、token 或模型调用随时间的变化，可以按模型、成员、用途、来源或 token 类型查看。部分调用没有已知价格时，合计会注明这一点，并作为下限显示。
- **可靠性**：按原因统计的失败模型调用，例如触发限流或服务不可用，以及每个模型的失败率和耗时。
- **轮次**：每个 Turn 的成员、请求、模型、状态、耗时、工具调用、token 和花费。打开一个 Turn，可以沿时间线查看它的模型调用和工具调用，选中一步阅读参数和输出。从这里还能打开完整对话，按顺序阅读提示词、工具调用和回复。
- **工具**：每个工具的调用次数、失败率、耗时、审批次数和拒绝次数。
- **插件**：每个插件的技能加载、工具调用和 Hook 运行次数，使用它的成员数，以及最近一次使用的时间。插件 MCP 服务器提供的工具只在**工具**页列出。

每个页面都可以按时间范围、成员和模型筛选。筛选条件保存在页面地址中，可以把筛选后的视图作为链接分享。

## 调整保留时间和端口

在运行 `docker compose` 的环境中设置以下变量：

| 变量 | 默认值 | 作用 |
|---|---|---|
| `OBSERVATORY_CONTENT_TTL` | `720h` | 提示词、工具详情和回复的保留时间 |
| `OBSERVATORY_TRACES_TTL` | `2160h` | Turn 时间线和工具统计的保留时间 |
| `OBSERVATORY_METADATA_TTL` | `8760h` | 用量、花费、Turn 列表、技能和 Hook 统计的保留时间 |
| `OBSERVATORY_PORT` | `8080` | 页面端口 |

保留时间变量在这套服务第一次启动时生效。之后要修改，需要直接修改数据库中的表。例如把内容改为保留 14 天：

```bash
docker compose exec clickhouse clickhouse-client --user observatory --password observatory \
  -q "ALTER TABLE otel.otel_logs_content MODIFY TTL toDateTime(Timestamp) + INTERVAL 14 DAY"
```

另外两张表是 `otel_traces` 和 `otel_logs`，同样使用 `Timestamp` 列。修改 Turn 时间线的保留时间时，要把 `otel_traces_trace_id_ts` 改成相同的时长，它使用 `Start` 列，因为 Turn 详情通过这张表查找 span：

```bash
docker compose exec clickhouse clickhouse-client --user observatory --password observatory \
  -q "ALTER TABLE otel.otel_traces_trace_id_ts MODIFY TTL toDateTime(Start) + INTERVAL 180 DAY"
```

## 相关文档

- [团队遥测](./telemetry) — DotCraft 发送哪些数据，以及如何决定哪些内容离开每台机器
- [可观测性](./observability) — 查看单台机器的本地 Dashboard
