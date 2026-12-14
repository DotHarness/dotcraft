using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Mcp;
using DotCraft.McpTestServer;
using DotCraft.Tools;
using Xunit;
using Harness = DotCraft.Tests.Mcp.ThreadPrivateMcpSessionTests.Harness;
using InputHandler = DotCraft.Tests.Mcp.McpElicitationInvocationTests.InputHandler;

namespace DotCraft.Tests.Mcp;

[Collection("Thread MCP environment")]
public sealed class ThreadSharedMcpSessionTests
{
    private static readonly TimeSpan Deadline = TimeSpan.FromSeconds(15);

    [Fact]
    public async Task Sharing_StopsOnlyAfterTheLastThreadReleasesTheProcess()
    {
        await using var harness = await Harness.CreateAsync(server: CreateServer());
        var threads = await Task.WhenAll(harness.StartAsync(), harness.StartAsync());
        var first = threads[0];
        var second = threads[1];
        var firstPid = await ReadPidAsync(harness, first.Id);
        var secondPid = await ReadPidAsync(harness, second.Id);
        Assert.Equal(firstPid, secondPid);
        var durations = new List<long?>();
        foreach (var thread in threads)
        {
            var manager = (await harness.Sessions.GetEffectiveMcpRuntimeAsync(thread.Id))!;
            durations.Add(Assert.Single(await manager.ListStatusesAsync()).StartupDurationMs);
        }
        Assert.Single(durations, duration => duration >= 0);
        Assert.Single(durations, duration => duration is null);
        using var process = Process.GetProcessById(firstPid);

        await harness.Sessions.ArchiveThreadAsync(first.Id);
        Assert.Equal(firstPid, await ReadPidAsync(harness, second.Id));

        await harness.Sessions.ArchiveThreadAsync(second.Id);
        await process.WaitForExitAsync().WaitAsync(Deadline);
    }

    [Fact]
    public async Task Sharing_SeparatesDifferentWorkingDirectoriesAndEnvironments()
    {
        const string marker = "DOTCRAFT_MCP_TEST_ISOLATION";
        var baseline = CreateServer();
        baseline.Cwd = Path.GetDirectoryName(McpFixtureProcess.AssemblyPath);
        baseline.EnvironmentVariables[marker] = "original";
        var otherCwd = baseline.Clone();
        otherCwd.Cwd = Path.GetTempPath();
        var otherEnv = baseline.Clone();
        otherEnv.EnvironmentVariables[marker] = "changed";

        await using var harness = await Harness.CreateAsync(server: baseline);
        var threads = await Task.WhenAll(
            harness.StartAsync(servers: [baseline]),
            harness.StartAsync(servers: [otherCwd]),
            harness.StartAsync(servers: [otherEnv]));
        var pids = await Task.WhenAll(threads.Select(async thread =>
        {
            var manager = (await harness.Sessions.GetEffectiveMcpRuntimeAsync(thread.Id))!;
            var process = await manager.CallToolAsync("inputs", "choose",
                new Dictionary<string, object?> { ["owner"] = thread.Id, ["count"] = 0 });
            return JsonSerializer.SerializeToElement(process.StructuredContent).GetProperty("pid").GetInt32();
        }));
        Assert.Equal(3, pids.Distinct().Count());
    }

    [Fact]
    public async Task Sharing_KeepsConcurrentInputAndCancellationOnTheIssuingThread()
    {
        var handler = new InputHandler();
        await using var harness = await Harness.CreateAsync(server: CreateServer(), elicitationHandler: handler);
        var first = await harness.StartAsync();
        var second = await harness.StartAsync();
        var pid = await ReadPidAsync(harness, first.Id);
        Assert.Equal(pid, await ReadPidAsync(harness, second.Id));
        using var cancellation = new CancellationTokenSource();

        var cancelled = CallAsync(harness, first.Id, count: 1, cancellation.Token);
        var surviving = CallAsync(harness, second.Id, count: 1);
        var pending = new[] { await handler.ReadAsync(), await handler.ReadAsync() }
            .ToDictionary(input => input.Context.ThreadId);
        Assert.Equal($"{first.Id}:0", pending[first.Id].Request.Message);
        Assert.Equal($"{second.Id}:0", pending[second.Id].Request.Message);

        cancellation.Cancel();
        Assert.Equal(ToolErrorCodes.Cancelled, (await cancelled.WaitAsync(Deadline)).Error?.Code);
        Assert.True(pending[first.Id].CancellationToken.IsCancellationRequested);
        Assert.False(pending[second.Id].CancellationToken.IsCancellationRequested);
        pending[second.Id].Answer("survivor");

        var result = await surviving.WaitAsync(Deadline);
        Assert.True(result.Success, result.Error?.Message);
        var completed = result.StructuredContent!.Value;
        Assert.Equal(second.Id, completed.GetProperty("owner").GetString());
        Assert.Equal("survivor", completed.GetProperty("answers")[0].GetString());
        Assert.Equal(pid, completed.GetProperty("pid").GetInt32());
        Assert.Equal(pid, await ReadPidAsync(harness, first.Id));
    }

