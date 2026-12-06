# 使用 Thread 与 Turn

Thread 是持久化对话。提交输入会启动一个 Turn，并返回一条事件流，其中包含文本生成、工具活动、审批请求，以及 Turn 的最终结果。

![Thread 与 Turn 生命周期：Thread 由身份创建后进入活动状态，可以归档后取消归档。活动期间每次提交输入运行一个 Turn，Turn 的事件流承载每个 Item 的开始、增量与完成，审批请求会阻塞 Turn 直到应用作出决策，Turn 以完成或失败结束，而 Thread 保持活动。](/thread-turn-lifecycle.svg)

## 解析会话服务

[Host](./hosting-lifecycle) 启动后，解析由它持有的 `ISessionService`：

```csharp
using DotCraft.Sessions;
using Microsoft.Extensions.DependencyInjection;

var sessions = host.Services.GetRequiredService<ISessionService>();
```

在 Host 运行期间复用这个服务。它是 Thread 与 Turn 操作的核心 API。

## 创建 Thread

每个 Thread 都由 `SessionIdentity` 开始。这个身份说明对话属于哪个应用入口、用户、上下文与 workspace。

```csharp
var identity = new SessionIdentity
{
    ChannelName = "my-app",
    UserId = currentUser.Id,
    ChannelContext = activeDocument.Id,
    WorkspacePath = workspacePath
};

var thread = await sessions.CreateThreadAsync(
    identity,
    displayName: "Workspace review",
    ct: cancellationToken);
```

请选择稳定的身份值。查找现有 Thread 时也会使用这些值：

```csharp
var recentThreads = await sessions.FindThreadsAsync(
    identity,
    includeArchived: false,
    ct: cancellationToken);
```

## 替换内置提示词分节

如果要保留 DotCraft 的系统提示词、只改其中一节，注册一个 `SystemPromptSectionReplacement`，用 `SystemPromptSectionNames` 中的名称指定要替换的分节。替换内容会出现在该分节原来的位置。`GetContent` 返回 `null` 时，该分节不出现在提示词中。

```csharp
using DotCraft.Contributions;

builder.Services.AddSingleton(new SystemPromptSectionReplacement(
    SystemPromptSectionNames.FileReferences,
    new OmittedSection()));

sealed class OmittedSection : ISystemPromptSection
{
    public string Name => "omitted-file-references";
    public string? GetContent(SystemPromptSectionContext context) => null;
}
```

名称不是内置分节时，Runtime 无法启动。如果插件也替换了同一分节，以插件的替换为准。

身份分节会告诉模型 DotCraft 运行在 DotCraft Harness 中，这样模型不会把你的应用当成 DotCraft 自己的界面。在 Harness 选项中设置 `IdentifyAsEmbedded = false` 可以去掉这句说明。

## 显式指定 Thread 的提示词与工具

如果应用需要自己提供系统提示词和工具，在启动时通过 Harness 选项注册工具来源。工具仍使用现有的 [`IToolSource`](./tools-approvals) 契约。这样注册的工具来源不会出现在普通 Thread 中。

```csharp
builder.Services.AddDotCraftHarness(appConfig, options =>
{
    options.WorkspacePath = workspacePath;
    options.AddThreadToolSource<InventoryToolSource>();
});
```

启动 Host 后，在创建 Thread 时传入组合配置。工具来源使用注册时的 `SourceId`：

```csharp
var thread = await sessions.CreateThreadAsync(
    identity,
    composition: new ThreadComposition
    {
        SystemPrompt = "Answer questions about the current inventory.",
        ToolSources = ["inventory"]
    },
    ct: cancellationToken);
```

传入空的组合配置时，Thread 不使用系统提示词或工具。不传则沿用 DotCraft 的默认配置。显式配置的 Thread 不继承 workspace 指令、技能或自动发现的工具，但工具调用仍遵循宿主的授权和审批规则。

DotCraft 会随 Thread 保存这份配置。重启 Host 后，注册相同的工具来源即可继续对话。缺少工具来源时，仍可读取历史，但不能执行新的 Turn。

## 挂载共享记忆库

每个 Thread 都有自己的记忆库。要让多个 Thread 共享知识，比如一个团队的所有 agent 都应该知道的内容，可以在 Thread 配置里在它旁边挂载最多八个记忆库。每个挂载项包含 `Id`、`Name`、供模型判断哪些内容该存进去的 `Description`，以及访问权限 `read` 或 `readWrite`：

