using System.Runtime.CompilerServices;
using System.Text.Json;
using DotCraft.AppServer;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class OrderedAppServerNotificationQueueTests
{
    [Fact]
    public async Task Queue_DoesNotRetainTheCreatingTurnWhileWaitingForMoreNotifications()
    {
        await using var transport = new InMemoryTransport();
        var queue = CreateQueueInTurn(transport, out var turn);
        try
        {
            await queue.EnqueueAsync("test/notification", new { sequence = 1 }).WaitAsync(TimeSpan.FromSeconds(5));
            GC.Collect();
            Assert.False(turn.IsAlive);
        }
        finally
        {
            queue.Complete();
            await queue.Completion.WaitAsync(TimeSpan.FromSeconds(5));
        }
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static OrderedAppServerNotificationQueue CreateQueueInTurn(IAppServerTransport transport, out WeakReference turn)
    {
        var current = new AsyncLocal<object?> { Value = new object() };
        turn = new WeakReference(current.Value);
        var queue = new OrderedAppServerNotificationQueue(transport, () => { });
        current.Value = null;
        return queue;
    }

    [Fact]
    public async Task Queue_WritesNotificationsInArrivalOrderWithoutConcurrentTransportWrites()
    {
        var transport = new BlockingFirstWriteTransport();
        var queue = new OrderedAppServerNotificationQueue(transport, () => { });

        Assert.True(queue.Enqueue("test/notification", new { sequence = 1 }));
        Assert.True(queue.Enqueue("test/notification", new { sequence = 2 }));
        Assert.True(queue.Enqueue("test/notification", new { sequence = 3 }));

        await transport.FirstWriteObserved.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal([1], transport.StartedWrites);

        transport.ReleaseFirstWrite.TrySetResult();
        queue.Complete();
        await queue.Completion.WaitAsync(TimeSpan.FromSeconds(5));

        Assert.Equal([1, 2, 3], transport.CompletedWrites);
        Assert.Equal(1, transport.MaxConcurrentWrites);
    }

    [Fact]
    public async Task Queue_PrerequisiteFailureStopsItsEntryAndLaterNotifications()
    {
        var transport = new BlockingFirstWriteTransport();
        transport.ReleaseFirstWrite.TrySetResult();
        var failed = false;
        var queue = new OrderedAppServerNotificationQueue(transport, () => failed = true);
        var responseCompleted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        Assert.True(queue.Enqueue("test/notification", new { sequence = 1 }, responseCompleted.Task));
        Assert.True(queue.Enqueue("test/notification", new { sequence = 2 }));
        responseCompleted.SetException(new IOException("Response delivery failed."));
        queue.Complete();
        await queue.Completion.WaitAsync(TimeSpan.FromSeconds(5));

        Assert.True(failed);
        Assert.Empty(transport.StartedWrites);
    }

    private sealed class BlockingFirstWriteTransport : IAppServerTransport
    {
        private int _concurrentWrites;

        public List<int> StartedWrites { get; } = [];
        public List<int> CompletedWrites { get; } = [];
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
            var value = JsonSerializer.SerializeToElement(message).GetProperty("params").GetProperty("sequence").GetInt32();
            var concurrent = Interlocked.Increment(ref _concurrentWrites);
            MaxConcurrentWrites = Math.Max(MaxConcurrentWrites, concurrent);
            StartedWrites.Add(value);
            if (value == 1)
            {
                FirstWriteObserved.TrySetResult();
                await ReleaseFirstWrite.Task.WaitAsync(ct);
            }
            CompletedWrites.Add(value);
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
