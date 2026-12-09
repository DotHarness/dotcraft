using DotCraft.SourceControl;
using DotCraft.Utilities;
using Xunit;

namespace DotCraft.Tests.SourceControl;

public sealed class GitReviewTests : IDisposable
{
    private readonly string _repo = Directory.CreateDirectory(
        Path.Combine(Path.GetTempPath(), $"git_review_{Guid.NewGuid():N}")).FullName;

    public void Dispose()
    {
        try
        {
            foreach (var file in Directory.EnumerateFiles(_repo, "*", SearchOption.AllDirectories))
                File.SetAttributes(file, FileAttributes.Normal);
            Directory.Delete(_repo, recursive: true);
        }
        catch
        {
        }
    }

    [Fact]
    public async Task Sources_SplitStagedUnstagedAndUntrackedChanges()
    {
        await InitAsync("main");
        Write("staged.txt", "a\n");
        Write("unstaged.txt", "a\nb\n");
        await CommitAllAsync("base");
        Write("staged.txt", "a\nchanged\n");
        await GitAsync("add", "staged.txt");
        Write("unstaged.txt", "a\n");
        Write("new/untracked.txt", "one\ntwo\nthree");

        var uncommitted = await SummaryAsync(GitReviewSource.Uncommitted);
        var unstaged = await SummaryAsync(GitReviewSource.Unstaged);
        var staged = await SummaryAsync(GitReviewSource.Staged);

        Assert.Equal(["new/untracked.txt", "staged.txt", "unstaged.txt"], uncommitted.Files!.Select(f => f.Path));
        Assert.Equal(new GitReviewFile("new/untracked.txt", null, "untracked", 3, 0, false), uncommitted.Files![0]);
        Assert.Equal(new GitReviewFile("staged.txt", null, "modified", 1, 0, false), uncommitted.Files![1]);
        Assert.Equal(new GitReviewFile("unstaged.txt", null, "modified", 0, 1, false), uncommitted.Files![2]);
        Assert.Equal(["new/untracked.txt", "unstaged.txt"], unstaged.Files!.Select(f => f.Path));
        Assert.Equal(["staged.txt"], staged.Files!.Select(f => f.Path));
        Assert.Equal("main", uncommitted.Branch);
        Assert.Null(uncommitted.Base);
    }

    [Fact]
    public async Task Renames_ReportPreviousPathAndDiffAsRename()
    {
        await InitAsync("main");
        Write("old.txt", string.Concat(Enumerable.Range(0, 20).Select(i => $"line {i}\n")));
        await CommitAllAsync("base");
        await GitAsync("mv", "old.txt", "renamed.txt");

        var summary = await SummaryAsync(GitReviewSource.Uncommitted);
        var diff = await GitReview.ReadDiffAsync(_repo, GitReviewSource.Uncommitted, null, ["renamed.txt"], CancellationToken.None);

        Assert.Equal(new GitReviewFile("renamed.txt", "old.txt", "renamed", 0, 0, false), Assert.Single(summary.Files!));
        Assert.Contains("rename from old.txt", Assert.Single(diff.Files!).Diff);
    }

    [Fact]
    public async Task BinaryAndUnchangedFiles_HaveNoRenderableDiff()
    {
        await InitAsync("main");
        File.WriteAllBytes(Path.Combine(_repo, "image.bin"), [1, 0, 2]);
        Write("same.txt", "x\n");
        await CommitAllAsync("base");
        File.WriteAllBytes(Path.Combine(_repo, "image.bin"), [1, 0, 3]);
        File.WriteAllBytes(Path.Combine(_repo, "new.bin"), [0, 0]);

        var summary = await SummaryAsync(GitReviewSource.Uncommitted);
        var diff = await GitReview.ReadDiffAsync(_repo, GitReviewSource.Uncommitted, null, ["image.bin", "new.bin", "same.txt"], CancellationToken.None);

        Assert.All(summary.Files!, file => Assert.True(file.Binary));
        Assert.Equal(
            [new GitReviewFileDiff("image.bin", "", true), new GitReviewFileDiff("new.bin", "", true), new GitReviewFileDiff("same.txt", "", false)],
            diff.Files!);
    }

    [Fact]
    public async Task DiffPaths_MatchLiterally()
    {
        await InitAsync("main");
        Write("[draft].md", "draft\n");
        Write("d.md", "d\n");
        await CommitAllAsync("base");
        Write("[draft].md", "draft changed\n");
        Write("d.md", "d changed\n");

        var diff = await GitReview.ReadDiffAsync(_repo, GitReviewSource.Unstaged, null, ["[draft].md"], CancellationToken.None);

        var file = Assert.Single(diff.Files!);
        Assert.Contains("+++ b/[draft].md", file.Diff);
        Assert.DoesNotContain("b/d.md", file.Diff);
    }

    [Fact]
    public async Task UntrackedSymlink_IsReviewedAsALinkWithoutReadingItsTarget()
    {
        await InitAsync("main");
        await CommitAllAsync("base");
        var outside = Path.Combine(Path.GetTempPath(), $"review-outside-{Guid.NewGuid():N}.txt");
        File.WriteAllText(outside, "secret\n");
        try
        {
            try
            {
                File.CreateSymbolicLink(Path.Combine(_repo, "link.txt"), outside);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or PlatformNotSupportedException)
            {
                return;
            }

            var summary = await GitReview.ReadSummaryAsync(_repo, GitReviewSource.Unstaged, null, CancellationToken.None);
            var diff = await GitReview.ReadDiffAsync(_repo, GitReviewSource.Unstaged, null, ["link.txt"], CancellationToken.None);

            var file = Assert.Single(summary.Files!);
            Assert.Equal((1, 0, false), (file.Additions, file.Deletions, file.Binary));
            var text = Assert.Single(diff.Files!).Diff;
            Assert.Contains("new file mode 120000", text);
            Assert.DoesNotContain("secret", text);
        }
        finally
        {
            File.Delete(outside);
        }
    }

