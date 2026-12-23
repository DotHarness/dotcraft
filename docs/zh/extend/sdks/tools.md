# 工具与审批

把应用自有的工具接入 thread，并处理 AppServer 发来的审批与用户输入请求。

## 运行时动态工具

启动或恢复 thread 时声明工具。声明会跨过 Wire 边界，handler 始终留在应用进程中。

::: code-group

```ts [TypeScript]
const thread = await dotcraft.threads.start({
  userId: "me",
  dynamicTools: [
    {
      namespace: "myapp",
      name: "GetIssue",
      description: "Read an issue from MyApp.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      handler: async (call) => ({
        success: true,
        contentItems: [{ type: "text", text: "Issue loaded." }],
        structuredContent: await getIssue(call.arguments.id as string),
      }),
    },
  ],
});
```

```csharp [.NET]
using System.ComponentModel;
using System.Text.Json;
using DotCraft.Protocol;
using DotCraft.Protocol.AppServer;
using DotCraft.Sdk;
using DotCraft.Sdk.DynamicTools;

public sealed class GetIssueArgs
{
    [Description("Issue id to read.")]
    public required string Id { get; init; }
}

public sealed class IssueTools(IssueStore issues)
{
    [DynamicTool("GetIssue", "Read an issue from MyApp.")]
    public Task<Issue> GetIssueAsync(GetIssueArgs args, CancellationToken ct) =>
        issues.GetIssueAsync(args.Id, ct);
}

var registry = new DynamicToolRegistry();
registry.Register(new IssueTools(issueStore), "myapp");

var declarations = RuntimeDynamicToolDeclarationBuilder.Build(
    registry.ListDescriptors(),
    new Dictionary<string, string> { ["myapp"] = "MyApp issue tools." });

var thread = await client.Threads.StartAsync(
    new ThreadStartParams
    {
        Identity = new SessionIdentity { ChannelName = "my-app", UserId = Environment.UserName },
        DynamicTools = declarations,
    });

using var registration = thread.OnToolCall("myapp", "GetIssue", async (call, ct) =>
{
    var outcome = await registry.InvokeAsync(
        call.Namespace!,
        call.Tool,
        call.Arguments,
        ct);

    if (!outcome.Ok)
    {
        return new DynamicToolCallResult
        {
            Success = false,
            ErrorCode = outcome.Code,
            ErrorMessage = outcome.Message,
        };
    }

    var issue = (Issue)outcome.Data!;
    return new DynamicToolCallResult
    {
        Success = true,
        ContentItems = [new DynamicToolContentItem { Type = "text", Text = $"Loaded issue {issue.Id}." }],
        StructuredContent = JsonSerializer.SerializeToElement(issue, AppServerContractJson.Options),
    };
});
```

:::

Handler 返回以下一种结果：

- 成功：`success: true`，加上 `contentItems`（支持 `text`、`image` 或 `audio` 项）、`structuredContent` 中的一个或两个。模型看到的是 `contentItems`。没有文本项时，模型看到 `structuredContent` 的 JSON。
- 失败：`success: false`、`errorCode` 和 `errorMessage`。

AppServer 会把每次调用发给连接到该 thread 的所有 client，第一个返回的结果生效。没有匹配的 handler 时，SDK 会拒绝这次调用，由其他 client 应答。所有 client 都拒绝时，调用失败。handler 抛出异常时，返回 `AdapterToolCallFailed`。.NET registry 会从强类型参数生成 closed JSON Schema，并拒绝未声明字段。

在 function 上声明 `outputSchema`，可以描述成功结果的 `structuredContent`。在 Code Mode 中，模型能看到这个结构，它的程序拿到的是结构化的值而不是文本。

工具名与 namespace 拼成 `namespace__name` 后，只能包含 ASCII 字母、数字和下划线，最多 64 个字符。以 `mcp__` 开头的名称，以及 `functions`、`web` 等 namespace 属于[保留名](https://github.com/DotHarness/dotcraft/blob/main/specs/protocols/appserver-protocol.md#410-runtime-dynamic-tools)。如果已有工具使用相同名称，会保留先注册的工具，忽略你的工具。

> [!CAUTION]
> 运行时动态工具的 handler 不受 sandbox 保护，以应用自身的权限运行。每个 handler 都要自行校验参数并执行应用级授权。

Fork 出的 thread 会继承源 thread 的声明，除非在 fork 时传入 `dynamicTools`。

恢复 thread 时传入同一组声明。Wire 重连会重放初始化，但不会恢复 thread、run 或动态工具状态，所以重连后要恢复 thread。尚未应答的调用会以相同的 `callId` 再次送达。


## 审批

Agent 请求审批时，SDK 会调用你的 handler。返回 `accept`、`acceptForSession`、`acceptAlways`、`decline` 或 `cancel`。

::: code-group

```ts [TypeScript]
const dotcraft = await DotCraft.local({
  workspacePath: "/path/to/workspace",
  approvalHandler: async (request) => {
    return confirmWithUser(request) ? "accept" : "decline";
  },
});
```

```csharp [.NET]
await using var client = await DotCraftClient.ConnectLocalAsync(
    "/path/to/workspace",
    new DotCraftLocalOptions
    {
        ClientName = "my-app",
        ApprovalHandler = async (request, ct) =>
            await ConfirmWithUserAsync(request, ct) ? ApprovalResponses.Accept : ApprovalResponses.Decline,
    });
```

:::

生产环境的 client 都要注册 approval handler。注册了 handler，高层 client 才会声明支持审批。在 `capabilities` 里要求 `approvalSupport` 却不提供 handler，初始化会直接失败，而不会替你做出决策。

## 用户输入

Plan Mode 和部分工具会提出结构化问题。注册 user-input handler 返回答案。这里的规则与审批一致，注册了 handler 才会声明该能力，在 `capabilities` 里单独要求 `requestUserInputSupport` 同样会导致初始化失败。

::: code-group

```ts [TypeScript]
const dotcraft = await DotCraft.local({
  workspacePath: "/path/to/workspace",
  userInputHandler: async (request) => ({ answers: await askUser(request) }),
});
```

```csharp [.NET]
var options = new DotCraftLocalOptions
{
    ClientName = "my-app",
    UserInputHandler = (request, ct) => AskUserAsync(request, ct),
};
```

:::

## 相关文档

- [线程与运行](./runs)——这些回调触发其间的运行循环。
- [MCP 运行时](./mcp-runtime)——另一条工具路径，检查并直接控制已配置的 MCP server。
- 各语言的完整签名：[TypeScript](./typescript) · [.NET](./dotnet)。
