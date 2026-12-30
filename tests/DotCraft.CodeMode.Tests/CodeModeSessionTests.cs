using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.CLI;
using DotCraft.Configuration;
using DotCraft.Memory;
using DotCraft.Processes;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tests;
using DotCraft.Tools;
using Microsoft.Extensions.AI;

namespace DotCraft.CodeMode.Tests;

public sealed partial class CodeModeSessionTests : IDisposable
{
    private readonly string _tempDir = Directory.CreateTempSubdirectory("codemode-session-").FullName;

    [Theory]
    [InlineData(AppConfig.CodeModeSetting.On)]
    [InlineData(AppConfig.CodeModeSetting.Only)]
    public async Task ExecTurn_RecordsNestedCallsInTheTurnAndReturnsScriptOutput(AppConfig.CodeModeSetting mode)
    {
        _ = typeof(CommandLineArgs).Assembly;
        var config = AppConfigTestFactory.CreateOpenAI();
        config.Tools.CodeMode.Mode = mode;
        var chatClient = new ExecChatClient("text(await tools.Echo({ value: 'hi' }));");
        var recorder = new ToolInvocationRecorderRouter();
        var dispatcher = new ToolDispatcher(recorder: recorder);
        await using var host = new CodeModeWorkerHost(new ManagedChildProcessFactory(), _tempDir, new CodeModeLimits());
        await using var agentFactory = new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: config,
            memoryStore: new MemoryStore(_tempDir),
            skillsLoader: new SkillsLoader(_tempDir),
            approvalService: new SessionScopedApprovalService(new AutoApproveApprovalService()),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            chatClient: chatClient,
            toolDispatcher: dispatcher,
            toolSources: [new EchoToolSource()]);
        var service = new SessionService(
            agentFactory,
            new StreamingFunctionInvokingChatClient(chatClient).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate(),
            toolSnapshotFinalizers: [new CodeModeToolFinalizer(() => config, host, new CodeModeStore(), dispatcher)]);
        recorder.Bind(service);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "u",
            WorkspacePath = _tempDir
        });
        await service.RefreshThreadAgentAsync(thread.Id);

        await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("echo it")]))
        {
        }

        Assert.Contains("CodeMode", chatClient.ToolNames);
        if (mode == AppConfig.CodeModeSetting.Only)
        {
            Assert.DoesNotContain("Echo", chatClient.ToolNames);
            Assert.Contains("declare const tools: {\n  Echo(args: {\n    value?: string;\n  }): Promise<string>;\n};",
                chatClient.Descriptions["CodeMode"]);
        }
        else
        {
            Assert.EndsWith("\n\nCode mode: `tools.Echo(args)` resolves to a string.", chatClient.Descriptions["Echo"]);
        }
        var execResult = Assert.IsType<FunctionResultContent>(chatClient.ExecResult);
        Assert.True(execResult.Result?.ToString()?.StartsWith("Script completed") == true, execResult.Result?.ToString());
        Assert.Contains("echo:hi", execResult.Result?.ToString());
        var items = (await service.GetThreadAsync(thread.Id)).Turns.Single().Items;
        var execCall = Assert.Single(items, static item => item.Payload is ToolCallPayload { ToolName: "CodeMode" });
        Assert.Equal("call-exec", execCall.AsToolCall!.CallId);
        Assert.Null(execCall.InvocationOrigin);
        Assert.True(execCall.FreeformCall);
        var nested = items.Where(static item => item.Payload is ToolCallPayload { ToolName: "Echo" } or ToolResultPayload { ToolName: "Echo" })
            .ToArray();
        Assert.Equal(2, nested.Length);
        Assert.All(nested, static item =>
        {
            Assert.Equal(ToolInvocationOrigin.CodeModeKind, item.InvocationOrigin);
            Assert.False(item.FreeformCall);
            Assert.StartsWith("exec-", item.Payload is ToolCallPayload call ? call.CallId : ((ToolResultPayload)item.Payload!).CallId,
                StringComparison.Ordinal);
        });
    }

    [Fact]
    public async Task OnlyMode_KeepsGuidanceForToolsReachedThroughCodeMode()
    {
        var config = AppConfigTestFactory.CreateOpenAI();
        config.Tools.CodeMode.Mode = AppConfig.CodeModeSetting.Only;
        var chatClient = new ExecChatClient("text('ok');");
        var dispatcher = new ToolDispatcher();
        await using var host = new CodeModeWorkerHost(new ManagedChildProcessFactory(), _tempDir, new CodeModeLimits());
        await using var agentFactory = new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: config,
            memoryStore: new MemoryStore(_tempDir),
            skillsLoader: new SkillsLoader(_tempDir),
            approvalService: new SessionScopedApprovalService(new AutoApproveApprovalService()),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            chatClient: chatClient,
            toolDispatcher: dispatcher,
            toolSources: [new EchoToolSource("SpawnAgent")]);
        var service = new SessionService(
            agentFactory,
            new StreamingFunctionInvokingChatClient(chatClient).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate(),
            toolSnapshotFinalizers: [new CodeModeToolFinalizer(() => config, host, new CodeModeStore(), dispatcher)]);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "u",
            WorkspacePath = _tempDir
        });
        await service.RefreshThreadAgentAsync(thread.Id);

        await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("start")]))
        {
        }

        Assert.DoesNotContain("SpawnAgent", chatClient.ToolNames);
        Assert.Contains("## Delegating to SubAgents", chatClient.Instructions, StringComparison.Ordinal);
    }

    [Fact]
    public async Task OnlyMode_AdvertisesDeferredMcpNamespacesInWorldStateAndSupportsNestedSearchTools()
    {
        _ = typeof(CommandLineArgs).Assembly;
        var config = AppConfigTestFactory.CreateOpenAI();
        config.Tools.CodeMode.Mode = AppConfig.CodeModeSetting.Only;
        config.Tools.DeferredLoading.Strategy = AppConfig.DeferredLoadingStrategy.Simulated;
        var chatClient = new ExecChatClient(
            """
            const found = await tools.SearchTools({ query: "+tracker record" });
            const readRes = await tools.mcp__tracker__read({ ref: "record:123" });
            text(JSON.stringify({ found, readRes }));
            """);
        var dispatcher = new ToolDispatcher();
        await using var host = new CodeModeWorkerHost(new ManagedChildProcessFactory(), _tempDir, new CodeModeLimits());
        await using var agentFactory = new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: config,
            memoryStore: new MemoryStore(_tempDir),
            skillsLoader: new SkillsLoader(_tempDir),
            approvalService: new SessionScopedApprovalService(new AutoApproveApprovalService()),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            chatClient: chatClient,
            toolDispatcher: dispatcher,
            toolSources: [new DeferredMcpAndExcludedToolSource()]);
        var service = new SessionService(
            agentFactory,
            new StreamingFunctionInvokingChatClient(chatClient).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate(),
            toolSnapshotFinalizers: [new CodeModeToolFinalizer(() => config, host, new CodeModeStore(), dispatcher)]);
        var thread = await service.CreateThreadAsync(
            new SessionIdentity { ChannelName = "test", UserId = "u", WorkspacePath = _tempDir },
            new ThreadConfiguration { CodeModeExcludedNamespaces = ["client_actions"] });
        await service.RefreshThreadAgentAsync(thread.Id);

        await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("inspect record")]))
        {
        }

        Assert.DoesNotContain("## Available Tool Sources", chatClient.Instructions, StringComparison.Ordinal);
        Assert.DoesNotContain("thread:internal-id", chatClient.Instructions, StringComparison.Ordinal);

        var allMessages = string.Join('\n', chatClient.FirstRequestMessages.Select(static m => m.Text));
        Assert.Contains("mcp__tracker", allMessages, StringComparison.Ordinal);
        Assert.Contains("Read and search workspace records.", allMessages, StringComparison.Ordinal);
        Assert.Contains("mcp__tracker__read", allMessages, StringComparison.Ordinal);
        Assert.Contains("client_actions__CreateItem", allMessages, StringComparison.Ordinal);

        Assert.Contains("SearchTools", chatClient.ToolNames);
        Assert.Contains("tools.SearchTools", chatClient.Descriptions["SearchTools"], StringComparison.Ordinal);
        Assert.Contains("tools.SearchTools", chatClient.Descriptions["CodeMode"], StringComparison.Ordinal);

        var output = Assert.IsType<FunctionResultContent>(chatClient.ExecResult).Result?.ToString() ?? string.Empty;
        Assert.Contains("Script completed", output, StringComparison.Ordinal);
        Assert.Contains("mcp__tracker__read", output, StringComparison.Ordinal);
        Assert.Contains("Read and search workspace records.", output, StringComparison.Ordinal);
        Assert.Contains("record:123", output, StringComparison.Ordinal);
    }

    [Fact]
    public async Task OnlyMode_NestedSearchTools_EnforcesMaxNestedResultBytes()
    {
        _ = typeof(CommandLineArgs).Assembly;
        var config = AppConfigTestFactory.CreateOpenAI();
        config.Tools.CodeMode.Mode = AppConfig.CodeModeSetting.Only;
        config.Tools.DeferredLoading.Strategy = AppConfig.DeferredLoadingStrategy.Simulated;
        var chatClient = new ExecChatClient(
            """
            try {
              await tools.SearchTools({ query: "mcp__tracker" });
              text("unexpected-success");
            } catch (err) {
              text(String(err));
            }
            """);
        var dispatcher = new ToolDispatcher();
        await using var host = new CodeModeWorkerHost(
            new ManagedChildProcessFactory(),
            _tempDir,
            new CodeModeLimits { MaxNestedResultBytes = 64 });
        await using var agentFactory = new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: config,
            memoryStore: new MemoryStore(_tempDir),
            skillsLoader: new SkillsLoader(_tempDir),
            approvalService: new SessionScopedApprovalService(new AutoApproveApprovalService()),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            chatClient: chatClient,
            toolDispatcher: dispatcher,
            toolSources: [new DeferredMcpAndExcludedToolSource()]);
        var service = new SessionService(
            agentFactory,
            new StreamingFunctionInvokingChatClient(chatClient).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate(),
            toolSnapshotFinalizers: [new CodeModeToolFinalizer(() => config, host, new CodeModeStore(), dispatcher)]);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "u",
            WorkspacePath = _tempDir
        });
        await service.RefreshThreadAgentAsync(thread.Id);

        await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("search oversized")]))
        {
        }

        var output = Assert.IsType<FunctionResultContent>(chatClient.ExecResult).Result?.ToString() ?? string.Empty;
        Assert.Contains("Script completed", output, StringComparison.Ordinal);
        Assert.Contains(CodeModeResults.ResultTooLargeErrorCode, output, StringComparison.Ordinal);
    }

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, recursive: true); }
        catch { }
    }

    private sealed class EchoToolSource(string name = "Echo") : IToolSource
    {
        public string SourceId => "echo-test";

        public ValueTask<IReadOnlyList<ToolRegistration>> GetRegistrationsAsync(
            ToolPlanningContext context,
            CancellationToken cancellationToken = default)
        {
            var id = new ToolDefinitionId(ToolSourceKind.CoreNative, SourceId, new SourceToolId(name));
            var definition = new ToolDefinition(
                id,
                new ToolName(null, name),
                "Echo a value.",
                JsonSerializer.SerializeToElement(new { type = "object", properties = new { value = new { type = "string" } } }));
            var binding = new ToolRuntimeBinding(
                new RuntimeBindingId("echo-test:1"),
                id,
                new EchoRuntime(),
                ToolBindingLeases.AlwaysAvailable,
                "test",
                context.Revision);
            return ValueTask.FromResult<IReadOnlyList<ToolRegistration>>([
                new ToolRegistration(definition, binding, ToolProjectionShape.StandardPair)
            ]);
        }
    }

    private sealed class EchoRuntime : IToolRuntime
    {
        public ValueTask<ToolExecutionResult> InvokeAsync(
            ToolInvocationContext context,
            JsonObject arguments,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(ToolExecutionResult.Succeeded($"echo:{arguments["value"]}"));
    }

    private sealed class DeferredMcpAndExcludedToolSource : IToolSource
    {
        public string SourceId => "deferred-mcp-test";

        public ValueTask<IReadOnlyList<ToolRegistration>> GetRegistrationsAsync(
            ToolPlanningContext context,
            CancellationToken cancellationToken = default)
        {
            var trackerId = new ToolDefinitionId(ToolSourceKind.Mcp, "tracker", new SourceToolId("read"));
            var trackerDef = new ToolDefinition(
                trackerId,
                new ToolName("mcp__tracker", "read"),
                "Read a record by reference.",
                JsonSerializer.SerializeToElement(new { type = "object", properties = new { @ref = new { type = "string" } } }),
                provenance: new ToolProvenance(ToolSourceKind.Mcp, "tracker"),
                namespaceDescription: "Read and search workspace records.");
            var trackerReg = new ToolRegistration(
                trackerDef,
                new ToolRuntimeBinding(
                    new RuntimeBindingId("mcp:tracker:read:1"),
                    trackerId,
                    new RefEchoRuntime(),
                    ToolBindingLeases.AlwaysAvailable,
                    "mcp:tracker",
                    context.Revision),
                ToolProjectionShape.McpLifecycle,
                ToolExposure.Deferred,
                ToolInvocationAudience.Model,
                new DeferredToolDescriptor("mcp__tracker", "read record", "Read and search workspace records."));

            var clientId = new ToolDefinitionId(ToolSourceKind.RuntimeDynamic, "thread:internal-id", new SourceToolId("CreateItem"));
            var clientDef = new ToolDefinition(
                clientId,
                new ToolName("client_actions", "CreateItem"),
                "Create a client item.",
                JsonSerializer.SerializeToElement(new { type = "object", properties = new { title = new { type = "string" } } }),
                provenance: new ToolProvenance(ToolSourceKind.RuntimeDynamic, "thread:internal-id"),
                namespaceDescription: "Client interaction actions.");
            var clientReg = new ToolRegistration(
                clientDef,
                new ToolRuntimeBinding(
                    new RuntimeBindingId("dynamic:CreateItem:1"),
                    clientId,
                    new EchoRuntime(),
                    ToolBindingLeases.AlwaysAvailable,
                    "dynamic:client_actions",
                    context.Revision),
                ToolProjectionShape.StandardPair,
                ToolExposure.Deferred,
                ToolInvocationAudience.Model,
                new DeferredToolDescriptor("client_actions", "create item", "Client interaction actions."));

            return ValueTask.FromResult<IReadOnlyList<ToolRegistration>>([trackerReg, clientReg]);
        }
    }

    private sealed class RefEchoRuntime : IToolRuntime
    {
        public ValueTask<ToolExecutionResult> InvokeAsync(
            ToolInvocationContext context,
            JsonObject arguments,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(ToolExecutionResult.Succeeded($"read:{arguments["ref"]}"));
    }

    private sealed class ExecChatClient(string code) : IChatClient
    {
        private int _requests;

        public IReadOnlyList<string> ToolNames { get; private set; } = [];

        public IReadOnlyList<ChatMessage> FirstRequestMessages { get; private set; } = [];

        public string Instructions { get; private set; } = string.Empty;

        public IReadOnlyDictionary<string, string> Descriptions { get; private set; } = new Dictionary<string, string>();

        public FunctionResultContent? ExecResult { get; private set; }

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, [new TextContent("done")])]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            if (Interlocked.Increment(ref _requests) == 1)
            {
                FirstRequestMessages = chatMessages.ToArray();
                ToolNames = options?.Tools?.Select(static tool => tool.Name).ToArray() ?? [];
                Instructions = string.Join('\n', chatMessages
                    .Where(static message => message.Role == ChatRole.System)
                    .Select(static message => message.Text)
                    .Prepend(options?.Instructions ?? string.Empty));
                Descriptions = options?.Tools?.ToDictionary(static tool => tool.Name, static tool => tool.Description)
                               ?? new Dictionary<string, string>();
                yield return new ChatResponseUpdate(ChatRole.Assistant,
                    [new FunctionCallContent("call-exec", "CodeMode", new Dictionary<string, object?> { ["code"] = code })]);
            }
            else
            {
                ExecResult = chatMessages
                    .SelectMany(static message => message.Contents)
                    .OfType<FunctionResultContent>()
                    .SingleOrDefault(static result => result.CallId == "call-exec");
                yield return new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("done")]);
            }

            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
