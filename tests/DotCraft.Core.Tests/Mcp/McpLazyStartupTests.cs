using DotCraft.Configuration;
using DotCraft.Mcp;
using DotCraft.Tests.Providers;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Mcp;

public sealed class McpLazyStartupTests
{
    private static readonly ToolPlanningContext Context = new("thread", null, "workspace", ".craft", null, null, 1);
    private readonly McpToolCatalogCache _cache = new();
    private readonly McpServerConfig _server = new() { Name = "fixture", Command = "fixture" };

    [Fact]
    public void CatalogExpiry_UsesEarliestPageDeadlineFromReceipt()
    {
        var policy = new McpCatalogCachePolicy()
            .Include(new() { Tools = [], TimeToLive = TimeSpan.FromSeconds(10) }, receivedAt: 1000)
            .Include(new() { Tools = [], TimeToLive = TimeSpan.FromSeconds(9) }, receivedAt: 4000);
        Assert.Equal(11000, policy.ExpiresAt);
        Assert.Equal(6000, policy.Include(new() { Tools = [], TimeToLive = TimeSpan.FromSeconds(1) }, 5000).ExpiresAt);
    }

    [Fact]
    public async Task CachedCatalog_ReappliesFiltersAndApproval_RefusesChangedLiveSchema()
    {
        await WarmAsync();
        _server.DisabledTools = ["other"];
        _server.ToolApprovalMode = McpToolApprovalMode.Prompt;
        await using var manager = new McpClientManager((_, _) => Task.FromResult(
            new McpConnectionResult(new MemoryStream(), [AIFunctionFactory.Create((int id) => id, "lookup")])))
            { CatalogCache = _cache };
        await manager.ConnectAsync([_server]);

        var registration = Assert.Single(await new McpToolSource(manager, new AppConfig()).GetRegistrationsAsync(Context));
        Assert.Equal("lookup", registration.Definition.Id.SourceToolId.Value);
        Assert.True(registration.Definition.PolicyHints.RequiresApproval);
        Assert.Equal("idle", Assert.Single(await manager.ListStatusesAsync()).StartupState);
        var invocation = new ToolInvocationContext("thread", "turn", "call", ToolInvocationAudience.Model,
            registration.Definition.Name, registration.Definition.Id, registration.Binding.Id, 1, DateTimeOffset.UtcNow);
        var revision = manager.CatalogRevision;
        Assert.False((await registration.Binding.Lease.CheckAsync(invocation)).IsAvailable);
        Assert.NotEqual(revision, manager.CatalogRevision);
        Assert.Equal("ready", Assert.Single(await manager.ListStatusesAsync()).StartupState);
    }

    [Fact]
    public async Task PendingServer_DoesNotRenameAnAlreadyPublishedToolWhenItArrives()
    {
        var slow = _server.Clone();
        slow.Name = "second";
        slow.Origin = McpServerOrigin.Plugin("plugin", "Plugin", _server.Name);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var manager = new McpClientManager(async (server, ct) =>
        {
            if (server.Name == slow.Name)
                await release.Task.WaitAsync(ct);
            return Result();
        });
        await manager.ConnectAsync([_server, slow]);
        await manager.EnsureServerReadyAsync(_server.Name);
        var source = new McpToolSource(manager, new AppConfig());
        var before = await source.GetRegistrationsAsync(Context);
        Assert.NotEmpty(before);
        release.SetResult();
        await manager.EnsureServerReadyAsync(slow.Name);
        var after = await source.GetRegistrationsAsync(Context);
        Assert.Contains(after, registration => registration.Definition.Id.SourceId == slow.Name);
        foreach (var registration in before)
            Assert.Contains(after, current => current.Definition.Id == registration.Definition.Id
                && current.Definition.Name == registration.Definition.Name);
    }

