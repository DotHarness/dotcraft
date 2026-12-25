using System.Collections.Concurrent;
using System.Text.Json;
using DotCraft.Commands.Core;
using DotCraft.Modules;
using DotCraft.Sessions;
using DotCraft.Sessions.Wire;
using DotCraft.Tests.Sessions.Protocol.AppServer;
using Xunit;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

public sealed class ThreadRuntimeNotificationCoordinatorTests
{
    [Fact]
    public async Task ApplySnapshot_DeliversCreationAndRuntimeInOrderWithoutConcurrentWrites()
    {
        var transport = new BlockingFirstWriteTransport();
        var activeTransports = new ConcurrentDictionary<IAppServerTransport, AppServerConnection>();
        Assert.True(activeTransports.TryAdd(transport, new AppServerConnection()));
        var coordinator = new ThreadRuntimeNotificationCoordinator();
        var firstTurn = new SessionTurn
        {
            Id = "turn-1",
            ThreadId = "thread-1",
            Status = TurnStatus.Running,
            StartedAt = DateTimeOffset.Parse("2026-08-25T00:00:00Z")
        };

        var thread = new SessionThread { Id = firstTurn.ThreadId, WorkspacePath = Path.GetTempPath() };
        coordinator.BroadcastListChange(Contract.AppServerRpc.ThreadStarted.Name, new Contract.ThreadNotification
        {
            Thread = AppServerContractMapper.ToContract(thread.ToWire())
        }, activeTransports, static (_, _) => true);
        thread.Turns.Add(firstTurn);
        Assert.True(coordinator.ApplySnapshot(
            firstTurn.ThreadId,
            ThreadSummaryRuntime.FromThread(thread),
            activeTransports,
            static _ => true));
        await transport.FirstWriteObserved.Task.WaitAsync(TimeSpan.FromSeconds(5));

        firstTurn.Status = TurnStatus.Completed;
        Assert.True(coordinator.ApplySnapshot(
            firstTurn.ThreadId,
            ThreadSummaryRuntime.FromThread(thread),
            activeTransports,
            static _ => true));

        var followUpTurn = new SessionTurn
        {
            Id = "turn-2",
            ThreadId = firstTurn.ThreadId,
            Status = TurnStatus.Running,
            StartedAt = DateTimeOffset.Parse("2026-08-25T00:01:00Z")
        };
        thread.Turns.Add(followUpTurn);
        Assert.True(coordinator.ApplySnapshot(
            followUpTurn.ThreadId,
            ThreadSummaryRuntime.FromThread(thread),
            activeTransports,
            static _ => true));

        transport.ReleaseFirstWrite.TrySetResult();
        await coordinator.CompleteAsync();

        Assert.Equal(1, transport.MaxConcurrentWrites);
        Assert.Collection(
            transport.Writes,
            created => Assert.Equal("thread/started", created.GetProperty("method").GetString()),
            first => AssertRuntime(first, running: true, activeTurnId: "turn-1"),
            second => AssertRuntime(second, running: false, activeTurnId: null),
            third => AssertRuntime(third, running: true, activeTurnId: "turn-2"));
    }

    [Fact]
    public async Task ListChanges_KeepTheirOrderWithoutWaitingForAnotherConnection()
    {
        var requester = new RecordingTransport();
        var slowObserver = new BlockingFirstWriteTransport();
        var observerRestored = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var fastObserver = new RecordingTransport(notification =>
        {
            if (notification.GetProperty("method").GetString() == "thread/unarchived")
                observerRestored.TrySetResult();
        });
        var activeTransports = new ConcurrentDictionary<IAppServerTransport, AppServerConnection>
        {
            [requester] = new AppServerConnection(),
            [slowObserver] = new AppServerConnection(),
            [fastObserver] = new AppServerConnection()
        };
        var coordinator = new ThreadRuntimeNotificationCoordinator();
        var responseWritten = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var archive = ThreadLifecycleNotification.For("thread-1", ThreadStatus.Archived);
        var restore = ThreadLifecycleNotification.For("thread-1", ThreadStatus.Active);

        try
        {
            coordinator.BroadcastListChange(archive.Method, archive.Params, activeTransports,
                static (_, _) => true, requester, responseWritten.Task);
            await slowObserver.FirstWriteObserved.Task.WaitAsync(TimeSpan.FromSeconds(5));

            coordinator.BroadcastListChange(restore.Method, restore.Params, activeTransports, static (_, _) => true);
            await observerRestored.Task.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.Empty(requester.Writes);
        }
        finally
        {
            responseWritten.TrySetResult();
            slowObserver.ReleaseFirstWrite.TrySetResult();
            await coordinator.CompleteAsync().WaitAsync(TimeSpan.FromSeconds(5));
        }

        foreach (var writes in new[] { requester.Writes, slowObserver.Writes, fastObserver.Writes })
            Assert.Equal(["thread/archived", "thread/unarchived"],
                writes.Select(message => message.GetProperty("method").GetString()!).ToArray());
    }