    [Fact]
    public async Task UntrackedDiff_IsAnAddedFileDiff()
    {
        await InitAsync("main");
        await CommitAllAsync("base");
        Write("notes.md", "first\nsecond");

        var diff = await GitReview.ReadDiffAsync(_repo, GitReviewSource.Unstaged, null, ["notes.md"], CancellationToken.None);

        Assert.Equal(
            "diff --git a/notes.md b/notes.md\nnew file mode 100644\n--- /dev/null\n+++ b/notes.md\n@@ -0,0 +1,2 @@\n+first\n+second\n\\ No newline at end of file\n",
            Assert.Single(diff.Files!).Diff);
    }

    [Fact]
    public async Task UntrackedFiles_AreCappedAndTheRestCounted()
    {
        await InitAsync("main");
        await CommitAllAsync("base");
        for (var i = 0; i < GitReview.MaxUntrackedFiles + 2; i++)
            Write($"gen/{i:D4}.txt", "x\n");

        var summary = await SummaryAsync(GitReviewSource.Uncommitted);

        Assert.Equal(GitReview.MaxUntrackedFiles, summary.Files!.Count);
        Assert.Equal(2, summary.UntrackedOmitted);
    }

    [Fact]
    public async Task Branch_ComparesMergeBaseWithWorkingTree()
    {
        await InitAsync("main");
        Write("a.txt", "a\n");
        await CommitAllAsync("base");
        var mergeBase = await ReadAsync("rev-parse", "HEAD");
        await GitAsync("checkout", "-b", "feature");
        Write("committed.txt", "c\n");
        await CommitAllAsync("feature work");
        await GitAsync("checkout", "main");
        Write("main-only.txt", "m\n");
        await CommitAllAsync("main moves on");
        await GitAsync("checkout", "feature");
        Write("a.txt", "a\nwip\n");

        var summary = await SummaryAsync(GitReviewSource.Branch);

        Assert.Equal(new GitReviewBase("main", mergeBase), summary.Base);
        Assert.Equal(["a.txt", "committed.txt"], summary.Files!.Select(f => f.Path));
    }

    [Fact]
    public async Task Branch_PrefersTheRecordedWorktreeBaseOverHeadNamedRefs()
    {
        await InitAsync("trunk");
        Write("a.txt", "a\n");
        await CommitAllAsync("base");
        var recorded = await ReadAsync("rev-parse", "HEAD");
        Write("b.txt", "b\n");
        await CommitAllAsync("after");

        var withoutHint = await SummaryAsync(GitReviewSource.Branch);
        var withHint = await GitReview.ReadSummaryAsync(_repo, GitReviewSource.Branch, new GitReviewBaseHint("HEAD", recorded), CancellationToken.None);

        Assert.Equal(GitReviewStatus.NoBase, withoutHint.Status);
        Assert.Equal(recorded, withHint.Base!.MergeBaseSha);
        Assert.Equal(["b.txt"], withHint.Files!.Select(f => f.Path));
    }

    [Fact]
    public async Task UnbornHead_ReviewsUncommittedAndHasNoBranchBase()
    {
        await InitAsync("main");
        Write("first.txt", "1\n");
        await GitAsync("add", "first.txt");
        Write("loose.txt", "2\n");

        var uncommitted = await SummaryAsync(GitReviewSource.Uncommitted);
        var branch = await SummaryAsync(GitReviewSource.Branch);

        Assert.Equal(["first.txt", "loose.txt"], uncommitted.Files!.Select(f => f.Path));
        Assert.Null(uncommitted.HeadSha);
        Assert.Equal(GitReviewStatus.NoBase, branch.Status);
    }

    [Fact]
    public async Task FolderOutsideARepository_IsNotARepository()
    {
        var summary = await SummaryAsync(GitReviewSource.Uncommitted);

        Assert.Equal(GitReviewStatus.NotRepository, summary.Status);
    }

    [Fact]
    public async Task FilterIgnored_DropsOnlyIgnoredPaths()
    {
        await InitAsync("main");
        Write(".gitignore", "bin/\n");
        Write("bin/out.dll", "x");
        Write("src/a.cs", "x");

        var kept = await GitReview.FilterIgnoredAsync(_repo, ["bin/out.dll", "src/a.cs"], CancellationToken.None);

        Assert.Equal(["src/a.cs"], kept);
    }

    private Task<GitReviewSummary> SummaryAsync(GitReviewSource source) =>
        GitReview.ReadSummaryAsync(_repo, source, null, CancellationToken.None);

    private async Task InitAsync(string branch)
    {
        await GitAsync("init", "-b", branch);
        await GitAsync("config", "core.autocrlf", "false");
        await GitAsync("config", "user.name", "Test");
        await GitAsync("config", "user.email", "test@example.com");
        await GitAsync("config", "commit.gpgsign", "false");
    }

    private async Task CommitAllAsync(string message)
    {
        await GitAsync("add", "-A");
        await GitAsync("commit", "--allow-empty", "-m", message);
    }

    private void Write(string relativePath, string content)
    {
        var path = Path.Combine(_repo, relativePath);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content);
    }

    private async Task<string> ReadAsync(params string[] args)
    {
        var result = await GitProcessRunner.RunAsync(_repo, args, TimeSpan.FromSeconds(30), CancellationToken.None);
        Assert.True(result.ExitCode == 0, result.StdErr);
        return result.StdOut.Trim();
    }

    private Task GitAsync(params string[] args) => ReadAsync(args);
}