    [Fact]
    public async Task Sharing_ReplacesAClosedConnectionWhileItsOldLeasesAreHeld()
    {
        var pool = new McpStdioConnectionPool();
        var config = CreateServer();
        var launch = McpStdioLaunch.Capture(config);
        var identity = await McpConnectionIdentity.CreateAsync(config, null, default, launch);
        using var deadline = new CancellationTokenSource(Deadline);
        Task<McpConnectionResult> AcquireAsync() =>
            pool.ConnectAsync(identity.Configuration, config, launch, null, new(),
                () => CancellationTokenSource.CreateLinkedTokenSource(deadline.Token));

        var first = await AcquireAsync();
        await using var firstLease = first.Client;
        var second = await AcquireAsync();
        await using var secondLease = second.Client;
        var disconnected = first.ProtocolClient!;
        Assert.Same(disconnected, second.ProtocolClient);

        await Assert.ThrowsAnyAsync<IOException>(async () =>
            await disconnected.CallToolAsync("disconnect", cancellationToken: deadline.Token));
        await disconnected.Completion.WaitAsync(deadline.Token);

        var replacement = await AcquireAsync();
        await using var replacementLease = replacement.Client;
        Assert.NotSame(disconnected, replacement.ProtocolClient);
        await secondLease.DisposeAsync();
        await firstLease.DisposeAsync();
        var joined = await AcquireAsync();
        await using var joinedLease = joined.Client;
        Assert.Same(replacement.ProtocolClient, joined.ProtocolClient);
    }

    [Fact]
    public async Task Sharing_ReacquiresOnNextPreparationAfterDisconnectDuringDiscovery()
    {
        var pool = new McpStdioConnectionPool();
        var config = CreateServer();
        config.Arguments.Add("--disconnect-on-relist");
        using var deadline = new CancellationTokenSource(Deadline);
        await using var owner = new McpClientManager { StdioConnectionPool = pool };
        await using var joiner = new McpClientManager { StdioConnectionPool = pool };

        await PrepareAsync(owner);
        var originalPid = await ReadProcessIdAsync(owner);
        using var original = Process.GetProcessById(originalPid);

        await PrepareAsync(joiner);
        var failed = Assert.Single(await joiner.ListStatusesAsync(deadline.Token));
        Assert.Equal("error", failed.StartupState);
        Assert.Null(failed.StartupDurationMs);
        Assert.Empty(joiner.Tools);
        await original.WaitForExitAsync(deadline.Token);

        await PrepareAsync(joiner);
        var status = Assert.Single(await joiner.ListStatusesAsync(deadline.Token));
        Assert.True(status.StartupState == "ready", status.LastError);
        Assert.NotNull(status.StartupDurationMs);
        Assert.Single(joiner.Tools);
        Assert.NotEqual(originalPid, await ReadProcessIdAsync(joiner));

        async Task PrepareAsync(McpClientManager manager)
        {
            await manager.ConnectAsync([config], deadline.Token);
            await manager.WaitForStartupCompletionAsync(deadline.Token);
        }

        async Task<int> ReadProcessIdAsync(McpClientManager manager)
        {
            var result = await manager.CallToolAsync(config.Name, "choose",
                new Dictionary<string, object?> { ["owner"] = "fixture", ["count"] = 0 },
                cancellationToken: deadline.Token);
            return JsonSerializer.SerializeToElement(result.StructuredContent).GetProperty("pid").GetInt32();
        }
    }

    private static async Task<int> ReadPidAsync(Harness harness, string threadId)
    {
        var result = await CallAsync(harness, threadId, count: 0).WaitAsync(Deadline);
        Assert.True(result.Success, result.Error?.Message);
        return result.StructuredContent!.Value.GetProperty("pid").GetInt32();
    }

    private static async Task<ToolExecutionResult> CallAsync(Harness harness, string threadId, int count,
        CancellationToken cancellationToken = default)
    {
        var snapshot = await harness.Sessions.GetEffectiveToolSnapshotAsync(threadId);
        var tool = Assert.Single(snapshot.Registrations.Values,
            registration => registration.Definition.Id.Kind == ToolSourceKind.Mcp
                && registration.Definition.Id.SourceId == "inputs");
        return await harness.Sessions.DispatchThreadToolAsync(threadId, tool.Definition.Name,
            new JsonObject { ["owner"] = threadId, ["count"] = count }, "fixture-call",
            ToolInvocationAudience.Host, cancellationToken: cancellationToken);
    }

    private static McpServerConfig CreateServer() => new()
    {
        Name = "inputs", Command = "dotnet", Arguments = [McpFixtureProcess.AssemblyPath, "stdio"],
        ToolApprovalMode = McpToolApprovalMode.Approve, StartupTimeoutSec = 15
    };
}
