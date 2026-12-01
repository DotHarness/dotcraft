using DotCraft.Mcp;
using DotCraft.Plugins;
using Xunit;

namespace DotCraft.Tests.Mcp;

public sealed class McpPluginSuspensionTests
{
    [Fact]
    public async Task Suspension_CancelsStartupAndWaitsForLateClientDisposal()
    {
        var config = PluginServer();
        var started = Signal();
        var cancelled = Signal();
        var finishStartup = Signal();
        var finishClose = Signal();
        var lateClient = new GatedClient(finishClose.Task);
        var calls = 0;
        await using var owner = new McpClientManager(async (_, ct) =>
        {
            if (Interlocked.Increment(ref calls) != 1)
                return new McpConnectionResult(new GatedClient(Task.CompletedTask), []);
            using var registration = ct.Register(() => cancelled.TrySetResult());
            started.TrySetResult();
            await finishStartup.Task;
            return new McpConnectionResult(lateClient, []);
        });
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        Task<IAsyncDisposable>? suspend = null;
        try
        {
            await owner.ConnectAsync([config], timeout.Token);
            await started.Task.WaitAsync(timeout.Token);
            suspend = owner.PluginConnections.SuspendAsync(config.Origin.PluginRoot!, timeout.Token);
            await cancelled.Task.WaitAsync(timeout.Token);

            Assert.False(suspend.IsCompleted);
            await owner.ConnectAsync([config.Clone()], timeout.Token);
            Assert.Empty(await owner.ListConfigsAsync(timeout.Token));

            finishStartup.TrySetResult();
            await lateClient.Closing.Task.WaitAsync(timeout.Token);
            Assert.False(suspend.IsCompleted);
        }
        finally
        {
            finishStartup.TrySetResult();
            finishClose.TrySetResult();
            if (suspend is not null)
                await using (await suspend) { }
        }

        Assert.Equal(1, calls);
        await owner.ConnectAsync([config], timeout.Token);
        await owner.WaitForStartupCompletionAsync(timeout.Token);
        Assert.Equal(2, calls);
    }

    [Fact]
    public async Task Suspension_WaitsForAClientAlreadyRetiredByAnotherOperation()
    {
        var config = PluginServer();
        var release = Signal();
        var closing = new GatedClient(release.Task);
        await using var manager = new McpClientManager((_, _) =>
            Task.FromResult(new McpConnectionResult(closing, [])));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        Task<IAsyncDisposable>? suspend = null;
        try
        {
            await manager.ConnectAsync([config], timeout.Token);
            await manager.WaitForStartupCompletionAsync(timeout.Token);
            var remove = manager.RemoveAsync(config.Name, timeout.Token);
            await closing.Closing.Task.WaitAsync(timeout.Token);
            suspend = manager.PluginConnections.SuspendAsync(config.Origin.PluginRoot!, timeout.Token);

            Assert.Empty(await manager.ListConfigsAsync(timeout.Token));
            Assert.False(suspend.IsCompleted);
            release.TrySetResult();
            Assert.True(await remove.WaitAsync(timeout.Token));
        }
        finally
        {
            release.TrySetResult();
            if (suspend is not null)
                await using (await suspend) { }
        }
    }

    private static TaskCompletionSource Signal() => new(TaskCreationOptions.RunContinuationsAsynchronously);

    private static McpServerConfig PluginServer()
    {
        var origin = McpServerOrigin.Plugin("fixture", null, "state");
        origin.PluginRoot = PluginInstallationPath.Normalize(Path.GetTempPath());
        return new McpServerConfig { Name = "fixture:state", Command = "fixture", Origin = origin };
    }

    private sealed class GatedClient(Task close) : IAsyncDisposable
    {
        public TaskCompletionSource Closing { get; } = Signal();

        public async ValueTask DisposeAsync()
        {
            Closing.TrySetResult();
            await close;
        }
    }
}
