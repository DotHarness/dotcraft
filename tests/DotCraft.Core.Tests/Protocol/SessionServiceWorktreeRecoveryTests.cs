using System.Text.Json;
using DotCraft.Sessions;
using DotCraft.Tools;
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

        Assert.True(File.Exists(Path.Combine(worktree.Path, "packages", "demo", "node_modules", "leftover.txt")));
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
        var backupDir = Assert.Single(Directory.GetDirectories(
            Path.GetDirectoryName(worktree.Path)!,
            $"{Path.GetFileName(worktree.Path)}.remnant-*"));
        Assert.True(File.Exists(Path.Combine(backupDir, "packages", "demo", "node_modules", "leftover.txt")));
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
        Assert.True(File.Exists(Path.Combine(worktree.Path, "packages", "demo", "node_modules", "leftover.txt")));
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

    [Fact]
    public async Task HandoffThreadWorktreeAsync_ToLocalRejectsDifferentRepositoryWithoutDeletingLiveWorktree()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/cross-repo-guard");
        File.WriteAllText(Path.Combine(worktree.Path, "unsaved.txt"), "keep me");

        var otherRepo = Path.Combine(Path.GetTempPath(), "dotcraft-other-repo", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(otherRepo);
        try
        {
            RunGitCapture(otherRepo, "init");
            RunGitCapture(otherRepo, "config", "user.email", "test@example.com");
            RunGitCapture(otherRepo, "config", "user.name", "Test User");
            File.WriteAllText(Path.Combine(otherRepo, "OTHER.md"), "other");
            RunGitCapture(otherRepo, "add", "OTHER.md");
            RunGitCapture(otherRepo, "commit", "-m", "init");

            var loaded = await service.GetThreadAsync(thread.Id);
            loaded.Configuration!.Cwd = otherRepo;

            await Assert.ThrowsAsync<InvalidOperationException>(() => service.HandoffThreadWorktreeAsync(new WorktreeHandoffOptions
            {
                ThreadId = thread.Id,
                Mode = WorktreeHandoffModes.Local
            }));

            Assert.True(File.Exists(Path.Combine(worktree.Path, ".git")));
            Assert.Equal("keep me", File.ReadAllText(Path.Combine(worktree.Path, "unsaved.txt")));
        }
        finally
        {
            try { DeleteDirectoryForce(otherRepo); }
            catch { }
        }
    }

    [Fact]
    public async Task ArchiveAndUnarchive_PersistsRenamedWorktreeBranchAndRestoresIt()
    {
        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/old-branch-name");

        RunGitCapture(worktree.Path, "branch", "-m", "dotcraft/old-branch-name", "feat/renamed-live");

        await service.ArchiveThreadAsync(thread.Id);
        Assert.False(Directory.Exists(worktree.Path));

        Assert.True(await service.UnarchiveThreadAsync(thread.Id));

        Assert.True(File.Exists(Path.Combine(worktree.Path, ".git")));
        Assert.Equal("feat/renamed-live", RunGitCapture(worktree.Path, "branch", "--show-current").Trim());
        var snapshot = await service.ReadThreadSnapshotAsync(thread.Id);
        Assert.Equal("feat/renamed-live", snapshot.Thread.Worktree?.BranchName);
    }

    [Fact]
    public async Task RestoreWorktreeAsync_SucceedsWhenOriginalSourceSubdirectoryNoLongerExists()
    {
        var subDir = Path.Combine(_tempDir, "only-on-temp-branch");
        Directory.CreateDirectory(subDir);
        File.WriteAllText(Path.Combine(subDir, "item.txt"), "sub");
        RunGit("add", "only-on-temp-branch/item.txt");
        RunGit("commit", "-m", "add subdir");

        await using var agentFactory = CreateAgentFactory();
        var service = CreateService(agentFactory);
        var thread = await service.CreateThreadAsync(MakeIdentity());
        var worktree = await HandoffAsync(service, thread.Id, "dotcraft/subdir-source");
        var loaded = await service.GetThreadAsync(thread.Id);
        loaded.Worktree = worktree with { SourceWorkspacePath = subDir };

        Directory.Delete(subDir, recursive: true);

        var healthyStatus = await service.RestoreWorktreeAsync(thread.Id);
        Assert.True(healthyStatus.IsGitWorktree);

        RunGit("worktree", "remove", "--force", worktree.Path);
        var restoredStatus = await service.RestoreWorktreeAsync(thread.Id);
        Assert.True(restoredStatus.IsGitWorktree);
    }

    [Fact]
    public async Task HandoffThreadWorktreeAsync_ToLocalDetachesMissingWorktreeWhenOrdinaryCwdIsNotGitRepo()
    {
        var nonGitDir = Path.Combine(Path.GetTempPath(), "dotcraft-nongit-cwd", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(nonGitDir);
        try
        {
            await using var agentFactory = CreateAgentFactory();
            var service = CreateService(agentFactory);
            var thread = await service.CreateThreadAsync(MakeIdentity());
            var worktree = await HandoffAsync(service, thread.Id, "dotcraft/detach-nongit-cwd");

            RunGit("worktree", "remove", "--force", worktree.Path);
            CreateRemnantDirectory(worktree.Path);

            var loaded = await service.GetThreadAsync(thread.Id);
            loaded.Configuration ??= new ThreadConfiguration();
            loaded.Configuration.Cwd = nonGitDir;

            var result = await service.HandoffThreadWorktreeAsync(new WorktreeHandoffOptions
            {
                ThreadId = thread.Id,
                Mode = WorktreeHandoffModes.Local
            });

            Assert.Equal(WorktreeHandoffModes.Local, result.Mode);
            Assert.Equal(WorktreeDirtyHandoffStatuses.Skipped, result.DirtyHandoff?.Status);
            Assert.Null(result.Thread.Worktree);
            Assert.Null(result.Thread.Configuration?.ExecutionWorkspaceOverride);
            Assert.Equal(nonGitDir, result.Thread.Configuration?.Cwd);
            Assert.True(File.Exists(Path.Combine(worktree.Path, "packages", "demo", "node_modules", "leftover.txt")));
        }
        finally
        {
            try { Directory.Delete(nonGitDir, recursive: true); }
            catch { }
        }
    }

    [Fact]
    public async Task UnarchiveThreadAsync_RestoresFromRecordedSourceRepoWhenDifferentRepoSubdirectoryDisappears()
    {
        var otherRepo = Path.Combine(Path.GetTempPath(), "dotcraft-other-source-repo", Guid.NewGuid().ToString("N"));
        var otherSubdir = Path.Combine(otherRepo, "feature-subdir");
        Directory.CreateDirectory(otherSubdir);
        try
        {
            RunGitCapture(otherRepo, "init");
            RunGitCapture(otherRepo, "config", "user.email", "test@example.com");
            RunGitCapture(otherRepo, "config", "user.name", "Test User");
            File.WriteAllText(Path.Combine(otherSubdir, "file.txt"), "hello");
            RunGitCapture(otherRepo, "add", "feature-subdir/file.txt");
            RunGitCapture(otherRepo, "commit", "-m", "init other repo");

            await using var agentFactory = CreateAgentFactory();
            var service = CreateService(agentFactory);
            var thread = await service.CreateThreadAsync(
                MakeIdentity(),
                new ThreadConfiguration { Cwd = otherSubdir });
            var worktree = await HandoffAsync(service, thread.Id, "dotcraft/other-repo-subdir");

            Assert.Equal(Path.GetFullPath(otherRepo), worktree.SourceRepositoryRoot);

            await service.ArchiveThreadAsync(thread.Id);
            Assert.False(Directory.Exists(worktree.Path));

            // Simulate the source repo switching to a branch where the original subdir no longer exists.
            Directory.Delete(otherSubdir, recursive: true);

            Assert.True(await service.UnarchiveThreadAsync(thread.Id));

            Assert.True(File.Exists(Path.Combine(worktree.Path, ".git")));
            Assert.Equal(worktree.BranchName, RunGitCapture(worktree.Path, "branch", "--show-current").Trim());
            var snapshot = await service.ReadThreadSnapshotAsync(thread.Id);
            Assert.NotNull(snapshot.Thread.Worktree);
            Assert.Equal(worktree.Path, snapshot.Thread.Configuration?.ExecutionWorkspaceOverride);
        }
        finally
        {
            try { DeleteDirectoryForce(otherRepo); }
            catch { }
        }
    }

    [Fact]
    public async Task UnarchiveThreadAsync_DoesNotAutoDetachWhenSourceRepositoryCannotBeVerified()
    {
        var otherRepo = Path.Combine(Path.GetTempPath(), "dotcraft-unverified-repo", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(otherRepo);
        try
        {
            RunGitCapture(otherRepo, "init");
            RunGitCapture(otherRepo, "config", "user.email", "test@example.com");
            RunGitCapture(otherRepo, "config", "user.name", "Test User");
            File.WriteAllText(Path.Combine(otherRepo, "README.md"), "other");
            RunGitCapture(otherRepo, "add", "README.md");
            RunGitCapture(otherRepo, "commit", "-m", "init other repo");

            await using var agentFactory = CreateAgentFactory();
            var service = CreateService(agentFactory);
            var thread = await service.CreateThreadAsync(
                MakeIdentity(),
                new ThreadConfiguration { Cwd = otherRepo });
            var worktree = await HandoffAsync(service, thread.Id, "dotcraft/missing-source-repo");

            await service.ArchiveThreadAsync(thread.Id);
            Assert.False(Directory.Exists(worktree.Path));

            // Remove the source repository so its branch state cannot be verified.
            DeleteDirectoryForce(otherRepo);

            Assert.True(await service.UnarchiveThreadAsync(thread.Id));

            var snapshot = await service.ReadThreadSnapshotAsync(thread.Id);
            Assert.NotNull(snapshot.Thread.Worktree);
            Assert.Equal(worktree.BranchName, snapshot.Thread.Worktree!.BranchName);
            Assert.Equal(worktree.Path, snapshot.Thread.Configuration?.ExecutionWorkspaceOverride);

            var status = await service.GetWorktreeStatusAsync(thread.Id);
            Assert.False(status.IsGitWorktree);
            Assert.False(status.BranchExists);

            var handoff = await service.HandoffThreadWorktreeAsync(new WorktreeHandoffOptions
            {
                ThreadId = thread.Id,
                Mode = WorktreeHandoffModes.Local
            });
            Assert.Equal(WorktreeHandoffModes.Local, handoff.Mode);
            Assert.Equal(WorktreeDirtyHandoffStatuses.Skipped, handoff.DirtyHandoff?.Status);
            Assert.Null(handoff.Thread.Worktree);
            Assert.Null(handoff.Thread.Configuration?.ExecutionWorkspaceOverride);
        }
        finally
        {
            try { DeleteDirectoryForce(otherRepo); }
            catch { }
        }
    }

    [Fact]
    public async Task ArchiveThreadAsync_ColdThreadWithRenamedBranchPreservesBaselineSettings()
    {
        await using var agentFactory = CreateAgentFactory();
        string threadId;
        ThreadWorktreeInfo worktree;
        await using (var seed = CreateService(agentFactory))
        {
            var thread = await seed.CreateThreadAsync(
                MakeIdentity(),
                new ThreadConfiguration
                {
                    Model = "custom-model-archive",
                    Cwd = _tempDir
                },
                composition: new ThreadComposition { SystemPrompt = "Preserve archive prompt." });
            threadId = thread.Id;
            await _store.CommitDynamicToolDeclarationsAsync(
                thread,
                [new ThreadDynamicToolDeclaration(null, null, "SaveNote", "Save a note", JsonSerializer.SerializeToElement(new { type = "object" }), false, null)],
                CancellationToken.None);
            worktree = await HandoffAsync(seed, threadId, "dotcraft/cold-archive-old");
        }

        RunGitCapture(worktree.Path, "branch", "-m", "dotcraft/cold-archive-old", "feat/cold-archive-renamed");

        await using (var coldService = CreateService(agentFactory))
        {
            Assert.Null(coldService.TryGetLoadedThread(threadId));
            Assert.True(await coldService.ArchiveThreadAsync(threadId));
            Assert.Null(coldService.TryGetLoadedThread(threadId));
            Assert.False(Directory.Exists(worktree.Path));
        }

        await using (var verifyService = CreateService(agentFactory))
        {
            var stored = Assert.IsType<SessionThread>(await _store.LoadThreadAsync(threadId));
            Assert.Equal(ThreadStatus.Archived, stored.Status);
            Assert.Equal("feat/cold-archive-renamed", stored.Worktree?.BranchName);
            Assert.Equal("custom-model-archive", stored.Configuration?.Model);
            Assert.Equal(_tempDir, stored.Configuration?.Cwd);
            Assert.Equal(worktree.Path, stored.Configuration?.ExecutionWorkspaceOverride);
            Assert.Equal("Preserve archive prompt.", stored.Composition?.SystemPrompt);
            Assert.Equal("SaveNote", Assert.Single(stored.DynamicToolDeclarations).Name);

            Assert.True(await verifyService.UnarchiveThreadAsync(threadId));
            Assert.True(File.Exists(Path.Combine(worktree.Path, ".git")));
            Assert.Equal("feat/cold-archive-renamed", RunGitCapture(worktree.Path, "branch", "--show-current").Trim());
        }
    }

    [Fact]
    public async Task UnarchiveThreadAsync_ColdAutoDetachPreservesBaselineSettings()
    {
        await using var agentFactory = CreateAgentFactory();
        string threadId;
        ThreadWorktreeInfo worktree;
        await using (var seed = CreateService(agentFactory))
        {
            var thread = await seed.CreateThreadAsync(
                MakeIdentity(),
                new ThreadConfiguration
                {
                    Model = "custom-model-unarchive",
                    Cwd = _tempDir
                },
                composition: new ThreadComposition { SystemPrompt = "Preserve unarchive prompt." });
            threadId = thread.Id;
            await _store.CommitDynamicToolDeclarationsAsync(
                thread,
                [new ThreadDynamicToolDeclaration(null, null, "LookupDoc", "Look up a doc", JsonSerializer.SerializeToElement(new { type = "object" }), false, null)],
                CancellationToken.None);
            worktree = await HandoffAsync(seed, threadId, "dotcraft/cold-unarchive-deleted");
            await seed.ArchiveThreadAsync(threadId);
        }

        Assert.False(Directory.Exists(worktree.Path));
        RunGit("branch", "-D", worktree.BranchName);

        await using (var coldService = CreateService(agentFactory))
        {
            SessionThread? broadcast = null;
            coldService.ThreadUpdatedForBroadcast += updated => broadcast = updated;

            Assert.Null(coldService.TryGetLoadedThread(threadId));
            Assert.True(await coldService.UnarchiveThreadAsync(threadId));
            Assert.Null(coldService.TryGetLoadedThread(threadId));

            Assert.NotNull(broadcast);
            Assert.Null(broadcast!.Worktree);
            Assert.Equal("custom-model-unarchive", broadcast.Configuration?.Model);
            Assert.Null(broadcast.Configuration?.ExecutionWorkspaceOverride);
        }

        var stored = Assert.IsType<SessionThread>(await _store.LoadThreadAsync(threadId));
        Assert.Equal(ThreadStatus.Active, stored.Status);
        Assert.Null(stored.Worktree);
        Assert.Null(stored.Configuration?.ExecutionWorkspaceOverride);
        Assert.Equal("custom-model-unarchive", stored.Configuration?.Model);
        Assert.Equal(_tempDir, stored.Configuration?.Cwd);
        Assert.Equal("Preserve unarchive prompt.", stored.Composition?.SystemPrompt);
        Assert.Equal("LookupDoc", Assert.Single(stored.DynamicToolDeclarations).Name);
    }

    private static void CreateRemnantDirectory(string worktreePath)
    {
        var nested = Path.Combine(worktreePath, "packages", "demo", "node_modules");
        Directory.CreateDirectory(nested);
        File.WriteAllText(Path.Combine(nested, "leftover.txt"), "leftover");
    }

    private static void DeleteDirectoryForce(string path)
    {
        if (!Directory.Exists(path))
            return;

        foreach (var file in Directory.EnumerateFiles(path, "*", SearchOption.AllDirectories))
            File.SetAttributes(file, FileAttributes.Normal);

        Directory.Delete(path, recursive: true);
    }
}
