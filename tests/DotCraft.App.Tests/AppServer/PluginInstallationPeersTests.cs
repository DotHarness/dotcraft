using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using DotCraft.AppServer;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace DotCraft.Tests.AppServer;

public sealed class PluginInstallationPeersTests : IDisposable
{
    private readonly string _home = Path.Combine(Path.GetTempPath(), "dotcraft-removal-peers-" + Guid.NewGuid().ToString("N"));
    private string PluginRoot => Path.Combine(_home, "plugins", "fixture");
    private string PeerDirectory => Path.Combine(_home, "tmp", "plugin-removal");

    [Fact]
    public async Task Quiesce_HoldsOnlyOtherLivePeersAndExcludesOtherTransactions()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var token = timeout.Token;
        var prepared = new TaskCompletionSource<(string PluginId, string PluginRoot)>(TaskCreationOptions.RunContinuationsAsynchronously);
        var released = Signal();
        await using var initiator = await StartAsync(
            (_, _, _) => throw new InvalidOperationException("The initiator must not prepare through its own pipe."), token);
        await using var user = await StartAsync((id, root, _) =>
        {
            prepared.SetResult((id, root));
            return Task.FromResult<IAsyncDisposable?>(new Preparation(released));
        }, token);
        File.WriteAllText(Path.Combine(PeerDirectory, $"{Guid.NewGuid():N}.peer"), string.Empty);

        await using var transaction = await initiator.QuiesceAsync("fixture", PluginRoot, token);

        Assert.Equal(("fixture", PluginRoot), await prepared.Task.WaitAsync(token));
        Assert.False(released.Task.IsCompleted);
        await Assert.ThrowsAsync<IOException>(() => user.QuiesceAsync("fixture", PluginRoot, token));

        var joining = StartAsync(NotInUse, token);
        Assert.False(joining.IsCompleted);
        await transaction.DisposeAsync();

        Assert.True(released.Task.IsCompletedSuccessfully);
        await using var newlyRegistered = await joining;
    }

    [Fact]
    public async Task Quiesce_WhenOnePeerRejects_ReleasesOthersAndAllowsRetry()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var token = timeout.Token;
        var started = Signal();
        var released = Signal();
        await using var initiator = await StartAsync(NotInUse, token);
        await using var prepared = await StartAsync((_, _, _) =>
        {
            started.TrySetResult();
            return Task.FromResult<IAsyncDisposable?>(new Preparation(released));
        }, token);
        await using var rejecting = await StartAsync(async (_, _, ct) =>
        {
            await started.Task.WaitAsync(ct);
            throw new InvalidOperationException("Controlled rejection.");
        }, token);

        await Assert.ThrowsAsync<IOException>(() => initiator.QuiesceAsync("fixture", PluginRoot, token));

        await released.Task.WaitAsync(token);
        await rejecting.DisposeAsync();
        await using var retry = await initiator.QuiesceAsync("fixture", PluginRoot, token);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Disconnect_CancelsPreparationOrReleasesPreparedRuntime(bool waitForReady)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var token = timeout.Token;
        var preparing = Signal();
        var released = Signal();
        await using var peer = await StartAsync(async (_, _, ct) =>
        {
            preparing.SetResult();
            if (waitForReady)
                return new Preparation(released);

            using var cancellation = ct.Register(() => released.TrySetResult());
            await Task.Delay(Timeout.InfiniteTimeSpan, ct);
            return null;
        }, token);

        var peerId = Guid.ParseExact(Path.GetFileNameWithoutExtension(
            Assert.Single(Directory.GetFiles(PeerDirectory, "*.peer"))), "N");
        using (var client = new NamedPipeClientStream(
            ".", PluginInstallationPeers.PipeName(peerId), PipeDirection.InOut, PipeOptions.Asynchronous))
        {
            await client.ConnectAsync(token);
            var line = JsonSerializer.Serialize(new { PluginId = "fixture", PluginRoot });
            await client.WriteAsync(Encoding.UTF8.GetBytes(line + "\n"), token);
            await preparing.Task.WaitAsync(token);
            if (waitForReady)
            {
                using var reader = new StreamReader(client, Encoding.UTF8, leaveOpen: true);
                Assert.Equal("ready", await reader.ReadLineAsync(token));
            }
        }

        await released.Task.WaitAsync(token);
    }

    [Fact]
    public async Task Quiesce_WhenPeerUnregistersDuringConnect_SkipsIt()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var token = timeout.Token;
        await using var initiator = await StartAsync(NotInUse, token);
        var registrationPath = Path.Combine(PeerDirectory, $"{Guid.NewGuid():N}.peer");
        using var registration = new FileStream(
            registrationPath, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);

        var removal = initiator.QuiesceAsync("fixture", PluginRoot, token);
        Assert.False(removal.IsCompleted);
        registration.Dispose();

        await using var transaction = await removal;
    }

    [Fact]
    public async Task Quiesce_WhenLivePeerNeverConfirms_CancellationDoesNotTreatItAsStale()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var token = timeout.Token;
        await using var initiator = await StartAsync(NotInUse, token);
        var id = Guid.NewGuid();
        using var connection = new NamedPipeServerStream(
            PluginInstallationPeers.PipeName(id), PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
        using var registration = new FileStream(
            Path.Combine(PeerDirectory, $"{id:N}.peer"), FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);
        using var canceled = CancellationTokenSource.CreateLinkedTokenSource(token);
        var removal = initiator.QuiesceAsync("fixture", PluginRoot, canceled.Token);

        await connection.WaitForConnectionAsync(token);
        using var reader = new StreamReader(connection, Encoding.UTF8, leaveOpen: true);
        Assert.NotNull(await reader.ReadLineAsync(token));
        canceled.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => removal);
        Assert.Null(await reader.ReadLineAsync(token));
    }

    private Task<PluginInstallationPeers> StartAsync(
        Func<string, string, CancellationToken, Task<IAsyncDisposable?>> prepare, CancellationToken token)
        => PluginInstallationPeers.StartAsync(_home, prepare, NullLogger.Instance, token);

    private static Task<IAsyncDisposable?> NotInUse(string id, string root, CancellationToken ct) =>
        Task.FromResult<IAsyncDisposable?>(null);

    private static TaskCompletionSource Signal() => new(TaskCreationOptions.RunContinuationsAsynchronously);

    public void Dispose() => Directory.Delete(_home, recursive: true);

    private sealed class Preparation(TaskCompletionSource released) : IAsyncDisposable
    {
        public ValueTask DisposeAsync()
        {
            released.TrySetResult();
            return ValueTask.CompletedTask;
        }
    }
}
