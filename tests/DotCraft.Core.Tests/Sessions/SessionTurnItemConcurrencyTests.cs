using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tests;
using DotCraft.Tests.Tools;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Core.Tests.Sessions;

public sealed class SessionTurnItemConcurrencyTests : IDisposable
{
    private readonly string _tempDir = Directory.CreateDirectory(
        Path.Combine(Path.GetTempPath(), "TurnItemConcurrency_" + Guid.NewGuid().ToString("N")[..8])).FullName;

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, true); }
        catch { }
    }

    [Fact]
    public async Task ConcurrentBackgroundToolRecording_DuringNextIterationSnapshotCapture_CompletesTurn()
    {
        const int iterations = 15;
        var chatClient = new MultiIterationToolChatClient(iterations);
        var router = new ToolInvocationRecorderRouter();
        var capture = new CapturingRecorder(router);
        var appConfig = AppConfigTestFactory.CreateOpenAI();
        var memoryStore = new MemoryStore(_tempDir);
        var skills = new SkillsLoader(_tempDir);
        var approvals = new SessionScopedApprovalService(new AutoApproveApprovalService());
        var registry = TestModelProviderRegistry.Create();

        await using var agentFactory = new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: appConfig,
            memoryStore: memoryStore,
            skillsLoader: skills,
            approvalService: approvals,
            blacklist: null,
            chatClientRegistry: registry,
            chatClient: chatClient,
            toolDispatcher: new ToolDispatcher(recorder: capture),
            toolSources: [new EchoToolSource()]);
        var service = new SessionService(
            agentFactory,
            new StreamingFunctionInvokingChatClient(chatClient).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate());
        router.Bind(service);

        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "u",
            WorkspacePath = _tempDir
        });
        await service.RefreshThreadAgentAsync(thread.Id);

        using var stopBackground = new CancellationTokenSource();
        var backgroundStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Task? backgroundWriter = null;

        capture.FirstCaptured += (capturedContext, capturedRegistration) =>
        {
            backgroundWriter = Task.Run(async () =>
            {
                var seq = 0;
                while (!stopBackground.IsCancellationRequested)
                {
                    var nestedContext = capturedContext with { CallId = $"bg-call-{Interlocked.Increment(ref seq)}" };
                    await router.RecordStartedAsync(nestedContext, capturedRegistration, new JsonObject(), CancellationToken.None);
                    await router.RecordTerminalAsync(
                        nestedContext,
                        capturedRegistration,
                        new ToolExecutionResult(success: true, content: "ok"),
                        TimeSpan.FromMilliseconds(1),
                        CancellationToken.None);
                    backgroundStarted.TrySetResult();
                    await Task.Yield();
                }
            });
        };

        chatClient.BeforeIterationAsync = async iteration =>
        {
            if (iteration == 2)
                await backgroundStarted.Task.WaitAsync(TimeSpan.FromSeconds(10));
            if (iteration > iterations)
            {
                await stopBackground.CancelAsync();
                if (backgroundWriter is not null)
                    await backgroundWriter.WaitAsync(TimeSpan.FromSeconds(10));
            }
        };

        var events = new List<SessionEvent>();
        try
        {
            await foreach (var evt in service.SubmitInputAsync(thread.Id, [new TextContent("go")]))
                events.Add(evt);
        }
        finally
        {
            await stopBackground.CancelAsync();
            if (backgroundWriter is not null)
                await backgroundWriter;
        }

        Assert.DoesNotContain(events, evt => evt.EventType == SessionEventType.TurnFailed);
        Assert.Contains(events, evt => evt.EventType == SessionEventType.TurnCompleted);
        Assert.Contains(events, evt =>
            evt.EventType == SessionEventType.ItemCompleted
            && evt.ItemPayload?.Payload is ToolResultPayload { CallId: var callId }
            && callId.StartsWith("bg-call-", StringComparison.Ordinal));
    }

    [Fact]
    public async Task TurnSnapshot_CapturedWhileToolIsRunning_DetachesItemStateFromCompletion()
    {
        var chatClient = new MultiIterationToolChatClient(toolIterations: 1);
        var router = new ToolInvocationRecorderRouter();
        SessionThread? thread = null;
        SessionTurn? snapshotDuringTool = null;

        await using var agentFactory = new AgentFactory(
            dotcraftPath: _tempDir,
            workspacePath: _tempDir,
            config: AppConfigTestFactory.CreateOpenAI(),
            memoryStore: new MemoryStore(_tempDir),
            skillsLoader: new SkillsLoader(_tempDir),
            approvalService: new SessionScopedApprovalService(new AutoApproveApprovalService()),
            blacklist: null,
            chatClientRegistry: TestModelProviderRegistry.Create(),
            chatClient: chatClient,
            toolDispatcher: new ToolDispatcher(recorder: router),
            toolSources: [new EchoToolSource(() => snapshotDuringTool = thread!.Turns[0].Snapshot())]);
        var service = new SessionService(
            agentFactory,
            new StreamingFunctionInvokingChatClient(chatClient).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate());
        router.Bind(service);

        thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "u",
            WorkspacePath = _tempDir
        });
        await service.RefreshThreadAgentAsync(thread.Id);

        await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("go")]))
        {
        }

        Assert.NotNull(snapshotDuringTool);
        var snapshotCall = Assert.Single(
            snapshotDuringTool!.Items,
            static item => item.Payload is ToolCallPayload { CallId: "call-1" });
        Assert.Equal(ItemStatus.Started, snapshotCall.Status);
        Assert.Null(snapshotCall.CompletedAt);
        Assert.DoesNotContain(
            snapshotDuringTool.Items,
            static item => item.Payload is ToolResultPayload { CallId: "call-1" });

        var liveCall = Assert.Single(
            thread.Turns[0].Items,
            static item => item.Payload is ToolCallPayload { CallId: "call-1" });
        Assert.Equal(ItemStatus.Completed, liveCall.Status);
        Assert.NotNull(liveCall.CompletedAt);
        Assert.Contains(
            thread.Turns[0].Items,
            static item => item.Payload is ToolResultPayload { CallId: "call-1" });
    }

    private sealed class EchoToolSource(Action? onExecute = null) : AIFunctionToolSource
    {
        public override string SourceId => "core-native";

        protected override IEnumerable<AIFunction> CreateFunctions(ToolPlanningContext context)
        {
            yield return AIFunctionFactory.Create(() =>
            {
                onExecute?.Invoke();
                return "ok";
            }, name: "Ping", description: "Ping.");
        }
    }

    private sealed class CapturingRecorder(IToolInvocationRecorder inner) : IToolInvocationRecorder
    {
        private int _captured;

        public event Action<ToolInvocationContext, ToolRegistration>? FirstCaptured;

        public ValueTask RecordStartedAsync(
            ToolInvocationContext context,
            ToolRegistration registration,
            JsonObject arguments,
            CancellationToken cancellationToken = default)
        {
            if (Interlocked.Exchange(ref _captured, 1) == 0)
                FirstCaptured?.Invoke(context, registration);
            return inner.RecordStartedAsync(context, registration, arguments, cancellationToken);
        }

        public ValueTask RecordTerminalAsync(
            ToolInvocationContext context,
            ToolRegistration registration,
            ToolExecutionResult result,
            TimeSpan duration,
            CancellationToken cancellationToken = default) =>
            inner.RecordTerminalAsync(context, registration, result, duration, cancellationToken);
    }

    private sealed class MultiIterationToolChatClient(int toolIterations) : IChatClient
    {
        private int _requestCount;

        public Func<int, Task>? BeforeIterationAsync { get; set; }

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, [new TextContent("done")])]));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            var request = Interlocked.Increment(ref _requestCount);
            if (BeforeIterationAsync is not null)
                await BeforeIterationAsync(request);

            yield return request <= toolIterations
                ? new ChatResponseUpdate(ChatRole.Assistant, [new FunctionCallContent($"call-{request}", "Ping", new Dictionary<string, object?>())])
                : new ChatResponseUpdate(ChatRole.Assistant, [new TextContent("done")]);
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