    [Fact]
    public async Task Rename_DoesNotOvertakeAnInFlightResumeSnapshot()
    {
        const int blockedResumeId = 3;
        const string oldTitle = "Original title";
        const string newTitle = "Updated title";
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        using var harness = new AppServerTestHarness();
        using var initialized = await harness.InitializeAsync().WaitAsync(deadline.Token);
        AppServerTestHarness.AssertIsSuccessResponse(initialized);
        var thread = await harness.Service.CreateThreadAsync(harness.Identity, displayName: oldTitle, ct: deadline.Token);
        var responseProjected = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseResponse = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var queuedMarkerWritten = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var renameWritten = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var transport = new RecordingTransport(
            onWrite: message =>
            {
                if (!message.TryGetProperty("method", out var method))
                    return;
                if (method.GetString() == "thread/deleted")
                    queuedMarkerWritten.TrySetResult();
                else if (method.GetString() == "thread/renamed")
                    renameWritten.TrySetResult();
            },
            beforeWrite: async message =>
            {
                if (!message.TryGetProperty("id", out var id) || id.GetInt32() != blockedResumeId)
                    return;
                responseProjected.TrySetResult();
                await releaseResponse.Task.WaitAsync(deadline.Token);
            });
        var connection = new AppServerConnection();
        var handler = new AppServerRequestHandler(
            harness.Service, connection, transport,
            new ModuleRegistryChannelListContributor(new ModuleRegistry()), new AppServerConnectionServices
            {
                ServerVersion = "test",
                CommandRegistry = CommandRegistry.CreateDefault(".craft")
            });
        var ready = await handler.HandleRequestAsync(InMemoryTransport.BuildRequest("initialize",
            new { clientInfo = new { name = "test-client", version = "1.0" } }), deadline.Token);
        Assert.NotNull(ready);
        Assert.True(handler.HandleNotification(InMemoryTransport.BuildNotification("initialized")));

        var activeTransports = new ConcurrentDictionary<IAppServerTransport, AppServerConnection> { [transport] = connection };
        var coordinator = new ThreadRuntimeNotificationCoordinator();
        harness.Service.ThreadRenamedForBroadcast = renamed => coordinator.BroadcastListChange(
            Contract.AppServerRpc.ThreadRenamed.Name,
            new Contract.ThreadRenamedNotification { ThreadId = renamed.Id, DisplayName = renamed.DisplayName! },
            activeTransports, static (_, _) => true);
        var payload = new { threadId = thread.Id };
        await handler.HandleRequestAsync(InMemoryTransport.BuildRequest("thread/resume", payload, id: 2), deadline.Token);
        Assert.True(connection.HasSubscription(thread.Id));
        var resume = handler.HandleRequestAsync(InMemoryTransport.BuildRequest("thread/resume", payload, id: blockedResumeId), deadline.Token);

        try
        {
            await responseProjected.Task.WaitAsync(deadline.Token);
            await harness.ExecuteRequestAsync(harness.BuildRequest("thread/rename",
                new { threadId = thread.Id, displayName = newTitle }), deadline.Token);
            using var renameResponse = await harness.Transport.ReadNextSentAsync().WaitAsync(deadline.Token);
            AppServerTestHarness.AssertIsSuccessResponse(renameResponse);

            // Drain the connection queue while the response is blocked so a rename that bypassed the observation cannot pass by scheduling luck.
            coordinator.BroadcastListChange(Contract.AppServerRpc.ThreadDeleted.Name,
                new Contract.ThreadDeletedNotification { ThreadId = "unrelated-thread" }, activeTransports, static (_, _) => true);
            await queuedMarkerWritten.Task.WaitAsync(deadline.Token);
            releaseResponse.TrySetResult();
            await resume.WaitAsync(deadline.Token);
            await renameWritten.Task.WaitAsync(deadline.Token);
        }
        finally
        {
            releaseResponse.TrySetResult();
            connection.CancelAllSubscriptions();
            await coordinator.CompleteAsync().WaitAsync(deadline.Token);
        }

        var observed = transport.Writes.Where(message =>
            message.TryGetProperty("id", out var id) && id.GetInt32() == blockedResumeId
            || message.TryGetProperty("method", out var method) && method.GetString() == "thread/renamed");
        Assert.Collection(observed,
            response =>
            {
                Assert.Equal(blockedResumeId, response.GetProperty("id").GetInt32());
                Assert.Equal(oldTitle, response.GetProperty("result").GetProperty("thread").GetProperty("displayName").GetString());
            },
            notification =>
            {
                Assert.Equal("thread/renamed", notification.GetProperty("method").GetString());
                Assert.Equal(newTitle, notification.GetProperty("params").GetProperty("displayName").GetString());
            });
    }

