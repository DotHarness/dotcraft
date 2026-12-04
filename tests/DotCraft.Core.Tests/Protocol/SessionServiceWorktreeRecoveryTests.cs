using DotCraft.Sessions;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class SessionServiceWorktreeRecoveryTests : SessionServiceWorktreeTestBase
{
    [Fact]
    public async Task GetWorktreeStatusAsync_TreatsRemnantDirectoryWithoutGitFileAsMissingWorktree()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/remnant-status");

        RunGit("worktree", "remove", "--force", worktree.Path);
        RunGit("branch", "-D", worktree.BranchName);
        CreateRemnantDirectory(worktree.Path);
        File.WriteAllText(Path.Combine(_tempDir, "README.md"), "main-dirty" + Environment.NewLine);

        var status = await service.GetWorktreeStatusAsync(thread.Id);

        Assert.True(status.Exists);
        Assert.False(status.IsGitWorktree);
        Assert.False(status.BranchExists);
        Assert.False(status.HasUncommittedChanges);
        Assert.Equal(worktree.BranchName, status.BranchName);
    }

    [Fact]
    public async Task UnarchiveThreadAsync_AutoDetachesToLocalWhenBranchWasDeletedAndRemnantExists()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/merged-and-deleted");
        await service.ArchiveThreadAsync(thread.Id);

        RunGit("branch", "-D", worktree.BranchName);
        CreateRemnantDirectory(worktree.Path);

        SessionThread? broadcastThread = null;
        service.ThreadUpdatedForBroadcast += updated => broadcastThread = updated;

        Assert.True(await service.UnarchiveThreadAsync(thread.Id));

        Assert.False(Directory.Exists(worktree.Path));
        Assert.NotNull(broadcastThread);
        Assert.Null(broadcastThread!.Worktree);

        var snapshot = await service.ReadThreadSnapshotAsync(thread.Id);
        Assert.Equal(ThreadStatus.Active, snapshot.Thread.Status);
        Assert.Null(snapshot.Thread.Worktree);
        Assert.Null(snapshot.Thread.Configuration?.ExecutionWorkspaceOverride);

        await using var reloadedService = CreateService(agentFactory);
        var reloaded = await reloadedService.ReadThreadSnapshotAsync(thread.Id);
        Assert.Equal(ThreadStatus.Active, reloaded.Thread.Status);
        Assert.Null(reloaded.Thread.Worktree);
        Assert.Null(reloaded.Thread.Configuration?.ExecutionWorkspaceOverride);
    }

    [Fact]
    public async Task UnarchiveThreadAsync_CleansRemnantDirectoryAndRestoresCheckoutWhenBranchStillExists()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/still-alive");
        await service.ArchiveThreadAsync(thread.Id);

        CreateRemnantDirectory(worktree.Path);

        Assert.True(await service.UnarchiveThreadAsync(thread.Id));

        Assert.True(File.Exists(Path.Combine(worktree.Path, ".git")));
        Assert.True(File.Exists(Path.Combine(worktree.Path, "README.md")));
        Assert.Equal(worktree.BranchName, RunGitCapture(worktree.Path, "branch", "--show-current").Trim());
        var snapshot = await service.ReadThreadSnapshotAsync(thread.Id);
        Assert.NotNull(snapshot.Thread.Worktree);
    }

    [Fact]
    public async Task HandoffThreadWorktreeAsync_ToLocalDetachesCleanlyWhenRemnantRemainsWithoutDetachingMainCheckout()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var originalMainBranch = RunGitCapture(_tempDir, "branch", "--show-current").Trim();
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/external-delete");

        RunGit("worktree", "remove", "--force", worktree.Path);
        RunGit("branch", "-D", worktree.BranchName);
        CreateRemnantDirectory(worktree.Path);

        var steps = new List<(string Step, string Status)>();
        var result = await service.HandoffThreadWorktreeAsync(new WorktreeHandoffOptions
        {
            ThreadId = thread.Id,
            Mode = WorktreeHandoffModes.Local,
            Progress = (step, status) => steps.Add((step, status))
        });

        Assert.Equal(WorktreeHandoffModes.Local, result.Mode);
        Assert.Null(result.Thread.Worktree);
        Assert.Null(result.Thread.Configuration?.ExecutionWorkspaceOverride);
        Assert.Equal(WorktreeDirtyHandoffStatuses.Skipped, result.DirtyHandoff?.Status);
        Assert.False(Directory.Exists(worktree.Path));
        Assert.Equal(originalMainBranch, RunGitCapture(_tempDir, "branch", "--show-current").Trim());
        Assert.Contains((WorktreeHandoffSteps.DetachWorktreeBranch, WorktreeHandoffStepStatuses.Skipped), steps);
        Assert.Contains((WorktreeHandoffSteps.CheckoutLocalBranch, WorktreeHandoffStepStatuses.Skipped), steps);
        Assert.Contains((WorktreeHandoffSteps.MoveThread, WorktreeHandoffStepStatuses.Completed), steps);
    }

    [Fact]
    public async Task HandoffThreadWorktreeAsync_ToLocalUsesLiveCheckedOutBranchAfterRename()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/initial-name");

        RunGitCapture(worktree.Path, "checkout", "-b", "feat/renamed-branch");
        RunGit("branch", "-D", "dotcraft/initial-name");
        File.WriteAllText(Path.Combine(worktree.Path, "renamed.txt"), "from renamed branch" + Environment.NewLine);

        var result = await service.HandoffThreadWorktreeAsync(new WorktreeHandoffOptions
        {
            ThreadId = thread.Id,
            Mode = WorktreeHandoffModes.Local
        });

        Assert.Equal(WorktreeHandoffModes.Local, result.Mode);
        Assert.Null(result.Thread.Worktree);
        Assert.Equal("feat/renamed-branch", RunGitCapture(_tempDir, "branch", "--show-current").Trim());
        Assert.Equal("from renamed branch" + Environment.NewLine, File.ReadAllText(Path.Combine(_tempDir, "renamed.txt")));
    }

    [Fact]
    public async Task SubmitInputAsync_FailsClearlyWhenWorktreeRemnantExistsAndBranchWasDeleted()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/turn-deleted");

        RunGit("worktree", "remove", "--force", worktree.Path);
        RunGit("branch", "-D", worktree.BranchName);
        CreateRemnantDirectory(worktree.Path);

        var events = new List<SessionEvent>();
        await foreach (var ev in service.SubmitInputAsync(thread.Id, [new TextContent("continue")]))
            events.Add(ev);

        var failed = Assert.Single(events, ev => ev.EventType == SessionEventType.TurnFailed);
        Assert.Equal(TurnStatus.Failed, failed.TurnPayload?.Status);
        Assert.Contains(worktree.BranchName, failed.TurnPayload?.Error ?? string.Empty, StringComparison.Ordinal);
    }

    [Fact]
    public async Task RestoreWorktreeAsync_CleansRemnantWhenBranchExistsAndFailsWhenBranchDeleted()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/restore-rpc");

        RunGit("worktree", "remove", "--force", worktree.Path);
        CreateRemnantDirectory(worktree.Path);

        var missingStatus = await service.GetWorktreeStatusAsync(thread.Id);
        Assert.False(missingStatus.IsGitWorktree);
        Assert.True(missingStatus.BranchExists);

        var restored = await service.RestoreWorktreeAsync(thread.Id);
        Assert.True(restored.IsGitWorktree);
        Assert.True(restored.BranchExists);
        Assert.True(File.Exists(Path.Combine(worktree.Path, ".git")));

        RunGit("worktree", "remove", "--force", worktree.Path);
        RunGit("branch", "-D", worktree.BranchName);
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.RestoreWorktreeAsync(thread.Id));
    }

    private static void CreateRemnantDirectory(string worktreePath)
    {
        var nested = Path.Combine(worktreePath, "packages", "demo", "node_modules");
        Directory.CreateDirectory(nested);
        File.WriteAllText(Path.Combine(nested, "leftover.txt"), "leftover");
    }
}
