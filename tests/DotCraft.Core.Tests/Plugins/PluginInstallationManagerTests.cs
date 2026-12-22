using System.Diagnostics;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Hooks;
using DotCraft.McpTestServer;
using DotCraft.Modules;
using DotCraft.Plugins;
using DotCraft.Runtime;
using DotCraft.Sessions;
using DotCraft.Workspaces;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace DotCraft.Tests.Plugins;

public sealed class PluginInstallationManagerTests : IAsyncLifetime
{
    private const string PluginId = "fixture";
    private const string ServerName = "fixture:server";
    private readonly string _root = Directory.CreateTempSubdirectory("plugin-installation-").FullName;
    private readonly ServiceProvider _services;
    private string _threadId = "";
    private Process _process = null!;

    private string Workspace => Path.Combine(_root, "workspace");
    private string Installed => Path.Combine(Workspace, ".craft", "plugins", PluginId);
    private string Staged => Path.Combine(_root, "staged");
    private string Previous => Path.Combine(_root, "previous");
    private WorkspaceRuntime Runtime => _services.GetRequiredService<WorkspaceRuntime>();
    private IThreadMcpRuntimeService Threads => (IThreadMcpRuntimeService)Runtime.Sessions;
    private PluginInstallationManager Installations => _services.GetRequiredService<PluginInstallationManager>();

    public PluginInstallationManagerTests()
    {
        WritePlugin(Installed, "old_tool");
        WritePlugin(Staged, "new_tool");
        var config = AppConfigTestFactory.CreateOpenAI();
        config.Plugins.DisableDefaultPluginRegistry = true;
        _services = new ServiceCollection()
            .AddOpenAIModelProvider()
            .AddDotCraftRuntime(new DotCraftRuntimeOptions
            {
                Config = config, WorkspacePath = Workspace, DataPath = Path.Combine(Workspace, ".craft")
            })
            .AddSingleton<IConfigDescriptorRegistry>(new Descriptors())
            .AddSingleton<IConfigSchemaProvider>(new Descriptors())
            .BuildServiceProvider();
    }

    public async Task InitializeAsync()
    {
        await Runtime.StartAsync(new ModuleRegistry());
        var thread = await Runtime.Sessions.CreateThreadAsync(new SessionIdentity
        {
            ChannelName = "test", UserId = "user", WorkspacePath = Workspace
        });
        _threadId = thread.Id;
        _process = Process.GetProcessById(await CallAsync("old_tool"));
    }

    [Fact]
    public async Task ChangeAsync_ReplacesRunningPluginAndSameThreadUsesNewVersion()
    {
        var result = await Installations.ChangeAsync(PluginId, Installed, _ =>
        {
            Assert.True(_process.HasExited);
            Directory.Move(Installed, Previous);
            Directory.Move(Staged, Installed);
            return Task.CompletedTask;
        });

        Assert.Equal(PluginRuntimeMutationOutcome.Applied, result.Outcome);
        Assert.Empty(result.Diagnostics);
        var advertised = await ((IThreadToolSnapshotService)Runtime.Sessions).GetEffectiveToolSnapshotAsync(_threadId);
        Assert.DoesNotContain(advertised.Registrations.Values, registration =>
            registration.Definition.Name.Name.Contains("old_tool", StringComparison.Ordinal));
        await CallAsync("new_tool");
    }

    [Fact]
    public async Task ChangeAsync_RemovesRunningPlugin()
    {
        var result = await Installations.ChangeAsync(PluginId, Installed, _ =>
        {
            Directory.Delete(Installed, recursive: true);
            return Task.CompletedTask;
        });

        Assert.Equal(PluginRuntimeMutationOutcome.Applied, result.Outcome);
        Assert.True(_process.HasExited);
        Assert.Empty(await Runtime.McpClientManager.ListConfigsAsync());
        var manager = (await Threads.GetEffectiveMcpRuntimeAsync(_threadId))!;
        Assert.Null(await manager.GetConfigAsync(ServerName));
    }

    [Fact]
    public async Task ChangeAsync_WhenChangeFails_ReportsItAndRestoresPreviousVersion()
    {
        var result = await Installations.ChangeAsync(
            PluginId, Installed, _ => throw new IOException("Synthetic failure."));

        Assert.Equal(PluginRuntimeMutationOutcome.NotApplied, result.Outcome);
        Assert.Equal("PluginFilesystemCommitFailed", Assert.Single(result.Diagnostics).Code);
        await CallAsync("old_tool");
    }

    [Fact]
    public async Task ChangeAsync_WhenCanceledDuringChange_RestoresPreviousVersion()
    {
        using var cancellation = new CancellationTokenSource();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Installations.ChangeAsync(
            PluginId, Installed, token =>
            {
                cancellation.Cancel();
                token.ThrowIfCancellationRequested();
                return Task.CompletedTask;
            }, cancellation.Token));