    [Fact]
    public async Task Rename_UsesWorkspaceDeliveryAfterTheObserverUnsubscribes()
    {
        const string newTitle = "Updated title";
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        using var harness = new AppServerTestHarness();
        await using var store = new ThreadStore(Path.Combine(harness.Identity.WorkspacePath, "rename"));
        var service = new BlockingObservationService(store);
        var thread = await service.CreateThreadAsync(harness.Identity, displayName: "Original title", ct: deadline.Token);
        var renameWritten = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        var transport = new RecordingTransport(message =>
        {
            if (message.TryGetProperty("method", out var method) && method.GetString() == "thread/renamed")
                renameWritten.TrySetResult(message.GetProperty("params"));
        });
        var connection = new AppServerConnection();
        var handler = new AppServerRequestHandler(service, connection, transport,
            new ModuleRegistryChannelListContributor(new ModuleRegistry()), new AppServerConnectionServices
            {
                ServerVersion = "test",
                CommandRegistry = CommandRegistry.CreateDefault(".craft")
            });
        await handler.HandleRequestAsync(InMemoryTransport.BuildRequest("initialize",
            new { clientInfo = new { name = "test-client", version = "1.0" } }), deadline.Token);
        Assert.True(handler.HandleNotification(InMemoryTransport.BuildNotification("initialized")));

        var activeTransports = new ConcurrentDictionary<IAppServerTransport, AppServerConnection> { [transport] = connection };
        var coordinator = new ThreadRuntimeNotificationCoordinator();
        service.ThreadRenamedForBroadcast = renamed => coordinator.BroadcastListChange(
            Contract.AppServerRpc.ThreadRenamed.Name,
            new Contract.ThreadRenamedNotification { ThreadId = renamed.Id, DisplayName = renamed.DisplayName! },
            activeTransports, static (_, _) => true);
        var payload = new { threadId = thread.Id };
        await handler.HandleRequestAsync(InMemoryTransport.BuildRequest("thread/resume", payload, id: 2), deadline.Token);
        Assert.True(connection.HasSubscription(thread.Id));

        try
        {
            await service.RenameThreadAsync(thread.Id, newTitle, deadline.Token);
            await service.RefreshStarted.Task.WaitAsync(deadline.Token);
            Assert.NotNull(await handler.HandleRequestAsync(
                InMemoryTransport.BuildRequest("thread/unsubscribe", payload, id: 3), deadline.Token));
            Assert.False(connection.HasSubscription(thread.Id));
            service.ReleaseRefresh.TrySetResult();

            var delivered = await Task.WhenAny(renameWritten.Task, connection.Closed).WaitAsync(deadline.Token);
            Assert.Same(renameWritten.Task, delivered);
            var notification = await renameWritten.Task;
            Assert.Equal(thread.Id, notification.GetProperty("threadId").GetString());
            Assert.Equal(newTitle, notification.GetProperty("displayName").GetString());
            Assert.False(connection.IsClosed);

            var list = Assert.IsType<Contract.ThreadListResult>(await handler.HandleRequestAsync(
                InMemoryTransport.BuildRequest("thread/list", new { identity = harness.Identity }, id: 4), deadline.Token));
            Assert.Equal(newTitle, Assert.Single(list.Data, candidate => candidate.Id == thread.Id).DisplayName);
        }
        finally
        {
            service.ReleaseRefresh.TrySetResult();
            connection.CancelAllSubscriptions();
            await coordinator.CompleteAsync().WaitAsync(deadline.Token);
        }
    }

    [Fact]
    public async Task ApplySnapshot_ForwardsWaitsAndTheirRemoval()
    {
        var transport = new RecordingTransport();
        var activeTransports = new ConcurrentDictionary<IAppServerTransport, AppServerConnection>();
        Assert.True(activeTransports.TryAdd(transport, new AppServerConnection()));
        var coordinator = new ThreadRuntimeNotificationCoordinator();
        const string threadId = "thread-1";
        Assert.True(coordinator.ApplySnapshot(
            threadId,
            new ThreadSummaryRuntime { WaitingOnPlanConfirmation = true },
            activeTransports,
            static _ => true));
        Assert.True(coordinator.ApplySnapshot(
            threadId,
            new ThreadSummaryRuntime { WaitingOnTerminal = true },
            activeTransports,
            static _ => true));
        Assert.True(coordinator.ApplySnapshot(
            threadId,
            new ThreadSummaryRuntime(),
            activeTransports,
            static _ => true));
        await coordinator.CompleteAsync();

        Assert.Collection(
            transport.Writes,
            first => Assert.True(RuntimeOf(first).GetProperty("waitingOnPlanConfirmation").GetBoolean()),
            second =>
            {
                AssertRuntime(second, running: false, activeTurnId: null);
                Assert.False(RuntimeOf(second).GetProperty("waitingOnPlanConfirmation").GetBoolean());
                Assert.True(RuntimeOf(second).GetProperty("waitingOnTerminal").GetBoolean());
            },
            third => Assert.False(RuntimeOf(third).GetProperty("waitingOnTerminal").GetBoolean()));
    }

