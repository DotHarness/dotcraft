using DotCraft.Tools;
using Xunit;
using Methods = DotCraft.Protocol.AppServer.AppServerMethodNames;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed partial class AppServerDynamicToolLifetimeTests
{
    [Fact]
    public async Task ArchiveAndUnarchive_PreservesDeclarationsButRequiresRebindingTheCallbackOwner()
    {
        await using var host = new Host(_workspace);
        var desktop = await host.ConnectAsync("dotcraft-desktop");
        var threadId = await host.StartThreadAsync(desktop);
        var original = await host.RunTurnAsync(desktop, threadId, DiscoverDeferred(), SaveNote());
        Assert.True(DynamicCall(original, SaveNoteName).GetProperty("success").GetBoolean());

        await desktop.RequireResultAsync(Methods.ThreadArchive, new { threadId });
        await desktop.RequireResultAsync(Methods.ThreadUnarchive, new { threadId });
        await desktop.RequireResultAsync(Methods.ThreadResume, new { threadId });
        var phone = await host.ConnectAsync("dotcraft-mobile");
        await phone.RequireResultAsync(Methods.ThreadResume, new { threadId });

        var restored = await host.RunTurnAsync(phone, threadId, DiscoverDeferred(), SaveNote());
        Assert.Equal(original.Requests[0], restored.Requests[0]);
        Assert.Equal(original.Requests[1], restored.Requests[1]);
        AssertDisconnected(DynamicCall(restored, SaveNoteName));

        await desktop.RequireResultAsync(Methods.ThreadResume, new { threadId, dynamicTools = Declarations() });
        var rebound = await host.RunTurnAsync(phone, threadId, SaveNote());
        Assert.True(DynamicCall(rebound, SaveNoteName).GetProperty("success").GetBoolean());
        Assert.Equal(2, desktop.DynamicCalls);
        Assert.Equal(0, phone.DynamicCalls);
    }

    [Fact]
    public async Task FailedRootArchiveCleanup_LeavesTheChildCallbackBound()
    {
        var cleanup = new FailingArchiveCleanupSource();
        await using var host = new Host(_workspace, cleanup);
        var desktop = await host.ConnectAsync("dotcraft-desktop");
        var threadId = await host.StartThreadAsync(desktop);
        var childId = await host.StartSubAgentThreadAsync(threadId);
        await desktop.RequireResultAsync(Methods.ThreadResume, new { threadId = childId, dynamicTools = Declarations() });
        var original = await host.RunTurnAsync(desktop, childId, SaveNote());
        Assert.True(DynamicCall(original, SaveNoteName).GetProperty("success").GetBoolean());

        cleanup.FailingThreadId = threadId;
        var response = await desktop.SendAsync(Methods.ThreadArchive, new { threadId });
        var error = response.GetProperty("error");
        Assert.Equal(FailingArchiveCleanupSource.FailureMessage, error.GetProperty("data").GetProperty("detail").GetString());

        var continued = await host.RunTurnAsync(desktop, childId, SaveNote());
        Assert.True(DynamicCall(continued, SaveNoteName).GetProperty("success").GetBoolean());
    }

    private sealed class FailingArchiveCleanupSource : IToolSource, IThreadScopedToolSource
    {
        public const string FailureMessage = "Root tool cleanup failed.";
        public string SourceId => "test-archive-cleanup";
        public string? FailingThreadId { get; set; }

        public ValueTask<IReadOnlyList<ToolRegistration>> GetRegistrationsAsync(
            ToolPlanningContext context, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<IReadOnlyList<ToolRegistration>>([]);

        public ValueTask ReleaseThreadAsync(string threadId, CancellationToken cancellationToken = default) =>
            threadId == FailingThreadId
                ? ValueTask.FromException(new InvalidOperationException(FailureMessage))
                : ValueTask.CompletedTask;
    }
}
