using DotCraft.Mcp;
using DotCraft.Sessions;
using Microsoft.Extensions.AI;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

internal sealed class TestThreadMcpRuntime : IThreadMcpRuntimeService, IAsyncDisposable
{
    public TaskCompletionSource ReviewStartup { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    public McpClientManager Manager { get; }

    public TestThreadMcpRuntime(McpClientManager manager) => Manager = manager;

    public TestThreadMcpRuntime()
    {
        Manager = new McpClientManager(async (config, ct) =>
        {
            if (config.Name != "review")
                await Task.Delay(Timeout.Infinite, ct);
            await ReviewStartup.Task.WaitAsync(ct);
            return new McpConnectionResult(new MemoryStream(), [AIFunctionFactory.Create(() => "ok", "show")]);
        });
    }

    public Task ConnectAsync() => Manager.ConnectAsync([
        new() { Name = "archive", Command = "archive" },
        new() { Name = "review", Transport = "streamableHttp", Url = "https://review.example.test/mcp" },
        new() { Name = "search", Command = "search" }
    ]);

    public Task<IReadOnlyList<McpServerStatusSnapshot>> ListLoadedMcpStatusesAsync(CancellationToken cancellationToken) =>
        Manager.ListStatusesAsync(cancellationToken);

    public Task RefreshMcpRuntimesAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;

    public Task<McpClientManager?> GetEffectiveMcpRuntimeAsync(
        string threadId, CancellationToken cancellationToken = default) =>
        Task.FromResult<McpClientManager?>(Manager);

    public ValueTask DisposeAsync() => Manager.DisposeAsync();
}