```csharp
using DotCraft.Memory;

var thread = await sessions.CreateThreadAsync(
    identity,
    new ThreadConfiguration
    {
        MemoryStores =
        [
            new MemoryStoreAttachment("team", "Team", "What every agent of this team should know.", MemoryStoreAccess.ReadWrite),
            new MemoryStoreAttachment("policy", "Policy", "Rules maintained by administrators.", MemoryStoreAccess.Read)
        ]
    },
    ct: cancellationToken);
```

挂载的记忆库位于 `<data>/memory-stores/<id>/`，使用普通的记忆文件格式。它的内容归应用所有，应用可以随时替换其中的文件，运行中的 Thread 会在下一步看到变化。把带有 `MemoryStores` 的配置传给 `UpdateThreadConfigurationAsync`，会替换 Thread 的挂载项。

要在写入落盘前检查内容，可以注册 `IMemoryWriteGate`。agent 用普通的文件工具写挂载的记忆库，每次写入 `readWrite` 记忆库都必须得到所有 gate 的放行。被拒绝时，工具调用会带着你给出的原因失败，agent 可以改写这条记忆，或者改存到自己的记忆库：

```csharp
builder.Services.AddSingleton<IMemoryWriteGate, TeamMemoryGate>();

sealed class TeamMemoryGate : IMemoryWriteGate
{
    public ValueTask<MemoryWriteDecision> EvaluateAsync(MemoryWriteRequest request, CancellationToken cancellationToken) =>
        ValueTask.FromResult(request.Content?.Contains('@') == true
            ? MemoryWriteDecision.Reject("Shared memories must not contain email addresses.")
            : MemoryWriteDecision.Admit);
}
```

请求里包含记忆库、文件在库内的路径、这次写入是新建、编辑还是删除文件，以及写入前后的内容。agent 把挂载的记忆写空即表示删除。完整约定见 [Memory 规范](https://github.com/DotHarness/dotcraft/blob/main/specs/features/memory.md)。

## 提交输入

文本输入使用字符串重载。读取返回的事件流，直到 Turn 结束。

```csharp
await foreach (var sessionEvent in sessions.SubmitInputAsync(
    thread.Id,
    "Summarize the current workspace.",
    ct: cancellationToken))
{
    if (sessionEvent.DeltaPayload?.TextDelta is { } text)
        Console.Write(text);
}
```

图片等富输入改用 `Microsoft.Extensions.AI` 提供的 `IList<AIContent>` 重载。

一个 Thread 同时只运行一个 Turn。上一个 Turn 结束前再次调用 `SubmitInputAsync` 会失败，改用 `EnqueueTurnInputAsync` 可以让输入排队，等当前 Turn 成功结束后自动开始下一个。

事件的 `EventType` 取自 `SessionEventType`，其中应用最常处理的是这几个：

| 事件 | 含义 |
| --- | --- |
| `ItemDelta` | 收到流式文本或推理内容。 |
| `ItemStarted` | 工具调用等 Item 已开始。 |
| `ItemCompleted` | Item 已完成，并可能带有结果。 |
| `ApprovalRequested` | Turn 正在等待应用决策。 |
| `TurnCompleted` | Turn 已成功完成。 |
| `TurnFailed` | Turn 因错误停止。 |

> [!TIP]
> 将事件流视为活动 Turn 的事实来源。增量更新 UI，并保存 Thread ID，以便后续恢复会话或读取历史。

## 恢复对话

继续一个不在内存中的已知对话前，先恢复对应 Thread。恢复会从持久化历史重建 Agent 会话：

```csharp
var resumed = await sessions.ResumeThreadAsync(threadId, cancellationToken);

await foreach (var sessionEvent in sessions.SubmitInputAsync(
    resumed.Id,
    "Continue from the previous result.",
    ct: cancellationToken))
{
    // 将事件映射到应用 UI。
}
```

## 归档对话

归档后的 Thread 仍然持久化，但恢复前保持只读。

```csharp
await sessions.ArchiveThreadAsync(threadId, cancellationToken);
await sessions.UnarchiveThreadAsync(threadId, cancellationToken);
```

`ResetConversationAsync` 归档该身份下可复用的 Thread，并创建一个全新的 Thread。

## 相关文档

- [工具与审批](./tools-approvals)——处理这条事件流里的审批请求，并把应用自有工具接进来。
- [Session Core](../../contribute/architecture/session-core)——Thread、Turn、Item 这套模型在引擎侧的样子。
