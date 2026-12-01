using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Hooks;
using DotCraft.Plugins;
using DotCraft.Tests.Sessions.Protocol;
using DotCraft.Workspaces;
using Xunit;

namespace DotCraft.Core.Tests.Hooks;

public sealed class PluginHookSuspensionTests : IDisposable
{
    private readonly DirectoryInfo _workspace = Directory.CreateTempSubdirectory("plugin-hooks-");

    [Fact]
    public async Task Suspension_WaitsForRunningHookAndOnlyBlocksTheTargetInstallation()
    {
        var pluginRoot = _workspace.CreateSubdirectory("plugin").FullName;
        var otherRoot = _workspace.CreateSubdirectory("other").FullName;
        var started = Signal();
        var finish = Signal();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var ct = timeout.Token;
        var runner = new HookRunner(new HooksFileConfig
        {
            Hooks =
            {
                [nameof(HookEvent.Stop)] = [McpHook("hold", pluginRoot, runInBackground: true)],
                [nameof(HookEvent.SessionStart)] = [McpHook("target", pluginRoot), McpHook("other", otherRoot)]
            }
        }, _workspace.FullName)
        {
            McpExecutor = new DelegateExecutor(async (request, token) =>
            {
                if (request.Tool == "hold")
                {
                    started.SetResult();
                    await finish.Task.WaitAsync(token);
                }

                return new HookMcpExecutionResult(true, Output: request.Tool);
            })
        };

        try
        {
            await runner.RunAsync(HookEvent.Stop, new HookInput(), ct);
            await started.Task.WaitAsync(ct);

            using var canceled = CancellationTokenSource.CreateLinkedTokenSource(ct);
            var abandoned = runner.SuspendPluginHooksAsync(pluginRoot, canceled.Token);
            Assert.False(abandoned.IsCompleted);
            canceled.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => abandoned);
            Assert.Equal("target\nother", (await runner.RunAsync(HookEvent.SessionStart, new HookInput(), ct)).Output);

            var drained = runner.SuspendPluginHooksAsync(pluginRoot, ct);
            Assert.Equal("other", (await runner.RunAsync(HookEvent.SessionStart, new HookInput(), ct)).Output);
            Assert.False(drained.IsCompleted);
            finish.SetResult();
            await using (await drained)
                Assert.Equal("other", (await runner.RunAsync(HookEvent.SessionStart, new HookInput(), ct)).Output);

            Assert.Equal("target\nother", (await runner.RunAsync(HookEvent.SessionStart, new HookInput(), ct)).Output);
        }
        finally
        {
            finish.TrySetResult();
        }
    }

    [Fact]
    public async Task RunAsync_DoesNotStartAPluginCommandFromAnOldSnapshotAfterRemoval()
    {
        var dataPath = _workspace.CreateSubdirectory(".craft").FullName;
        var pluginRoot = Directory.CreateDirectory(Path.Combine(dataPath, "plugins", "fixture")).FullName;
        var snapshot = LoadTrustedCommandHook(dataPath, pluginRoot);
        snapshot.RuntimeConfig.Hooks[nameof(HookEvent.SessionStart)].Insert(0, McpHook("hold", null));

        var started = Signal();
        var finish = Signal();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var ct = timeout.Token;
        var runner = new HookRunner(snapshot, _workspace.FullName)
        {
            McpExecutor = new DelegateExecutor(async (_, token) =>
            {
                started.SetResult();
                await finish.Task.WaitAsync(token);
                return new HookMcpExecutionResult(true);
            })
        };

        var oldRun = runner.RunAsync(HookEvent.SessionStart, new HookInput(), ct);
        try
        {
            await started.Task.WaitAsync(ct);
            await using (await runner.SuspendPluginHooksAsync(pluginRoot, ct))
            {
                Directory.Move(pluginRoot, Path.Combine(_workspace.FullName, "removed"));
                runner.ReplaceSnapshot(new HookDiscoveryResult { RuntimeConfig = new HooksFileConfig() });
            }
        }
        finally
        {
            finish.TrySetResult();
        }

        Assert.Null((await oldRun.WaitAsync(ct)).Output);
    }

    private HookDiscoveryResult LoadTrustedCommandHook(string dataPath, string pluginRoot)
    {
        var manifestDir = Directory.CreateDirectory(Path.Combine(pluginRoot, ".craft-plugin"));
        File.WriteAllText(Path.Combine(manifestDir.FullName, "plugin.json"), """
            {
              "schemaVersion": 1,
              "id": "fixture",
              "version": "1.0.0",
              "displayName": "Fixture",
              "description": "Hook fixture",
              "hooks": "./hooks.json"
            }
            """);
        File.WriteAllText(Path.Combine(pluginRoot, "hooks.json"), JsonSerializer.Serialize(new
        {
            hooks = new
            {
                SessionStart = new[] { new { hooks = new[] { new { command = TestHookCommands.Echo("old hook ran"), shell = TestHookCommands.Shell } } } }
            }
        }));
        var loader = new HooksLoader(new DotCraftPaths(_workspace.FullName, dataPath, userDataPath: null));
        var config = new AppConfig();
        var hook = Assert.Single(loader.Discover(config, _workspace.FullName).Hooks);
        config.Hooks.State[hook.Key] = new HookStateConfig { TrustedHash = hook.CurrentHash };
        return loader.Discover(config, _workspace.FullName);
    }

    private static HookMatcherGroup McpHook(string tool, string? pluginRoot, bool runInBackground = false) => new()
    {
        Hooks =
        [
            new HookEntry
            {
                Type = "mcp_tool",
                Server = "fixture",
                Tool = tool,
                PluginId = "fixture",
                PluginRoot = pluginRoot is null ? null : PluginInstallationPath.Normalize(pluginRoot),
                Async = runInBackground
            }
        ]
    };

    private static TaskCompletionSource Signal() => new(TaskCreationOptions.RunContinuationsAsynchronously);

    public void Dispose() => _workspace.Delete(recursive: true);

    private sealed class DelegateExecutor(
        Func<HookMcpExecutionRequest, CancellationToken, Task<HookMcpExecutionResult>> handler) : IHookMcpExecutor
    {
        public Task<HookMcpExecutionResult> ExecuteAsync(HookMcpExecutionRequest request, CancellationToken ct) => handler(request, ct);
    }
}