    private static JsonElement RuntimeOf(JsonElement notification) =>
        notification.GetProperty("params").GetProperty("runtime");

    private static void AssertRuntime(JsonElement notification, bool running, string? activeTurnId)
    {
        Assert.Equal("thread/status/changed", notification.GetProperty("method").GetString());
        var parameters = notification.GetProperty("params");
        Assert.Equal("thread-1", parameters.GetProperty("threadId").GetString());
        var runtime = parameters.GetProperty("runtime");
        Assert.Equal(running, runtime.GetProperty("running").GetBoolean());
        if (activeTurnId is null)
            Assert.False(runtime.TryGetProperty("activeTurnId", out _));
        else
            Assert.Equal(activeTurnId, runtime.GetProperty("activeTurnId").GetString());
    }

    private sealed class BlockingObservationService(ThreadStore store) : TestableSessionService(store), ISessionService
    {
        public TaskCompletionSource RefreshStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource ReleaseRefresh { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        async Task<ThreadObservation> ISessionService.ObserveThreadAsync(
            string threadId, ThreadObservationView view, IReadOnlyList<DotCraft.Tools.ToolName>? summaryTools, CancellationToken ct)
        {
            var observation = await ObserveThreadAsync(threadId, view, summaryTools, ct);
            var refresh = observation.Refresh;
            observation.Refresh = async (nextView, tools, respond, refreshCt, selection) =>
            {
                RefreshStarted.TrySetResult();
                await ReleaseRefresh.Task.WaitAsync(refreshCt);
                await refresh(nextView, tools, respond, refreshCt, selection);
            };
            return observation;
        }
    }

    private sealed class RecordingTransport(
        Action<JsonElement>? onWrite = null, Func<JsonElement, Task>? beforeWrite = null) : IAppServerTransport
    {
        private readonly object _writesGate = new();

        public List<JsonElement> Writes { get; } = [];

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        public Task<AppServerIncomingMessage?> ReadMessageAsync(CancellationToken ct = default) =>
            Task.FromResult<AppServerIncomingMessage?>(null);

        public async Task WriteMessageAsync(object message, CancellationToken ct = default)
        {
            var notification = JsonSerializer.SerializeToElement(message, SessionWireJsonOptions.Default);
            if (beforeWrite is not null)
                await beforeWrite(notification);
            lock (_writesGate)
                Writes.Add(notification);
            onWrite?.Invoke(notification);
        }

        public Task<AppServerPendingClientRequest> StartClientRequestAsync(
            string method,
            object? @params,
            CancellationToken ct = default,
            TimeSpan? timeout = null) =>
            Task.FromException<AppServerPendingClientRequest>(new NotSupportedException());
    }

    private sealed class BlockingFirstWriteTransport : IAppServerTransport
    {
        private readonly object _writesGate = new();
        private int _concurrentWrites;

        public List<JsonElement> Writes { get; } = [];

        public int MaxConcurrentWrites { get; private set; }

        public TaskCompletionSource FirstWriteObserved { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        public TaskCompletionSource ReleaseFirstWrite { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        public Task<AppServerIncomingMessage?> ReadMessageAsync(CancellationToken ct = default) =>
            Task.FromResult<AppServerIncomingMessage?>(null);

        public async Task WriteMessageAsync(object message, CancellationToken ct = default)
        {
            var concurrentWrites = Interlocked.Increment(ref _concurrentWrites);
            MaxConcurrentWrites = Math.Max(MaxConcurrentWrites, concurrentWrites);
            var notification = JsonSerializer.SerializeToElement(message, SessionWireJsonOptions.Default);
            int writeCount;
            lock (_writesGate)
            {
                Writes.Add(notification);
                writeCount = Writes.Count;
            }

            if (writeCount == 1)
            {
                FirstWriteObserved.TrySetResult();
                await ReleaseFirstWrite.Task.WaitAsync(ct);
            }

            Interlocked.Decrement(ref _concurrentWrites);
        }

        public Task<AppServerPendingClientRequest> StartClientRequestAsync(
            string method,
            object? @params,
            CancellationToken ct = default,
            TimeSpan? timeout = null) =>
            Task.FromException<AppServerPendingClientRequest>(new NotSupportedException());
    }
}
