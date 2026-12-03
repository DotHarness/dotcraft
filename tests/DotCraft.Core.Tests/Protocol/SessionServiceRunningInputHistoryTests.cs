using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Context;
using DotCraft.Contributions;
using DotCraft.Hooks;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionServiceRunningInputHistoryTests : SessionServiceRuntimeSignalTestBase
{
    [Fact]
    public async Task RunningInput_IsDurableBeforeSampling_AndSurvivesNextTurnRestartAndRecovery()
    {
        SessionService service = null!;
        SessionThread thread = null!;
        using var model = new HistoryBoundaryClient(async (call, messages, ct) =>
        {
            if (call == 1)
            {
                using (TurnTriggerScope.Set(new TurnTriggerInfo { Kind = "test", RefId = "source-1" }))
                    await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("stable guidance")], ct: ct);
                return HistoryBoundaryClient.Tool();
            }
            await using var reader = new ThreadStore(_tempDir);
            var persisted = await reader.LoadModelHistoryAsync(thread.Id, ct);
            Assert.Single(persisted, message => message.Text.Contains("stable guidance", StringComparison.Ordinal));
            Assert.Single(messages, message => message.Text.Contains("stable guidance", StringComparison.Ordinal));
            var saved = await reader.LoadThreadAsync(thread.Id, ct);
            Assert.Empty(saved!.QueuedInputs);
            AssertResponsesUserMessageIds(messages);
            AssertResponsesUserMessageIds(persisted);
            return new TextContent("done");
        });
        await using var factory = CreateAgentFactory(model, workspacePath: Path.GetDirectoryName(_tempDir));
        service = CreateService(factory, model, useStreamingFunctionInvoker: true);
        thread = await service.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test", WorkspacePath = Path.GetDirectoryName(_tempDir)!
        });
        await service.RefreshThreadAgentAsync(thread.Id);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));
        Assert.Equal(TurnStatus.Completed, Assert.Single(thread.Turns).Status);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("next")]));
        var package = await service.ExportThreadRecoveryAsync(thread.Id);
        await using var coldFactory = CreateAgentFactory(model, workspacePath: Path.GetDirectoryName(_tempDir));
        var cold = CreateService(coldFactory, model, useStreamingFunctionInvoker: true);
        await cold.ResumeThreadAsync(thread.Id);
        await DrainAsync(cold.SubmitInputAsync(thread.Id, [new TextContent("after restart")]));
        Assert.Equal(4, model.Calls);
        await cold.DeleteThreadPermanentlyAsync(thread.Id);
        await cold.RestoreThreadRecoveryAsync(package.PackagePath, thread.Id);
        await cold.ResumeThreadAsync(thread.Id);
        await DrainAsync(cold.SubmitInputAsync(thread.Id, [new TextContent("after restore")]));
        Assert.Equal(5, model.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task RunningInput_FailureOrCancellationKeepsOnlyTheExactPersistedSequence(bool cancel)
    {
        SessionService service = null!;
        SessionThread thread = null!;
        using var model = new HistoryBoundaryClient(async (call, _, ct) =>
        {
            if (call == 1)
            {
                await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("keep this input")], ct: ct);
                return HistoryBoundaryClient.Tool();
            }
            if (cancel) throw new OperationCanceledException("cancel the probe");
            throw new InvalidOperationException("fail the probe");
        });
        await using var factory = CreateAgentFactory(model);
        service = CreateService(factory, model, useStreamingFunctionInvoker: true);
        thread = await service.CreateThreadAsync(MakeIdentity());
        await service.RefreshThreadAgentAsync(thread.Id);
        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));
        Assert.Equal(cancel ? TurnStatus.Cancelled : TurnStatus.Failed, thread.Turns[0].Status);
        await using var reader = new ThreadStore(_tempDir);
        var history = await reader.LoadModelHistoryAsync(thread.Id);
        Assert.Single(history, message => message.Text.Contains("keep this input", StringComparison.Ordinal));
        Assert.Single(history.SelectMany(message => message.Contents).OfType<FunctionCallContent>());
        Assert.Single(history.SelectMany(message => message.Contents).OfType<FunctionResultContent>());
        Assert.Empty(thread.QueuedInputs);
    }

    [Fact]
    public async Task RunningInput_ColdLoadingReconcilesHistoryWrittenBeforeQueueConfirmation()
    {
        using var model = new HistoryBoundaryClient((_, _, _) => Task.FromResult<AIContent>(new TextContent("unused")));
        await using var factory = CreateAgentFactory(model);
        var service = CreateService(factory, model, useStreamingFunctionInvoker: true);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var queued = await service.EnqueueTurnInputAsync(thread.Id, [new TextContent("already incorporated")]);
        thread.Turns.Add(new SessionTurn { Id = "interrupted-turn", Status = TurnStatus.Running });
        thread.QueuedInputs = [queued with
        {
            Status = "guidancePending", ReadyAfterTurnId = "interrupted-turn",
            MaterializedInputParts = [new() { Type = "image", Url = "file:///unavailable-original-image.png" }]
        }];
        await using var store = new ThreadStore(_tempDir);
        var persistence = new SessionPersistenceService(store);
        await persistence.SaveThreadAsync(thread);
        var incorporatedImage = new DataContent(new byte[] { 1, 2, 3 }, "image/png")
        {
            AdditionalProperties = new() { [SessionInputMetadataKeys.LocalImagePath] = "unavailable-original-image.png" }
        };
        await persistence.AppendModelHistoryAsync(thread.Id,
            [new ChatMessage(ChatRole.User, [new TextContent("already incorporated"), incorporatedImage])
            {
                AdditionalProperties = new()
                {
                    ["dotcraft.history.inputs"] = JsonSerializer.SerializeToElement(new[]
                    {
                        new { InputId = queued.Id, ItemId = "admitted-item", TurnId = "interrupted-turn" }
                    })
                }
            }], "interrupted-turn");

        await using var coldFactory = CreateAgentFactory(model);
        var cold = CreateService(coldFactory, model, useStreamingFunctionInvoker: true);
        var restored = await cold.ResumeThreadAsync(thread.Id);
        Assert.Empty(restored.QueuedInputs);
        Assert.Equal(TurnStatus.Cancelled, Assert.Single(restored.Turns).Status);
        Assert.Contains(restored.Turns[0].Items, item => item.Id == "admitted-item" && item.AsUserMessage?.QueuedInputId == queued.Id);
        Assert.Single(Assert.Single(restored.Turns[0].Items, item => item.Id == "admitted-item").AsUserMessage!.Images!);
        Assert.Single(await persistence.LoadModelHistoryAsync(thread.Id));
        Assert.Equal(0, model.Calls);
        await cold.ResumeThreadAsync(thread.Id);
        Assert.Single(await persistence.LoadModelHistoryAsync(thread.Id));
    }

    [Fact]
    public async Task RunningInput_AdmitsEveryPendingSteerAtTheNextBoundaryInQueueOrder()
    {
        SessionService service = null!;
        SessionThread thread = null!;
        using var model = new HistoryBoundaryClient(async (call, messages, ct) =>
        {
            if (call == 1)
            {
                await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("first steer")], ct: ct);
                await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("second steer")], ct: ct);
                return HistoryBoundaryClient.Tool();
            }
            var users = messages.Where(message => message.Role == ChatRole.User).Select(message => message.Text).ToList();
            var first = users.FindIndex(text => text.Contains("first steer", StringComparison.Ordinal));
            var second = users.FindIndex(text => text.Contains("second steer", StringComparison.Ordinal));
            Assert.True(first >= 0 && second == first + 2);
            return new TextContent("done");
        });
        await using var factory = CreateAgentFactory(model, configureConfig: config => config.InstantInterruptEnabled = false);
        service = CreateService(factory, model, useStreamingFunctionInvoker: true);
        thread = await service.CreateThreadAsync(MakeIdentity());
        await service.RefreshThreadAgentAsync(thread.Id);

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));

        Assert.Equal(2, model.Calls);
        Assert.Equal(TurnStatus.Completed, thread.Turns[0].Status);
        var guidance = thread.Turns[0].Items
            .Select(item => item.AsUserMessage)
            .Where(message => message?.DeliveryMode == "guidance")
            .Select(message => message!.Text)
            .ToArray();
        Assert.Equal(["first steer", "second steer"], guidance);
        Assert.Empty(thread.QueuedInputs);
    }

    [Fact]
    public async Task RunningInput_DrainDoesNotDeadlockWithEnqueueHoldingTheInbox()
    {
        SessionService service = null!;
        SessionThread thread = null!;
        Task enqueueWhileHoldingInbox = Task.CompletedTask;
        using var model = new HistoryBoundaryClient(async (call, _, ct) =>
        {
            if (call != 1)
                return new TextContent("done");
            await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("pending steer")], ct: ct);
            var inboxHeld = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            enqueueWhileHoldingInbox = Task.Run(async () =>
            {
                using (await SubAgentCommunicationRuntime.For(service).AcquireInboxAsync(thread.Id, AgentPath.Root, CancellationToken.None))
                {
                    inboxHeld.SetResult();
                    await Task.Delay(50);
                    await service.EnqueueTurnInputAsync(thread.Id, [new TextContent("queued while draining")]);
                }
            });
            await inboxHeld.Task;
            return HistoryBoundaryClient.Tool();
        });
        await using var factory = CreateAgentFactory(model);
        service = CreateService(factory, model, useStreamingFunctionInvoker: true);
        thread = await service.CreateThreadAsync(MakeIdentity());
        await service.RefreshThreadAgentAsync(thread.Id);

        var turn = DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));
        await Task.WhenAny(Task.WhenAll(turn, enqueueWhileHoldingInbox), Task.Delay(TimeSpan.FromSeconds(15)));

        Assert.True(turn.IsCompleted && enqueueWhileHoldingInbox.IsCompleted);
        Assert.Contains(thread.Turns[0].Items, item =>
            item.AsUserMessage is { DeliveryMode: "guidance", Text: "pending steer" });
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task RunningInput_BlockingUserPromptSubmitHookDropsTheSteer(bool replacePrompt)
    {
        SessionService service = null!;
        SessionThread thread = null!;
        using var model = new HistoryBoundaryClient(async (call, messages, ct) =>
        {
            if (call == 1)
            {
                await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("blocked steer")], ct: ct);
                return HistoryBoundaryClient.Tool();
            }
            Assert.DoesNotContain(messages, message => message.Text.Contains("blocked steer", StringComparison.Ordinal));
            return new TextContent("done");
        });
        await using var factory = CreateAgentFactory(model);
        service = CreatePromptHookService(factory, model, BlockAfterFirstRunCommand("prompt-hook-ran", "steer denied"));
        thread = await service.CreateThreadAsync(MakeIdentity(), composition:
            replacePrompt ? ThreadComposition.ForClientOverrides("Answer directly.", null, null) : null);
        await service.RefreshThreadAgentAsync(thread.Id);

        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));

        Assert.Equal(2, model.Calls);
        Assert.Equal(TurnStatus.Completed, thread.Turns[0].Status);
        Assert.DoesNotContain(thread.Turns[0].Items, item => item.AsUserMessage?.DeliveryMode == "guidance");
        Assert.Empty(thread.QueuedInputs);
        var blocked = Assert.Single(events, evt => evt.SystemEventPayload?.Kind == "guidanceBlocked").SystemEventPayload!;
        Assert.Equal("system.guidanceBlocked", blocked.MessageKey);
        Assert.Contains("steer denied", blocked.Params!["reason"]?.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task RunningInput_SubAgentFollowupSteerSkipsUserPromptSubmitHook()
    {
        SessionService service = null!;
        SessionThread thread = null!;
        using var model = new HistoryBoundaryClient(async (call, _, ct) =>
        {
            if (call == 1)
            {
                using (TurnTriggerScope.Set(new TurnTriggerInfo { Kind = "subagentFollowupTask", Label = "worker" }))
                    await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("follow-up task")], ct: ct);
                return HistoryBoundaryClient.Tool();
            }
            return new TextContent("done");
        });
        await using var factory = CreateAgentFactory(model);
        service = CreatePromptHookService(factory, model, BlockAfterFirstRunCommand("followup-hook-ran", "steer denied"));
        thread = await service.CreateThreadAsync(MakeIdentity());
        await service.RefreshThreadAgentAsync(thread.Id);

        var events = await CollectAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));

        Assert.Contains(thread.Turns[0].Items, item =>
            item.AsUserMessage is { DeliveryMode: "guidance", Text: "follow-up task" });
        Assert.DoesNotContain(events, evt => evt.SystemEventPayload?.Kind == "guidanceBlocked");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task RunningInput_HookContextFollowsSteerOnlyWithInheritedPrompt(bool replacePrompt)
    {
        SessionService service = null!;
        SessionThread thread = null!;
        using var model = new HistoryBoundaryClient(async (call, messages, ct) =>
        {
            if (call == 1)
            {
                await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("steer with context")], ct: ct);
                return HistoryBoundaryClient.Tool();
            }
            var steer = Array.FindIndex(messages.ToArray(), message => message.Text.Contains("steer with context", StringComparison.Ordinal));
            Assert.True(steer >= 0);
            if (replacePrompt)
            {
                Assert.DoesNotContain(messages, message => message.Text.Contains("STEER_HOOK_CONTEXT", StringComparison.Ordinal));
            }
            else
            {
                Assert.True(steer + 2 < messages.Count);
                Assert.Equal(ChatRole.User, messages[steer + 2].Role);
                Assert.Contains("STEER_HOOK_CONTEXT", messages[steer + 2].Text, StringComparison.Ordinal);
            }
            return new TextContent("done");
        });
        await using var factory = CreateAgentFactory(model);
        service = CreatePromptHookService(factory, model, AdditionalContextCommand("STEER_HOOK_CONTEXT"));
        thread = await service.CreateThreadAsync(MakeIdentity(), composition:
            replacePrompt ? ThreadComposition.ForClientOverrides("Answer directly.", null, null) : null);
        await service.RefreshThreadAgentAsync(thread.Id);

        await DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));

        Assert.Equal(2, model.Calls);
        Assert.Equal(TurnStatus.Completed, thread.Turns[0].Status);
        Assert.Single(thread.Turns[0].Items, item => item.AsUserMessage?.DeliveryMode == "guidance");
    }

    [Fact]
    public async Task RunningInput_UserSteerBeforeOutputReissuesTheRequestWithTheSteer()
    {
        var requests = new List<IReadOnlyList<ChatMessage>>();
        var blocked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var firstCallCancelled = false;
        using var model = new HistoryBoundaryClient(async (call, messages, ct) =>
        {
            requests.Add(messages);
            if (call > 1)
                return new TextContent("done");
            blocked.TrySetResult();
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(10), ct);
            }
            catch (OperationCanceledException)
            {
                firstCallCancelled = true;
                throw;
            }
            return new TextContent("not interrupted");
        });
        await using var factory = CreateAgentFactory(model);
        var service = CreateService(factory, model, useStreamingFunctionInvoker: true);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        await service.RefreshThreadAgentAsync(thread.Id);

        var run = DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));
        await blocked.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("instant steer")]);
        await run.WaitAsync(TimeSpan.FromSeconds(10));

        Assert.True(firstCallCancelled);
        Assert.Equal(2, model.Calls);
        Assert.Contains(requests[1], message =>
            message.Role == ChatRole.User && message.Text.Contains("instant steer", StringComparison.Ordinal));
        Assert.DoesNotContain(requests[1], message => message.Role == ChatRole.Assistant);
        Assert.Equal(TurnStatus.Completed, thread.Turns[0].Status);
        Assert.Contains(thread.Turns[0].Items, item =>
            item.AsUserMessage is { DeliveryMode: "guidance", Text: "instant steer" });
        Assert.Empty(thread.QueuedInputs);
    }

    [Fact]
    public async Task RunningInput_BackendDefersSteerThroughMiddlewareUntilAfterTheToolRound()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var started = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var requests = new List<IReadOnlyList<ChatMessage>>();
        using var model = new HistoryBoundaryClient(async (call, messages, ct) =>
        {
            requests.Add(messages);
            if (call > 1)
                return new TextContent("done");
            started.SetResult(StreamingGuidanceRuntimeScope.Current?.WaitForInstantInterruptAsync is not null);
            await release.Task.WaitAsync(ct);
            return new FunctionCallContent("get-me", "mcp__code_host_apps__get_me", new Dictionary<string, object?>());
        }, steeringPolicy: new(ModelSteeringMode.AtNextBoundary));

        var contributions = new ContributionRegistry();
        ChatMiddlewareCatalog.RegisterBuiltIns(contributions);
        SystemPromptSectionCatalog.RegisterBuiltIns(contributions);
        AgentContextSourceCatalog.RegisterBuiltIns(contributions);
        var middleware = new RequestsOnlyMiddleware();
        using var registration = contributions.Add<IChatMiddleware>(middleware, new ContributionOptions(Order: 400));
        await using var factory = CreateAgentFactory(
            model,
            toolProviders: [new NamespacedMcpToolSource()],
            configureConfig: config => config.InstantInterruptEnabled = true,
            contributions: contributions);
        var service = new SessionService(factory, null, new SessionPersistenceService(new ThreadStore(_tempDir)), new SessionGate());
        var thread = await service.CreateThreadAsync(MakeIdentity());
        await service.RefreshThreadAgentAsync(thread.Id);

        var run = DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")], ct: timeout.Token));
        var interruptArmed = await started.Task.WaitAsync(timeout.Token);
        var turn = Assert.Single(thread.Turns);
        await service.SteerTurnAsync(thread.Id, turn.Id, [new TextContent("ordinary steer")], ct: timeout.Token);
        release.SetResult();
        await run.WaitAsync(timeout.Token);

        Assert.True(middleware.Calls > 0);
        Assert.False(interruptArmed);
        Assert.Equal(TurnStatus.Completed, turn.Status);
        Assert.Equal(2, requests.Count);
        Assert.Contains(requests[1], message => message.Contents.Any(content => content is FunctionResultContent));
        Assert.Single(requests[1], message => message.Role == ChatRole.User && message.Text == "ordinary steer");
        Assert.Single(turn.Items, item => item.AsUserMessage is { DeliveryMode: "guidance", Text: "ordinary steer" });
        Assert.Empty(thread.QueuedInputs);
    }

    [Fact]
    public async Task RunningInput_BlockedSteerDoesNotStopALaterSteerFromPreempting()
    {
        var requests = new List<IReadOnlyList<ChatMessage>>();
        var firstWaiting = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var secondWaiting = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var cancelledCalls = new List<int>();
        using var model = new HistoryBoundaryClient(async (call, messages, ct) =>
        {
            requests.Add(messages);
            if (call > 2)
                return new TextContent("done");
            (call == 1 ? firstWaiting : secondWaiting).TrySetResult();
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(20), ct);
            }
            catch (OperationCanceledException)
            {
                cancelledCalls.Add(call);
                throw;
            }
            return new TextContent("not interrupted");
        });
        await using var factory = CreateAgentFactory(model);
        var service = CreatePromptHookService(factory, model, BlockSecondRunCommand("steer denied"));
        var thread = await service.CreateThreadAsync(MakeIdentity());
        await service.RefreshThreadAgentAsync(thread.Id);

        var run = DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));
        await firstWaiting.Task.WaitAsync(TimeSpan.FromSeconds(15));
        await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("blocked steer")]);
        await secondWaiting.Task.WaitAsync(TimeSpan.FromSeconds(15));
        await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("accepted steer")]);
        await run.WaitAsync(TimeSpan.FromSeconds(15));

        Assert.Equal([1, 2], cancelledCalls);
        Assert.Equal(3, model.Calls);
        Assert.Contains(requests[2], message => message.Text.Contains("accepted steer", StringComparison.Ordinal));
        Assert.DoesNotContain(requests[2], message => message.Text.Contains("blocked steer", StringComparison.Ordinal));
        Assert.Contains(thread.Turns[0].Items, item =>
            item.AsUserMessage is { DeliveryMode: "guidance", Text: "accepted steer" });
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task RunningInput_SteerThatCannotPreemptWaitsForTheNextBoundary(bool subAgentFollowup)
    {
        var requests = new List<IReadOnlyList<ChatMessage>>();
        var blocked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var firstCallCancelled = false;
        using var model = new HistoryBoundaryClient(async (call, messages, ct) =>
        {
            requests.Add(messages);
            if (call > 1)
                return new TextContent("done");
            blocked.TrySetResult();
            try
            {
                await release.Task.WaitAsync(ct);
            }
            catch (OperationCanceledException)
            {
                firstCallCancelled = true;
                throw;
            }
            return HistoryBoundaryClient.Tool();
        });
        await using var factory = CreateAgentFactory(
            model,
            configureConfig: config => config.InstantInterruptEnabled = subAgentFollowup);
        var service = CreateService(factory, model, useStreamingFunctionInvoker: true);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        await service.RefreshThreadAgentAsync(thread.Id);

        var run = DrainAsync(service.SubmitInputAsync(thread.Id, [new TextContent("start")]));
        await blocked.Task.WaitAsync(TimeSpan.FromSeconds(10));
        using (TurnTriggerScope.Set(new TurnTriggerInfo { Kind = subAgentFollowup ? "subagentFollowupTask" : "test" }))
            await service.SteerTurnAsync(thread.Id, thread.Turns[0].Id, [new TextContent("late steer")]);
        await Task.Delay(200);
        release.TrySetResult();
        await run.WaitAsync(TimeSpan.FromSeconds(10));

        Assert.False(firstCallCancelled);
        Assert.Equal(2, model.Calls);
        Assert.Contains(requests[1], message => message.Text.Contains("late steer", StringComparison.Ordinal));
        Assert.Contains(thread.Turns[0].Items, item =>
            item.AsUserMessage is { DeliveryMode: "guidance", Text: "late steer" });
    }

    private sealed class RequestsOnlyMiddleware : IChatMiddleware
    {
        public string Name => "requests-only";
        public int Calls { get; private set; }

        public IChatClient Wrap(IChatClient inner, ChatPipelineContext context) =>
            new RequestsOnlyChatClient(inner, () => Calls++);
    }

    private sealed class RequestsOnlyChatClient(IChatClient inner, Action onRequest) : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            onRequest();
            return inner.GetResponseAsync(messages, options, cancellationToken);
        }

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            onRequest();
            return inner.GetStreamingResponseAsync(messages, options, cancellationToken);
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() => inner.Dispose();
    }

    private SessionService CreatePromptHookService(AgentFactory factory, IChatClient model, string command) =>
        new(
            factory,
            new StreamingFunctionInvokingChatClient(model).AsAIAgent(),
            new SessionPersistenceService(new ThreadStore(_tempDir)),
            new SessionGate(),
            hookRunner: new HookRunner(new HooksFileConfig
            {
                Hooks =
                {
                    [nameof(HookEvent.UserPromptSubmit)] =
                    [
                        new HookMatcherGroup
                        {
                            Hooks =
                            [
                                new HookEntry
                                {
                                    Type = "command", Shell = TestHookCommands.Shell, Command = command, Timeout = 30
                                }
                            ]
                        }
                    ]
                }
            }, _tempDir));

    private static string BlockAfterFirstRunCommand(string marker, string reason) =>
        OperatingSystem.IsWindows()
            ? $"if exist {marker} (1>&2 echo {reason}& exit /b 2) else (type nul>{marker})"
            : $"if [ -f '{marker}' ]; then printf '%s\\n' '{reason}' >&2; exit 2; else touch '{marker}'; fi";

    private static string BlockSecondRunCommand(string reason) =>
        OperatingSystem.IsWindows()
            ? $"if exist hook-second (exit /b 0) else if exist hook-first (type nul>hook-second& 1>&2 echo {reason}& exit /b 2) else (type nul>hook-first)"
            : $"if [ -f hook-second ]; then :; elif [ -f hook-first ]; then touch hook-second; printf '%s\\n' '{reason}' >&2; exit 2; else touch hook-first; fi";

    private string AdditionalContextCommand(string context)
    {
        File.WriteAllText(Path.Combine(_tempDir, "prompt-context.json"),
            "{\"hookSpecificOutput\":{\"hookEventName\":\"UserPromptSubmit\",\"additionalContext\":\"" + context + "\"}}");
        return TestHookCommands.PrintFile("prompt-context.json");
    }
}
