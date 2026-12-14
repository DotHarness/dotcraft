using System.Diagnostics;
using Microsoft.Extensions.Logging.Abstractions;
using DotCraft.Oratorio.Data;
using DotCraft.Oratorio.GitHub;
using DotCraft.Oratorio.Services;

namespace DotCraft.Oratorio.Tests;

public sealed class ReviewDiffProviderTests
{
    [Fact]
    public async Task GitLocalDiff_WithExplicitRange_ExcludesChangesOutsideTheMergeRequestBase()
    {
        var repo = Directory.CreateTempSubdirectory("oratorio-local-diff-").FullName;
        try
        {
            await GitAsync(repo, "init", "-q", "-b", "main");
            await File.WriteAllTextAsync(Path.Combine(repo, "a.txt"), "one\ntwo\nthree\nfour\nfive\n");
            await GitAsync(repo, "add", ".");
            await GitAsync(repo, "commit", "-q", "-m", "base");
            await GitAsync(repo, "branch", "release");
            await File.WriteAllTextAsync(Path.Combine(repo, "a.txt"), "ONE\ntwo\nthree\nfour\nfive\n");
            await GitAsync(repo, "commit", "-q", "-am", "main only");
            await GitAsync(repo, "switch", "-q", "release");
            var releaseSha = await GitAsync(repo, "rev-parse", "HEAD");
            await File.WriteAllTextAsync(Path.Combine(repo, "a.txt"), "one\ntwo\nthree\nfour\nFIVE\n");
            await GitAsync(repo, "commit", "-q", "-am", "merge request change");
            var headSha = await GitAsync(repo, "rev-parse", "HEAD");
            var provider = new GitReviewLocalDiffProvider(NullLogger<GitReviewLocalDiffProvider>.Instance);

            var patch = await provider.GetFilePatchAsync(new OratorioRun { WorktreePath = repo }, "a.txt", releaseSha, headSha, CancellationToken.None);
            var missing = await provider.GetFilePatchAsync(new OratorioRun { WorktreePath = repo }, "a.txt", new string('0', 40), headSha, CancellationToken.None);

            Assert.Contains("+FIVE", patch);
            Assert.DoesNotContain("ONE", patch);
            Assert.Null(missing);
        }
        finally
        {
            foreach (var file in Directory.EnumerateFiles(repo, "*", SearchOption.AllDirectories))
            {
                File.SetAttributes(file, FileAttributes.Normal);
            }

            Directory.Delete(repo, recursive: true);
        }
    }

    private static async Task<string> GitAsync(string workspace, params string[] arguments)
    {
        var startInfo = new ProcessStartInfo("git")
        {
            WorkingDirectory = workspace,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false
        };
        foreach (var argument in arguments)
        {
            startInfo.ArgumentList.Add(argument);
        }

        startInfo.Environment["GIT_AUTHOR_NAME"] = "Oratorio Test";
        startInfo.Environment["GIT_AUTHOR_EMAIL"] = "oratorio-test@example.test";
        startInfo.Environment["GIT_COMMITTER_NAME"] = "Oratorio Test";
        startInfo.Environment["GIT_COMMITTER_EMAIL"] = "oratorio-test@example.test";
        using var process = Process.Start(startInfo)!;
        var output = await process.StandardOutput.ReadToEndAsync();
        var error = await process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync();
        Assert.True(process.ExitCode == 0, error);
        return output.Trim();
    }

    [Fact]
    public void BuildAnchorsFromPatch_TracksAddedDeletedAndContextLines()
    {
        var anchors = ReviewDiffProvider.BuildAnchorsFromPatch("""
@@ -10,3 +10,4 @@ public sealed class Example
 context before
-deleted value
+added value
+second added value
 context after
""");

        Assert.True(anchors.Has("LEFT", 10));
        Assert.True(anchors.Has("RIGHT", 10));
        Assert.True(anchors.Has("LEFT", 11));
        Assert.True(anchors.Has("RIGHT", 11));
        Assert.True(anchors.Has("RIGHT", 12));
        Assert.True(anchors.Has("LEFT", 12));
        Assert.True(anchors.Has("RIGHT", 13));
        Assert.False(anchors.Has("LEFT", 13));
    }

