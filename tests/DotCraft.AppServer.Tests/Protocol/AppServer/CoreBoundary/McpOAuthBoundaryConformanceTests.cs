using System.Collections.Concurrent;
using DotCraft.Mcp;
using DotCraft.AppServer;
using McpServerConfig = DotCraft.Mcp.McpServerConfig;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class McpOAuthBoundaryConformanceTests
{
    [Fact]
    public async Task PublicHttpServer_IsUnsupportedForOAuth_AndLoginIsRejectedWithoutNotification()
    {
        var connections = new ConcurrentQueue<(string Name, MemoryStream Client)>();
        await using var manager = new McpClientManager((config, _) =>
        {
            var client = new MemoryStream();
            connections.Enqueue((config.Name, client));
            return Task.FromResult(new McpConnectionResult(client, [], AuthStatus: "unsupported"));
        });
        await manager.ConfigureWorkspaceAsync([PublicServer("public-http"), PublicServer("unused")]);
        using var harness = new AppServerTestHarness(mcpClientManager: manager);
        await harness.InitializeAsync();

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.McpServerStatusList,
            new { detail = "toolsAndAuthOnly", limit = 1 }));
        using var statusResponse = harness.Transport.TryReadSent()!;
        var status = statusResponse.RootElement.GetProperty("result").GetProperty("data")[0];
        Assert.Equal("unsupported", status.GetProperty("authStatus").GetString());
        Assert.Equal("notRequired", status.GetProperty("authState").GetString());
        Assert.Empty(status.GetProperty("resources").EnumerateArray());
        Assert.Empty(status.GetProperty("resourceTemplates").EnumerateArray());

        await harness.ExecuteRequestAsync(harness.BuildRequest(
            DotCraft.Protocol.AppServer.AppServerMethodNames.McpServerOAuthLogin,
            new { name = "public-http" }));
        using var loginResponse = harness.Transport.TryReadSent()!;
        var error = loginResponse.RootElement.GetProperty("error");
        Assert.Equal(AppServerErrors.InvalidRequestCode, error.GetProperty("code").GetInt32());
        Assert.Contains(
            "does not currently require OAuth authentication",
            error.GetProperty("data").GetProperty("detail").GetString());
        Assert.Null(harness.Transport.TryReadSent());
        Assert.Equal(["public-http", "public-http"], connections.Select(c => c.Name));
        Assert.All(connections, c => Assert.False(c.Client.CanRead));
    }

    private static McpServerConfig PublicServer(string name) => new()
    {
        Name = name,
        Transport = "streamableHttp",
        Url = $"https://{name}.example.test/mcp"
    };
}
