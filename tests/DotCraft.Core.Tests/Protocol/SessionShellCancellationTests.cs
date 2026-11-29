using System.Collections.Concurrent;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.GeneratedTools.Core;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tools;
using DotCraft.Tools.BackgroundTerminals;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionShellCancellationTests : IAsyncLifetime
{
    private readonly string _tempDir = Path.Combine(
        Directory.GetCurrentDirectory(),
        "TestArtifacts",
        "SessionShellCancellation_" + Guid.NewGuid().ToString("N"));

    public Task InitializeAsync()
    {
        Directory.CreateDirectory(_tempDir);
        return Task.CompletedTask;
    }

    public Task DisposeAsync()
    {
        try { Directory.Delete(_tempDir, recursive: true); } catch { }
        return Task.CompletedTask;
    }

    [Fact]
    public async Task CancelTurnAsync_StopsRunningShellBeforeTurnCancelled()
    {
        await using var terminals = new BackgroundTerminalService(
            _tempDir,
            new AppConfig.ShellBackgroundConfig());
        var terminalStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var terminalEvents = new ConcurrentQueue<BackgroundTerminalEvent>();
        terminals.TerminalEvent += terminalEvent =>
        {
            terminalEvents.Enqueue(terminalEvent);
            if (terminalEvent.EventType == "started" && terminalEvent.Terminal.CallId == "call-shell")
                terminalStarted.TrySetResult();
        };

        var chatClient = new ShellCallingChatClient(SleepCommand());
        var recorder = new ToolInvocationRecorderRouter();
        var dispatcher = new ToolDispatcher(recorder: recorder);
        var config = AppConfigTestFactory.CreateOpenAI();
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
            toolSources: [new ShellToolSource(new ShellTools(_tempDir, terminals))]);
        var service = new SessionService(
            agentFactory,
            new StreamingFunctionInvokingChatClient(chatClient).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate(),
            backgroundTerminalService: terminals);
        recorder.Bind(service);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user",
            WorkspacePath = _tempDir
        });
        await service.RefreshThreadAgentAsync(thread.Id);

        var sessionEvents = new ConcurrentQueue<SessionEvent>();
        var drain = Task.Run(async () =>
        {
            await foreach (var sessionEvent in service.SubmitInputAsync(
                thread.Id,
                [new TextContent("run shell")]))
            {
                sessionEvents.Enqueue(sessionEvent);
            }
        });
        await terminalStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var running = await service.GetThreadAsync(thread.Id);
        var activeTurn = Assert.Single(running.Turns);

        await service.CancelTurnAsync(thread.Id, activeTurn.Id);
        await drain.WaitAsync(TimeSpan.FromSeconds(5));

        var cancelled = await service.GetThreadAsync(thread.Id);
        Assert.Equal(TurnStatus.Cancelled, Assert.Single(cancelled.Turns).Status);
        Assert.Single(sessionEvents, sessionEvent => sessionEvent.EventType == SessionEventType.TurnCancelled);
        var history = await new ThreadStore(_tempDir).LoadModelHistoryAsync(thread.Id);
        Assert.Single(history, message => ThreadContextItems.IsKind(message, TurnInterruption.Kind));
        Assert.Equal(
            BackgroundTerminalStatus.Killed,
            Assert.Single(terminalEvents, terminalEvent =>
                terminalEvent.EventType == "completed"
                && terminalEvent.Terminal.CallId == "call-shell").Terminal.Status);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CommandOutlivingItsTurn_PersistsItsCompletionWhenTheProcessExits(bool runInBackground)
    {
        const string relativeDirectory = "command-dir";
        var workingDirectory = Directory.CreateDirectory(Path.Combine(_tempDir, relativeDirectory)).FullName;
        await using var terminals = new BackgroundTerminalService(
            _tempDir,
            new AppConfig.ShellBackgroundConfig());
        var command = (OperatingSystem.IsWindows(), runInBackground) switch
        {
            (true, true) => "ping -n 3 127.0.0.1 >nul & echo after-turn",
            (true, false) => "ping -n 2 127.0.0.1 >nul & echo after-turn",
            (false, true) => "sleep 2; echo after-turn",
            (false, false) => "sleep 1; echo after-turn"
        };
        var chatClient = new ShellCallingChatClient(command, yieldTimeMs: 100, runInBackground, relativeDirectory);
        var recorder = new ToolInvocationRecorderRouter();
        var dispatcher = new ToolDispatcher(recorder: recorder);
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
            toolDispatcher: dispatcher,
            toolSources: [new ShellToolSource(new ShellTools(_tempDir, terminals, timeoutSeconds: 30))]);
        var service = new SessionService(
            agentFactory,
            new StreamingFunctionInvokingChatClient(chatClient).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate(),
            backgroundTerminalService: terminals);
        recorder.Bind(service);
        var thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test",
            UserId = "user",
            WorkspacePath = _tempDir
        });
        await service.RefreshThreadAgentAsync(thread.Id);

        SessionClientCapabilitiesScope.Current = new SessionClientCapabilities(
            SupportsCommandExecutionStreaming: true,
            SupportsToolExecutionLifecycle: true);
        await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent("run shell")]))
        {
        }

        var afterTurn = await new ThreadStore(_tempDir).LoadThreadAsync(thread.Id);
        var turn = Assert.Single(afterTurn!.Turns);
        Assert.Equal(TurnStatus.Completed, turn.Status);
        var runningCommand = CommandPayload(turn);
        Assert.Equal("inProgress", runningCommand.Status);
        Assert.Equal("call-shell", runningCommand.CallId);
        Assert.Equal(workingDirectory, runningCommand.WorkingDirectory);
        Assert.NotNull(runningCommand.SessionId);
        if (runInBackground)
        {
            foreach (var followUp in new[] { "second", "third" })
            {
                await foreach (var _ in service.SubmitInputAsync(thread.Id, [new TextContent(followUp)]))
                {
                }
            }
            Assert.DoesNotContain((await service.GetThreadAsync(thread.Id)).Turns, candidate => candidate.Id == turn.Id);
        }

        var deadline = DateTimeOffset.UtcNow.AddSeconds(15);
        CommandExecutionPayload payload;
        do
        {
            await Task.Delay(100);
            payload = CommandPayload((await new ThreadStore(_tempDir).LoadThreadAsync(thread.Id))!.Turns[0]);
        }
        while (payload.Status == "inProgress" && DateTimeOffset.UtcNow < deadline);

        Assert.Equal("completed", payload.Status);
        Assert.Equal(runningCommand.CallId, payload.CallId);
        Assert.Equal(runningCommand.SessionId, payload.SessionId);
        Assert.Equal(0, payload.ExitCode);
        Assert.Contains("after-turn", payload.AggregatedOutput);
    }

    private static CommandExecutionPayload CommandPayload(SessionTurn turn) =>
        Assert.IsType<CommandExecutionPayload>(
            Assert.Single(turn.Items, item => item.Type == ItemType.CommandExecution).Payload);

    private static string SleepCommand() =>
        OperatingSystem.IsWindows() ? "echo started & ping -n 30 127.0.0.1 >nul" : "echo started; sleep 30";

    private sealed class ShellToolSource(ShellTools shellTools) : AIFunctionToolSource
    {
        public override string SourceId => "shell-cancellation-test";

        protected override IEnumerable<AIFunction> CreateFunctions(ToolPlanningContext context)
        {
            yield return GeneratedToolFunctions.ShellTools_Exec(shellTools);
        }
    }

    private sealed class ShellCallingChatClient(
        string command, int? yieldTimeMs = null, bool runInBackground = false, string? workingDir = null) : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, "unused")));

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            if (chatMessages.Any(message => message.Contents.OfType<FunctionResultContent>().Any()))
            {
                yield return new ChatResponseUpdate(ChatRole.Assistant, "done");
                yield break;
            }

            var arguments = new Dictionary<string, object?>
            {
                ["command"] = command,
                ["shell"] = OperatingSystem.IsWindows() ? "cmd" : "sh"
            };
            if (yieldTimeMs is { } yieldTime)
                arguments["yieldTimeMs"] = yieldTime;
            if (runInBackground)
                arguments["runInBackground"] = true;
            if (workingDir is not null)
                arguments["workingDir"] = workingDir;
            yield return new ChatResponseUpdate(ChatRole.Assistant,
            [
                new FunctionCallContent("call-shell", "Exec", arguments)
            ]);
            await Task.CompletedTask;
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