        await CallAsync("old_tool");
    }

    [Fact]
    public async Task ChangeAsync_WhenPluginDoesNotStopInTime_LeavesDirectoryUntouched()
    {
        var changed = false;
        var installations = new PluginInstallationManager(
            _services.GetRequiredService<DotCraftPaths>(),
            _services.GetRequiredService<IAppConfigMonitor>(),
            Runtime.Sessions,
            mcp: Runtime.McpClientManager,
            dotnet: new StuckExtension())
        {
            StopTimeout = TimeSpan.FromMilliseconds(100)
        };

        var result = await installations.ChangeAsync(PluginId, Installed, _ =>
        {
            changed = true;
            return Task.CompletedTask;
        });

        Assert.False(changed);
        Assert.Equal(PluginRuntimeMutationOutcome.NotApplied, result.Outcome);
        Assert.Equal("PluginContributionQuiesceFailed", Assert.Single(result.Diagnostics).Code);
        await CallAsync("old_tool");
    }

    public async Task DisposeAsync()
    {
        await Runtime.StopAsync();
        await _services.DisposeAsync();
        _process.Dispose();
        Directory.Delete(_root, recursive: true);
    }

    private async Task<int> CallAsync(string tool)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var manager = (await Threads.GetEffectiveMcpRuntimeAsync(_threadId, timeout.Token))!;
        await manager.EnsureServerReadyAsync(ServerName, timeout.Token);
        Assert.Equal([tool], (await manager.GetInventoryAsync(ServerName, timeout.Token))!.Tools.Select(item => item.Name));
        var result = await manager.CallToolAsync(ServerName, tool, cancellationToken: timeout.Token);
        return JsonSerializer.SerializeToElement(result.StructuredContent).GetProperty("pid").GetInt32();
    }

    private static void WritePlugin(string pluginRoot, string tool)
    {
        Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(Path.Combine(pluginRoot, ".craft-plugin", "plugin.json"), $$"""
            {"schemaVersion":1,"id":"{{PluginId}}","version":"1.0.0","displayName":"Fixture","description":"Fixture.","capabilities":["mcp"],"mcpServers":"./.mcp.json"}
            """);
        File.WriteAllText(Path.Combine(pluginRoot, "tool.txt"), tool);
        File.WriteAllText(Path.Combine(pluginRoot, ".mcp.json"), JsonSerializer.Serialize(new
        {
            mcpServers = new
            {
                server = new
                {
                    command = "dotnet",
                    arguments = new[] { McpFixtureProcess.AssemblyPath, "stateful", "legacy", "--tool-name-file", "tool.txt" },
                    cwd = "."
                }
            }
        }));
    }

    private sealed class StuckExtension : IDotNetExtensionRuntimeCoordinator
    {
        public PluginRuntimeSnapshot Snapshot { get; } = new(
            1, [new DotNetExtensionRuntimeInfo(PluginId, "1.0.0", DotNetExtensionRuntimeState.Active, "g1", [])], []);

        public event EventHandler<PluginRuntimeSnapshotChangedEventArgs>? SnapshotChanged
        {
            add { }
            remove { }
        }

        public Task SetEnabledAsync(string pluginId, bool enabled, CancellationToken cancellationToken = default) =>
            Task.CompletedTask;

        public async Task<PluginRuntimeMutationResult> QuiesceForMutationAsync(
            string pluginId, CancellationToken cancellationToken = default, CancellationToken cleanupWaitCancellation = default)
        {
            await Task.Delay(Timeout.Infinite, cleanupWaitCancellation);
            throw new UnreachableException();
        }

        public Task<PluginRuntimeMutationResult> ReconcileAfterMutationAsync(
            string pluginId, CancellationToken cancellationToken = default) => Applied(pluginId);

        public Task<PluginRuntimeMutationResult> TrustAsync(string pluginId, CancellationToken cancellationToken = default) =>
            Applied(pluginId);

        public Task<PluginRuntimeMutationResult> RevokeTrustAsync(string pluginId, CancellationToken cancellationToken = default) =>
            Applied(pluginId);

        private static Task<PluginRuntimeMutationResult> Applied(string pluginId) =>
            Task.FromResult(new PluginRuntimeMutationResult(PluginRuntimeMutationOutcome.Applied, [pluginId], []));
    }

    private sealed class Descriptors : IConfigDescriptorRegistry, IConfigSchemaProvider
    {
        public IReadOnlyList<ConfigFieldDescriptor> Fields => [];
        public IReadOnlyList<ConfigSchemaSection> GetConfigSchema() => [];
    }
}
