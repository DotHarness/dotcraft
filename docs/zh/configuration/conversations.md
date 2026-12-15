# 对话

对话运行中的排队与中断、输入建议、提交署名和上下文压缩。

## 排队与中断

| 配置项 | 说明 | 默认值 |
|--------|------|--------|
| `MaxSessionQueueSize` | 每个 Session 最大排队请求数，`0` 表示无限制 | `3` |
| `InstantInterruptEnabled` | 运行中的 turn 收到消息时，即使模型正在思考或回复，也立即打断当前请求并带上该消息重新发起；正在等待重试时同样立即重发 | `true` |
| `AgentInterruptMessageEnabled` | 向模型说明 turn 被主动中断，包括从运行中的 turn 分叉 | `true` |

## 建议

| 配置项 | 说明 | 默认值 |
|--------|------|--------|
| `PromptSuggestions.Enabled` | 一次对话结束后，在空输入框中建议下一条消息，不依赖工作区记忆 | `true` |

该设置可在 **设置 → 个性化** 中修改。输入框建议可以编辑，只有用户提交后才会发送。

## 提交署名

| 配置项 | 说明 | 默认值 |
|--------|------|--------|
| `CommitAttribution` | Agent 创建 git 提交时追加在提交信息末尾的文本，可包含 trailer。设为空字符串时不再要求署名 | `Co-authored-by: DotCraft <273930855+dotcraft-ai@users.noreply.github.com>` |

## 上下文压缩

| 配置项 | 说明 | 默认值 |
|--------|------|--------|
| `Compaction.AutoCompactEnabled` | 启用基于阈值的自动压缩 | `true` |
| `Compaction.PrecomputeCompactionEnabled` | 在后台提前准备压缩结果。仅在 `Compaction.AutoCompactEnabled` 为 `true` 时生效 | `true` |
| `Compaction.IdleCompactionEnabled` | 使用 Anthropic Messages 的 `1h` 提示词缓存时，在对话空闲期间准备摘要。需同时开启自动压缩和后台准备 | `true` |
| `Compaction.ReactiveCompactEnabled` | 启用对 `prompt_too_long` 错误的反应式压缩 | `true` |
| `Compaction.MaxContextWindow` | 客户端上下文预算（token）。`-1` 使用模型目录窗口，正数限制使用窗口 | `-1` |
| `Compaction.AutoCompactWindow` | 默认的自动压缩大小（token），至少 `100000`，只会调低模型窗口。不设置即为自动 | 不设置 |
| `Compaction.SummaryReserveTokens` | 为摘要输出预留的 Token | `20000` |
| `Compaction.SummaryMaxOutputTokens` | 压缩摘要请求的最大输出 Token 数 | `12000` |
| `Compaction.AutoCompactBufferTokens` | 低于硬上限多少 Token 时触发自动压缩 | `13000` |
| `Compaction.PostTurnCompactThresholdPercent` | 达到有效上下文窗口的该百分比时，Turn 结束也触发压缩，`0` 表示禁用 | `0` |
| `Compaction.WarningBufferTokens` | 到达自动阈值前多少 Token 发出 warning | `20000` |
| `Compaction.ErrorBufferTokens` | 到达自动阈值前多少 Token 发出 error | `10000` |
| `Compaction.ManualCompactBufferTokens` | 上报上下文压力上限时，预留在有效上下文窗口之下的余量 | `3000` |
| `Compaction.KeepRecentMinTokens` | 局部摘要后尾部至少保留的 Token 数 | `10000` |
| `Compaction.KeepRecentMinGroups` | 局部摘要后尾部至少保留的 API 轮次数 | `3` |
| `Compaction.KeepRecentMaxTokens` | 局部摘要后尾部最多保留的 Token 数 | `40000` |
| `Compaction.MicrocompactEnabled` | 启用微压缩 | `true` |
| `Compaction.MicrocompactKeepRecent` | 微压缩时保留的最近工具结果数 | `8` |
| `Compaction.MicrocompactGapMinutes` | 距离上次助理消息至少超过该分钟数也触发微压缩；在带 prompt cache marker 的 Anthropic 路由上，间隔不短于 `PromptCaching.Ttl`。`0` 表示禁用 | `20` |
| `Compaction.MaxConsecutiveFailures` | 连续失败次数达到该值时熔断 | `3` |

在全局或工作区的 `config.json` 中设置上下文预算。例如，将客户端使用窗口限制为 256K token：

```json
{
  "Compaction": {
    "MaxContextWindow": 256000
  }
}
```

未填写时使用模型目录窗口。工作区配置覆盖全局配置，在工作区将 `MaxContextWindow` 设为 `-1`
可清除继承的限制。预算不能扩大模型容量。摘要预留和安全缓冲会在预算基础上继续扣除，
因此该值不是自动压缩的精确触发点。思考程度不会改变这个预算。

要调低处于**自动**的对话窗口，在 Desktop 的**设置 › 通用**中从**自动压缩于**选择大小，或设置
`Compaction.AutoCompactWindow`。它与 `MaxContextWindow` 不同，直接设置有效窗口本身，
且只在模型的自动窗口更大时生效。订阅类模型提供方仍可能更早触发压缩。

在 Desktop 中只修改一个对话的窗口时，在**摘要**的**上下文**一栏中，从**自动压缩于**选择大小。
**自动**就是上文所述的窗口。选择的大小会替换这个对话的窗口，也可以更大，例如网关背后模型的实际
窗口大于目录记录的值。切换这个对话的模型后会回到**自动**。

模型的上下文窗口来自[模型能力目录](./models#模型能力目录)。

### 在后台准备压缩结果

上下文用量达到有效窗口的 85% 时，DotCraft 可以在后台准备压缩结果，减少压缩时的等待。
如果已经达到自动压缩阈值，DotCraft 会跳过后台准备。修改 `Compaction.WarningBufferTokens` 不会改变后台准备的启动时机。
这项功能仅适用于由服务端管理历史记录的交互式主对话。通过 ChatGPT OAuth 使用 OpenAI Responses 时，
DotCraft 采用原生压缩。其他符合条件的对话使用内置摘要功能。

使用 Anthropic Messages 的一小时提示词缓存时，空闲压缩默认开启。
最近一次成功的模型请求须报告缓存读取或写入，且输入至少为 200K token。
如果对话保持空闲，即使上下文用量未达到 85%，DotCraft 也可以在该请求发出约 54 分钟后生成摘要。
已有可用摘要或正在生成摘要时，不会重复生成。如果 DotCraft 预计缓存已过期，就可以在下一轮开始时使用摘要。
如需仅关闭空闲压缩，请将 `Compaction.IdleCompactionEnabled` 设为 `false`。

即使最终没用到压缩结果，两类后台请求也都计入模型用量。要保留自动压缩但不发起这类后台请求，
可以在桌面端的**设置 › 常规 › 智能体**中关闭**后台自动压缩**，也可以在全局或工作区的
`config.json` 中将 `Compaction.PrecomputeCompactionEnabled` 设为 `false`。
重新开启后，**空闲时压缩对话**会恢复到之前的设置。