    [Fact]
    public async Task ConcurrentWakeups_JoinStartup_WithoutSharingCallerCancellation()
    {
        await WarmAsync();
        var attempts = 0;
        var complete = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var manager = new McpClientManager(async (_, ct) =>
        {
            Interlocked.Increment(ref attempts);
            await complete.Task.WaitAsync(ct);
            return Result();
        }) { CatalogCache = _cache };
        await manager.ConnectAsync([_server]);
        using var cancellation = new CancellationTokenSource();
        var first = manager.EnsureServerReadyAsync(_server.Name, cancellation.Token);
        var second = manager.EnsureServerReadyAsync(_server.Name);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => first);
        complete.SetResult();
        await second;
        Assert.Equal(1, attempts);
        Assert.Equal("ready", Assert.Single(await manager.ListStatusesAsync()).StartupState);
    }

    [Theory]
    [InlineData(false, false, "ready")]
    [InlineData(true, false, "idle")]
    [InlineData(true, true, "ready")]
    public async Task Http_OnlyDefersForSubagentsWithMatchingCredentials(bool subagent, bool changeToken, string expected)
    {
        _server.Transport = "streamableHttp";
        _server.Url = "https://example.invalid/mcp";
        _server.Headers["Authorization"] = "Bearer fixture";
        await WarmAsync();
        if (changeToken)
            _server.Headers["Authorization"] = "Bearer changed";
        await using var manager = new McpClientManager((_, _) => Task.FromResult(Result()))
            { CatalogCache = _cache, DeferCachedHttp = subagent };
        await manager.ConnectAsync([_server]);
        await manager.WaitForStartupCompletionAsync();
        Assert.Equal(expected, Assert.Single(await manager.ListStatusesAsync()).StartupState);
    }

    [Fact]
    public async Task HttpStartup_RetriesOncePerTurnWithBackoffAfterRepeatedFailure()
    {
        var clock = new RetryTestClock();
        var attempts = 0;
        _server.Transport = "streamableHttp";
        _server.Url = "https://example.invalid/mcp";
        await using var manager = new McpClientManager((_, _) =>
        {
            if (++attempts <= 3)
                throw new HttpRequestException("Busy", null, System.Net.HttpStatusCode.TooManyRequests);
            return Task.FromResult(Result());
        }) { StartupClock = clock };
        await manager.ConnectAsync([_server]);
        await manager.EnsureServerReadyAsync(_server.Name);
        await manager.WaitForOptionalCatalogAsync(CancellationToken.None);
        Assert.Equal(2, attempts);
        clock.Advance(TimeSpan.FromSeconds(1));
        await manager.WaitForOptionalCatalogAsync(CancellationToken.None);
        Assert.Equal(3, attempts);
        clock.Advance(TimeSpan.FromSeconds(1));
        await manager.WaitForOptionalCatalogAsync(CancellationToken.None);
        Assert.Equal(3, attempts);
        clock.Advance(TimeSpan.FromSeconds(1));
        await manager.WaitForOptionalCatalogAsync(CancellationToken.None);
        Assert.NotEmpty(manager.Tools);
    }

    [Theory]
    [InlineData("streamableHttp", 401)]
    [InlineData("streamableHttp", 404)]
    [InlineData("stdio", 503)]
    public async Task TurnPreparation_LeavesOtherStartupFailuresAlone(string transport, int status)
    {
        var attempts = 0;
        _server.Transport = transport;
        _server.Url = "https://example.invalid/mcp";
        await using var manager = new McpClientManager((_, _) =>
        {
            attempts++;
            throw new HttpRequestException("Failed", null, (System.Net.HttpStatusCode)status);
        });
        await manager.ConnectAsync([_server]);
        await manager.EnsureServerReadyAsync(_server.Name);
        await manager.WaitForOptionalCatalogAsync(CancellationToken.None);
        Assert.Equal(1, attempts);
    }

    [Fact]
    public async Task UnavailableServers_SayWhyEachContributesNoTools()
    {
        McpServerConfig Server(string name)
        {
            var server = _server.Clone();
            server.Name = name;
            return server;
        }

        await using var manager = new McpClientManager(async (server, ct) =>
        {
            if (server.Name == "slow")
                await Task.Delay(Timeout.InfiniteTimeSpan, ct);
            return server.Name switch
            {
                "broken" => throw new InvalidOperationException("Failed"),
                "locked" => throw new McpAuthenticationRequiredException(reauthenticationRequired: false),
                _ => Result()
            };
        });
        await manager.ConnectAsync([Server("ready"), Server("broken"), Server("locked"), Server("slow")]);
        foreach (var name in new[] { "ready", "broken", "locked" })
            await manager.EnsureServerReadyAsync(name);

        Assert.Equal(
            [
                new("broken", McpUnavailableReason.Failed),
                new("locked", McpUnavailableReason.AuthenticationRequired),
                new("slow", McpUnavailableReason.Connecting)
            ],
            await manager.ListUnavailableServersAsync(CancellationToken.None));
    }

    private async Task WarmAsync()
    {
        _server.ToolApprovalMode = McpToolApprovalMode.Approve;
        await using var manager = new McpClientManager((_, _) => Task.FromResult(Result())) { CatalogCache = _cache };
        await manager.ConnectAsync([_server]);
        await manager.EnsureServerReadyAsync(_server.Name);
    }

    private static McpConnectionResult Result() => new(new MemoryStream(),
        [AIFunctionFactory.Create((string id) => id, "lookup"), AIFunctionFactory.Create(() => true, "other")]);
}
