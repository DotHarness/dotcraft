using System.Diagnostics;
using System.Text.Json;
using DotCraft.Mcp;
using DotCraft.McpTestServer;
using Xunit;

namespace DotCraft.Tests.Mcp;

public sealed partial class ThreadPrivateMcpSessionTests
{
    [Fact]
    public async Task SuspendPluginMcp_ClosesTemporaryAndThreadProcessesAndBlocksNewStarts()
    {
        var temp = Directory.CreateTempSubdirectory("plugin-suspension-");
        try
        {
            var root = temp.CreateSubdirectory("installation").FullName;
            var otherRoot = temp.CreateSubdirectory("different-installation").FullName;
            var plugin = new McpServerConfig
            {
                Name = "fixture:state",
                Command = "dotnet",
                Arguments = [McpFixtureProcess.AssemblyPath, "stateful", "legacy"],
                Cwd = root,
                ToolApprovalMode = McpToolApprovalMode.Approve,
                Origin = McpServerOrigin.Plugin("fixture", "Fixture", "state")
            };
            plugin.Origin.PluginRoot = root;
            var unrelated = plugin.Clone();
            unrelated.Name = "fixture:other";
            unrelated.Cwd = otherRoot;
            unrelated.Origin.PluginRoot = otherRoot;

            await using var harness = await Harness.CreateAsync(server: plugin);
            await harness.Workspace.ConfigureWorkspaceAsync([plugin, unrelated]);
            await using var probe = await harness.Workspace.OpenTemporaryAsync([plugin], CancellationToken.None);
            var first = await harness.StartAsync();
            var second = await harness.StartAsync();
            var firstManager = (await harness.Sessions.GetEffectiveMcpRuntimeAsync(first.Id))!;
            using var probeProcess = Process.GetProcessById(JsonSerializer.SerializeToElement(
                (await probe.CallToolAsync(plugin.Name, "state")).StructuredContent).GetProperty("pid").GetInt32());
            using var firstProcess = Process.GetProcessById((await harness.CallAsync(first.Id)).GetProperty("pid").GetInt32());
            using var secondProcess = Process.GetProcessById((await harness.CallAsync(second.Id)).GetProperty("pid").GetInt32());
            var unaffected = await harness.CallAsync(first.Id, serverName: unrelated.Name);

            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            await using (await harness.Sessions.SuspendPluginMcpAsync(root, timeout.Token))
            {
                Assert.True(probeProcess.HasExited);
                Assert.True(firstProcess.HasExited);
                Assert.True(secondProcess.HasExited);
                await probe.ConnectAsync([plugin], timeout.Token);
                await firstManager.ConnectAsync([plugin, unrelated], timeout.Token);
                Assert.Null(await probe.GetConfigAsync(plugin.Name, timeout.Token));
                Assert.Null(await firstManager.GetConfigAsync(plugin.Name, timeout.Token));

                var stillLive = await harness.CallAsync(first.Id, serverName: unrelated.Name);
                Assert.Equal(unaffected.GetProperty("session").GetString(), stillLive.GetProperty("session").GetString());
                Directory.Move(root, Path.Combine(temp.FullName, "removed"));
            }

            await probe.ConnectAsync([plugin], timeout.Token);
            Assert.Null(await probe.GetConfigAsync(plugin.Name, timeout.Token));
        }
        finally
        {
            temp.Delete(recursive: true);
        }
    }
}
