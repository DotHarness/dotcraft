using System.Text.Json.Nodes;
using DotCraft.CLI;
using DotCraft.Configuration;
using DotCraft.Processes;
using DotCraft.Tools;

namespace DotCraft.CodeMode.Tests;

public sealed class CodeModeStoreTests
{
    [Fact]
    public async Task StoreKeysDifferingOnlyByCase_RoundTripAcrossCellsAndTurns()
    {
        _ = typeof(CommandLineArgs).Assembly;
        var workspace = Path.GetTempPath();
        await using var host = new CodeModeWorkerHost(new ManagedChildProcessFactory(), workspace, new CodeModeLimits());
        var config = new AppConfig();
        config.Tools.CodeMode.Mode = AppConfig.CodeModeSetting.On;
        var finalizer = new CodeModeToolFinalizer(() => config, host, new CodeModeStore(), new ToolDispatcher());
        var snapshot = new EffectiveToolSnapshotBuilder().Build([], revision: 1);
        var planning = new ToolPlanningContext("thread", null, workspace, Path.Combine(workspace, ".craft"), null, null, 1);
        var exec = (await finalizer.FinalizeAsync(snapshot, planning)).Registrations
            .Single(static tool => tool.Definition.Name.Name == "CodeMode");

        async Task<string?> RunAsync(string turn, string code)
        {
            var context = new ToolInvocationContext("thread", turn, "exec-" + turn, ToolInvocationAudience.Model,
                exec.Definition.Name, exec.Definition.Id, exec.Binding.Id, 1, DateTimeOffset.UtcNow, WorkspacePath: workspace);
            var result = await exec.Binding.Runtime.InvokeAsync(context, new JsonObject { ["code"] = code });
            Assert.Equal("completed", result.StructuredContent?.GetProperty("status").GetString());
            return result.Content;
        }

        await RunAsync("turn_1", "store('count', 1);");
        await RunAsync("turn_2", "store('Count', 2);");
        var read = await RunAsync("turn_3", """
            text([load('count'), load('Count')]);
            store('count', 3);
            store('Count', 4);
            """);
        Assert.Contains("[1,2]", read);
        Assert.Contains("[3,4]", await RunAsync("turn_4", "text([load('count'), load('Count')]);"));
    }

    [Fact]
    public void ConcurrentCellWrites_CannotPushTheMergedStorePastItsCap()
    {
        var store = new CodeModeStore();
        var half = new string('x', 600 * 1024);

        Assert.True(store.TryApply("thread", new JsonObject { ["first"] = half }, []));
        Assert.False(store.TryApply("thread", new JsonObject { ["second"] = half }, []));
        Assert.True(store.TryApply("thread", new JsonObject { ["second"] = half }, ["first"]));

        var snapshot = store.Snapshot("thread");
        Assert.False(snapshot.ContainsKey("first"));
        Assert.True(snapshot.ContainsKey("second"));
    }
}
