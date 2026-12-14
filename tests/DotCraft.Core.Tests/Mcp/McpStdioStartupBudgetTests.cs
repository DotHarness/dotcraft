using System.Diagnostics;
using System.IO.Pipes;
using System.Text.Json;
using DotCraft.Mcp;
using DotCraft.McpTestServer;
using Xunit;

namespace DotCraft.Tests.Mcp;

public sealed class McpStdioStartupBudgetTests
{
    [Fact]
    public async Task LegacyJoiner_GetsFreshBudgetForItsIndependentStartup()
    {
        var gate = $"mcp-initialize-{Guid.NewGuid():N}";
        var config = new McpServerConfig
        {
            Name = "state", Command = "dotnet",
            Arguments = [McpFixtureProcess.AssemblyPath, "stateful", "legacy", "--initialize-gate", gate]
        };
        var pool = new McpStdioConnectionPool();
        var launch = McpStdioLaunch.Capture(config);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var identity = await McpConnectionIdentity.CreateAsync(config, null, deadline.Token, launch);
        using var joinWait = new CancellationTokenSource();
        var joinBudgetCreated = false;

        await using var firstGate = CreateGate(gate);
        var first = pool.ConnectAsync(identity.Configuration, config, launch, null, new(),
            () => CancellationTokenSource.CreateLinkedTokenSource(deadline.Token));
        await firstGate.WaitForConnectionAsync(deadline.Token);

        await using var secondGate = CreateGate(gate);
        var startup = new Stopwatch();
        var second = pool.ConnectAsync(identity.Configuration, config, launch, null, startup, () =>
        {
            if (joinBudgetCreated)
                return CancellationTokenSource.CreateLinkedTokenSource(deadline.Token);
            joinBudgetCreated = true;
            return CancellationTokenSource.CreateLinkedTokenSource(deadline.Token, joinWait.Token);
        });

        Assert.False(startup.IsRunning);
        await firstGate.WriteAsync(new byte[] { 1 }, deadline.Token);
        var firstConnection = await first;
        await using var firstLease = firstConnection.Client;

        await secondGate.WaitForConnectionAsync(deadline.Token);
        Assert.True(startup.IsRunning);
        joinWait.Cancel();
        await secondGate.WriteAsync(new byte[] { 1 }, deadline.Token);
        var secondConnection = await second;
        await using var secondLease = secondConnection.Client;

        Assert.NotEqual(await ReadPidAsync(firstConnection, deadline.Token),
            await ReadPidAsync(secondConnection, deadline.Token));
    }

    private static NamedPipeServerStream CreateGate(string name) =>
        new(name, PipeDirection.Out, 2, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);

    private static async Task<int> ReadPidAsync(McpConnectionResult connection, CancellationToken cancellationToken)
    {
        var result = await connection.ProtocolClient!.CallToolAsync("state", cancellationToken: cancellationToken);
        return JsonSerializer.SerializeToElement(result.StructuredContent).GetProperty("pid").GetInt32();
    }
}
