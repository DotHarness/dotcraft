using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Dreams;
using DotCraft.Memory;
using DotCraft.Workspaces;
using Xunit;

namespace DotCraft.Tests.Dreams;

public sealed class DreamsApplyTests : IDisposable
{
    private readonly DreamsTestWorkspace _workspace = new();
    private readonly FakeDreamsRunner _runner = new();

    public void Dispose() => _workspace.Dispose();

    private string Store => _workspace.WorkspaceStore;

    [Fact]
    public async Task RunWithoutChanges_WritesTheManifestBaselineAndCandidate()
    {
        _workspace.WriteMemory("deploy", "Deploy on Fridays.", type: "feedback");
        await _workspace.SaveThreadAsync("thread_one");
        await using var service = _workspace.CreateService(_runner);

        var run = await RunAsync(service);

        Assert.Equal(DreamsRunStatuses.Succeeded, run.Status);
        Assert.False(run.Changes!.Any);
        var input = Assert.Single(_runner.Inputs);
        var manifest = await File.ReadAllTextAsync(run.InputManifestPath!);
        Assert.Contains("deploy.md", manifest, StringComparison.Ordinal);
        Assert.Contains("Deploy on Fridays.", manifest, StringComparison.Ordinal);
        Assert.Contains("[feedback]", manifest, StringComparison.Ordinal);
        Assert.Contains("thread_one", manifest, StringComparison.Ordinal);
        Assert.Equal(manifest, input.Manifest);
        Assert.Equal(["MEMORY.md", "deploy.md"], FileNames(input.BaselineDirectory));
        Assert.Equal(["MEMORY.md", "deploy.md"], FileNames(input.CandidateDirectory));
        Assert.Equal(await File.ReadAllTextAsync(Path.Combine(Store, "deploy.md")), await File.ReadAllTextAsync(Path.Combine(input.BaselineDirectory, "deploy.md")));
        using var json = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(Path.GetDirectoryName(run.InputManifestPath)!, "input.json")));
        Assert.Equal("thread_one", json.RootElement.GetProperty("threads")[0].GetProperty("ThreadId").GetString());
    }

    [Theory]
    [InlineData(true, false, true)]
    [InlineData(false, false, false)]
    [InlineData(true, true, false)]
    public async Task RunInput_ReportsPersonalMemoryOnlyWhenTheWorkspaceAndHostAllowIt(bool enabled, bool disabledByHost, bool expected)
    {
        WriteStore();
        _workspace.Config.Memory.Personal = enabled;
        var paths = new DotCraftPaths(_workspace.WorkspacePath, _workspace.CraftPath, Path.Combine(_workspace.WorkspacePath, "home"));
        await using var service = new DreamsService(
            _workspace.Config, paths, _workspace.Threads, _runner, disablePersonalMemory: disabledByHost);

        await RunAsync(service);

        Assert.Equal(expected, Assert.Single(_runner.Inputs).PersonalMemory);
    }

    [Fact]
    public async Task SucceededRun_AppliesItsCandidateToTheStore()
    {
        WriteStore();
        var monitor = new AppConfigMonitor(_workspace.Config);
        var changes = new List<AppConfigChangedEventArgs>();
        monitor.Changed += (_, args) => changes.Add(args);
        _runner.Edit = EditCandidate;
        await using var service = _workspace.CreateService(_runner, monitor);

        var run = await RunAsync(service);

        Assert.Equal(DreamsRunStatuses.Succeeded, run.Status);
        Assert.Equal("Consolidated the store.", run.Summary);
        Assert.Equal(["added.md"], run.Changes!.Added);
        Assert.Equal(["kept.md"], run.Changes.Updated);
        Assert.Equal(["stale.md"], run.Changes.Deleted);
        Assert.True(run.Changes.IndexChanged);
        Assert.Equal(["MEMORY.md", "added.md", "kept.md"], FileNames(Store));
        Assert.Equal("kept, merged", await File.ReadAllTextAsync(Path.Combine(Store, "kept.md")));
        Assert.NotNull(ConsolidationLock.LastConsolidatedAt(Store));
        Assert.Contains(changes, change => change.Regions.Contains(ConfigChangeRegions.Memory));
        var detail = service.GetRunDetail(run.Id)!;
        Assert.Equal(["added.md", "kept.md", "stale.md", "MEMORY.md"], detail.Files.Select(static file => file.Name));
        Assert.Equal(("added", null, "new fact"), (detail.Files[0].Change, detail.Files[0].Baseline, detail.Files[0].Candidate));
        Assert.Equal(("updated", "kept", "kept, merged"), (detail.Files[1].Change, detail.Files[1].Baseline, detail.Files[1].Candidate));
        Assert.Equal(("deleted", "stale", null), (detail.Files[2].Change, detail.Files[2].Baseline, detail.Files[2].Candidate));
    }

    [Fact]
    public async Task StoreChangedWhileTheRunWorked_FailsTheRunAndLeavesTheStore()
    {
        WriteStore();
        _runner.Edit = input =>
        {
            EditCandidate(input);
            File.WriteAllText(Path.Combine(Store, "concurrent.md"), "saved while the run worked");
        };
        await using var service = _workspace.CreateService(_runner);

        var run = await RunAsync(service);

        Assert.Equal(DreamsRunStatuses.Failed, run.Status);
        Assert.Equal(DreamsConstants.StoreChangedErrorType, run.ErrorType);
        Assert.Equal(["MEMORY.md", "concurrent.md", "kept.md", "stale.md"], FileNames(Store));
        Assert.Equal("kept", await File.ReadAllTextAsync(Path.Combine(Store, "kept.md")));
        Assert.Null(ConsolidationLock.LastConsolidatedAt(Store));
    }

    [Fact]
    public async Task ArchiveAndDelete_RemoveRunsButNeverTouchTheStore()
    {
        WriteStore();
        _runner.Edit = EditCandidate;
        await using var service = _workspace.CreateService(_runner);
        var archived = await RunAsync(service);
        Assert.True(service.ArchiveRun(archived.Id)!.Archived);
        Assert.DoesNotContain(service.ListRuns(), run => run.Id == archived.Id);
        Assert.Contains(service.ListRuns(includeArchived: true), run => run.Id == archived.Id);
        var second = await RunAsync(service);

        Assert.Equal(archived.Id, service.DeleteRun(archived.Id)!.Id);
        Assert.Equal(second.Id, service.LoadLatestState()!.Id);
        Assert.Equal([second.Id], (await service.DeleteAllRunsAsync()).Select(static run => run.Id));

        Assert.Null(service.LoadLatestState());
        Assert.Empty(service.ListRuns(includeArchived: true));
        Assert.Equal(["MEMORY.md", "added.md", "kept.md"], FileNames(Store));
    }

    [Fact]
    public async Task Reset_CancelsTheActiveRunThenClearsStoresAndRuns()
    {
        WriteStore();
        var runner = new FakeDreamsRunner { BlockUntilReleased = true };
        await using var service = _workspace.CreateService(runner);
        await service.CreateRunAsync(new DreamsRunRequest());
        await runner.WaitUntilCalledAsync();

        await service.ResetAsync(() => MemoryScopes.ClearAll(new MemoryStore(_workspace.CraftPath)));

        Assert.True(runner.Canceled);
        Assert.False(service.IsRunning);
        Assert.Empty(Directory.EnumerateFileSystemEntries(Store));
        Assert.True(Directory.Exists(_workspace.Artifacts.DreamsDirectoryPath));
        Assert.Empty(Directory.EnumerateFileSystemEntries(_workspace.Artifacts.DreamsDirectoryPath));
    }

    [Fact]
    public async Task Cancel_EndsTheRunCanceledAndRestoresTheLockTime()
    {
        WriteStore();
        var runner = new FakeDreamsRunner { BlockUntilReleased = true };
        await using var service = _workspace.CreateService(runner);
        var run = await service.CreateRunAsync(new DreamsRunRequest());
        await runner.WaitUntilCalledAsync();

        await service.CancelRunAsync(run!.Id);
        var canceled = await _workspace.WaitForRunAsync(state => state.Id == run.Id && !state.IsRunning);

        Assert.Equal(DreamsRunStatuses.Canceled, canceled.Status);
        Assert.Null(ConsolidationLock.LastConsolidatedAt(Store));
        Assert.Equal(["MEMORY.md", "kept.md", "stale.md"], FileNames(Store));
    }

    private async Task<DreamsRunState> RunAsync(DreamsService service)
    {
        var run = await service.CreateRunAsync(new DreamsRunRequest());
        Assert.NotNull(run);
        return await _workspace.WaitForRunAsync(state => state.Id == run.Id && !state.IsRunning);
    }

    private void WriteStore()
    {
        DreamsTestWorkspace.WriteFile(Store, "kept.md", "kept");
        DreamsTestWorkspace.WriteFile(Store, "stale.md", "stale");
        DreamsTestWorkspace.WriteFile(Store, "MEMORY.md", "- [Kept](kept.md) — kept\n- [Stale](stale.md) — stale\n");
    }

    private static void EditCandidate(DreamsRunInput input)
    {
        File.WriteAllText(Path.Combine(input.CandidateDirectory, "kept.md"), "kept, merged");
        File.WriteAllText(Path.Combine(input.CandidateDirectory, "added.md"), "new fact");
        File.Delete(Path.Combine(input.CandidateDirectory, "stale.md"));
        File.WriteAllText(Path.Combine(input.CandidateDirectory, "MEMORY.md"), "- [Kept](kept.md) — kept\n- [Added](added.md) — new\n");
    }

    private static string[] FileNames(string directory) =>
        Directory.EnumerateFiles(directory, "*.md")
            .Select(static path => Path.GetFileName(path))
            .Order(StringComparer.Ordinal)
            .ToArray();
}