    [Fact]
    public void FindRightTextMatches_ResolvesWholeMultiLinePythonCall()
    {
        var anchors = ReviewDiffProvider.BuildAnchorsFromPatch("""
@@ -81,7 +81,7 @@ jobs:
         if package_version and package_version != version:
-            print(
-                f"::warning title=Version mismatch::package.json is {package_version}, "
-            )
+            print(
+                f"::warning title=Version mismatch::package.json is {package_version}, "
+            )
         emit_release_notes()
""");

        var matches = anchors.FindRightTextMatches("""
            print(
                f"::warning title=Version mismatch::package.json is {package_version}, "
            )
""");

        var match = Assert.Single(matches);
        Assert.Equal(82, match.StartLine);
        Assert.Equal(84, match.EndLine);
    }

    [Fact]
    public async Task BuildAnchorMapAsync_PreservesRenamePreviousPathAsChanged()
    {
        var gitHub = new FakeGitHubApiClient();
        gitHub.PullRequestFiles.Clear();
        gitHub.PullRequestFiles.Add(new GitHubChangedFile(
            "src/NewName.cs",
            "renamed",
            1,
            1,
            2,
            """
@@ -4,2 +4,2 @@ public sealed class NewName
-old value
+new value
 context
""",
            "src/OldName.cs"));
        var provider = new ReviewDiffProvider(gitHub, new FakeReviewLocalDiffProvider(), NullLogger<ReviewDiffProvider>.Instance);

        var map = await provider.BuildAnchorMapAsync(
            new OratorioRun(),
            new GitHubRepositoryRef("dotcraft", "oratorio"),
            184,
            ["src/NewName.cs", "src/OldName.cs"],
            CancellationToken.None);

        Assert.True(map.ContainsChangedPath("src/NewName.cs"));
        Assert.True(map.ContainsChangedPath("src/OldName.cs"));
        Assert.True(map.TryGetAnchors("src/NewName.cs", out var anchors));
        Assert.True(anchors.Has("LEFT", 4));
        Assert.True(anchors.Has("RIGHT", 4));
    }

    [Fact]
    public async Task BuildAnchorMapAsync_UsesLocalPatchWhenGitHubPatchIsMissing()
    {
        var gitHub = new FakeGitHubApiClient();
        gitHub.PullRequestFiles.Clear();
        gitHub.PullRequestFiles.Add(new GitHubChangedFile("src/MissingPatch.cs", "modified", 1, 0));
        var localDiff = new FakeReviewLocalDiffProvider(new Dictionary<string, string>
        {
            ["src/MissingPatch.cs"] = """
@@ -8,2 +8,3 @@ public sealed class MissingPatch
 context
+added locally
 tail
"""
        });
        var provider = new ReviewDiffProvider(gitHub, localDiff, NullLogger<ReviewDiffProvider>.Instance);

        var map = await provider.BuildAnchorMapAsync(
            new OratorioRun(),
            new GitHubRepositoryRef("dotcraft", "oratorio"),
            184,
            ["src/MissingPatch.cs"],
            CancellationToken.None);

        Assert.Equal(["src/MissingPatch.cs"], localDiff.RequestedPaths);
        Assert.True(map.TryGetAnchors("src/MissingPatch.cs", out var anchors));
        Assert.True(anchors.Has("RIGHT", 9));
    }

    [Fact]
    public async Task BuildAnchorMapAsync_KeepsChangedFileButNoAnchorsWhenFallbackIsUnavailable()
    {
        var gitHub = new FakeGitHubApiClient();
        gitHub.PullRequestFiles.Clear();
        gitHub.PullRequestFiles.Add(new GitHubChangedFile("src/MissingPatch.cs", "modified", 1, 0));
        var localDiff = new FakeReviewLocalDiffProvider();
        var provider = new ReviewDiffProvider(gitHub, localDiff, NullLogger<ReviewDiffProvider>.Instance);

        var map = await provider.BuildAnchorMapAsync(
            new OratorioRun(),
            new GitHubRepositoryRef("dotcraft", "oratorio"),
            184,
            ["src/MissingPatch.cs"],
            CancellationToken.None);

        Assert.True(map.ContainsChangedPath("src/MissingPatch.cs"));
        Assert.True(map.IsPatchUnavailable("src/MissingPatch.cs"));
        Assert.False(map.TryGetAnchors("src/MissingPatch.cs", out _));
    }
}
