using System.Text.Json;
using DotCraft.AppServer;
using DotCraft.Sessions;
using DotCraft.Utilities;
using Xunit;
using Rpc = DotCraft.Protocol.AppServer.AppServerRpc;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class SourceControlReviewTests : IDisposable
{
    private static readonly TimeSpan Quiet = TimeSpan.FromMilliseconds(800);

    private readonly string _root = Directory.CreateDirectory(
        Path.Combine(Path.GetTempPath(), $"appserver_review_{Guid.NewGuid():N}")).FullName;
    private readonly string _repo;
    private readonly string _plain;
    private readonly AppServerTestHarness _harness;

    public SourceControlReviewTests()
    {
        _repo = Directory.CreateDirectory(Path.Combine(_root, "repo")).FullName;
        _plain = Directory.CreateDirectory(Path.Combine(_root, "plain")).FullName;
        _harness = new AppServerTestHarness(workspaceCraftPath: Directory.CreateDirectory(Path.Combine(_root, ".craft")).FullName);
    }

    public void Dispose()
    {
        _harness.Dispose();
        try
        {
            foreach (var file in Directory.EnumerateFiles(_root, "*", SearchOption.AllDirectories))
                File.SetAttributes(file, FileAttributes.Normal);
            Directory.Delete(_root, recursive: true);
        }
        catch
        {
        }
    }

    [Fact]
    public async Task Summary_ReportsFilesAndTotalsForTheThreadWorkspace()
    {
        await InitRepositoryAsync();
        File.WriteAllText(Path.Combine(_repo, "tracked.txt"), "a\nb\n");
        File.WriteAllText(Path.Combine(_repo, "new.txt"), "x\ny\nz\n");
        await _harness.InitializeAsync(configChange: true);
        var threadId = await CreateThreadAsync(_repo);

        var summary = await SendAsync(Rpc.SourceControlReviewSummary.Name, new { threadId, source = "uncommitted" });
        var capabilities = await SendAsync(Rpc.SourceControlGet.Name, new { });

        Assert.Equal("ok", summary.GetProperty("status").GetString());
        Assert.Equal(Path.GetFullPath(_repo), Path.GetFullPath(summary.GetProperty("repositoryRoot").GetString()!));
        Assert.Equal("main", summary.GetProperty("head").GetProperty("branch").GetString());
        Assert.Equal(JsonValueKind.Null, summary.GetProperty("base").ValueKind);
        var totals = summary.GetProperty("totals");
        Assert.Equal((2, 4, 0), (totals.GetProperty("files").GetInt32(), totals.GetProperty("additions").GetInt32(), totals.GetProperty("deletions").GetInt32()));
        Assert.Equal(
            ["new.txt:untracked", "tracked.txt:modified"],
            summary.GetProperty("files").EnumerateArray().Select(f => $"{f.GetProperty("path").GetString()}:{f.GetProperty("kind").GetString()}"));
        Assert.True(capabilities.GetProperty("capabilities").GetProperty("gitReview").GetBoolean());
    }

    [Fact]
    public async Task Root_MustBeOneOfTheThreadsWorkspaceRoots()
    {
        await InitRepositoryAsync();
        await _harness.InitializeAsync(configChange: true);
        var threadId = await CreateThreadAsync(_repo, [_repo, _plain]);

        var plain = await SendAsync(Rpc.SourceControlReviewSummary.Name, new { threadId, root = _plain, source = "uncommitted" });
        var outside = await SendErrorAsync(Rpc.SourceControlReviewSummary.Name, new { threadId, root = _root, source = "uncommitted" });
        var relative = await SendErrorAsync(Rpc.SourceControlReviewSummary.Name, new { threadId, root = "repo", source = "uncommitted" });

        Assert.Equal("notRepository", plain.GetProperty("status").GetString());
        Assert.False(plain.TryGetProperty("files", out _));
        Assert.Equal(AppServerErrors.InvalidParamsCode, outside.GetProperty("code").GetInt32());
        Assert.Equal(AppServerErrors.InvalidParamsCode, relative.GetProperty("code").GetInt32());
    }

    [Fact]
    public async Task NonGitProvider_ReportsProviderNotGitWithoutRunningGit()
    {
        await InitRepositoryAsync();
        await _harness.InitializeAsync(configChange: true);
        var threadId = await CreateThreadAsync(_repo);
        await SendAsync(Rpc.SourceControlUpdate.Name, new { provider = "none" });

        var summary = await SendAsync(Rpc.SourceControlReviewSummary.Name, new { threadId, source = "branch" });
        var watch = await SendAsync(Rpc.SourceControlReviewWatch.Name, new { watchId = "w", threadId });

        Assert.Equal("providerNotGit", summary.GetProperty("status").GetString());
        Assert.Equal("providerNotGit", watch.GetProperty("status").GetString());
        File.WriteAllText(Path.Combine(_repo, "after.txt"), "x");
        await AssertQuietAsync();
    }

    [Fact]
    public async Task Diff_ValidatesPathsAndReportsGitFailures()
    {
        await InitRepositoryAsync();
        File.WriteAllText(Path.Combine(_repo, "tracked.txt"), "a\nchanged\n");
        await _harness.InitializeAsync(configChange: true);
        var threadId = await CreateThreadAsync(_repo);

        var diff = await SendAsync(Rpc.SourceControlReviewDiff.Name, new { threadId, source = "unstaged", paths = new[] { "tracked.txt" } });
        var empty = await SendErrorAsync(Rpc.SourceControlReviewDiff.Name, new { threadId, source = "unstaged", paths = Array.Empty<string>() });
        var badSource = await SendErrorAsync(Rpc.SourceControlReviewDiff.Name, new { threadId, source = "lastTurn", paths = new[] { "tracked.txt" } });
        File.WriteAllText(Path.Combine(_repo, ".git", "index"), "corrupt");
        var failed = await SendErrorAsync(Rpc.SourceControlReviewDiff.Name, new { threadId, source = "unstaged", paths = new[] { "tracked.txt" } });

        var file = Assert.Single(diff.GetProperty("files").EnumerateArray());
        Assert.Contains("+changed", file.GetProperty("diff").GetString());
        Assert.False(file.GetProperty("truncated").GetBoolean());
        Assert.Equal(AppServerErrors.InvalidParamsCode, empty.GetProperty("code").GetInt32());
        Assert.Equal(AppServerErrors.InvalidParamsCode, badSource.GetProperty("code").GetInt32());
        Assert.Equal(AppServerErrors.GitReviewErrorCode, failed.GetProperty("code").GetInt32());
        Assert.Equal("GitCommandFailed", failed.GetProperty("data").GetProperty("code").GetString());
    }

    [Fact]
    public async Task Watch_NotifiesForWorkTreeAndIndexChangesButNotIgnoredFiles()
    {
        await InitRepositoryAsync();
        File.WriteAllText(Path.Combine(_repo, ".gitignore"), "bin/\n");
        Directory.CreateDirectory(Path.Combine(_repo, "bin"));
        await GitAsync("add", ".gitignore");
        await GitAsync("commit", "-m", "ignore");
        await _harness.InitializeAsync(configChange: true);
        var threadId = await CreateThreadAsync(_repo);

        var watch = await SendAsync(Rpc.SourceControlReviewWatch.Name, new { watchId = "w", threadId });
        Assert.Equal("ok", watch.GetProperty("status").GetString());

        File.WriteAllText(Path.Combine(_repo, "bin", "out.dll"), "build output");
        await AssertQuietAsync();

        File.WriteAllText(Path.Combine(_repo, "tracked.txt"), "edited\n");
        Assert.Equal("w", (await ReadChangedAsync()).GetProperty("watchId").GetString());
        await Task.Delay(Quiet);
        DrainSent();

        await GitAsync("add", "tracked.txt");
        await ReadChangedAsync();
        await Task.Delay(Quiet);
        DrainSent();

        var duplicate = await SendErrorAsync(Rpc.SourceControlReviewWatch.Name, new { watchId = "w", threadId });
        Assert.Equal(AppServerErrors.InvalidParamsCode, duplicate.GetProperty("code").GetInt32());

        await SendAsync(Rpc.SourceControlReviewUnwatch.Name, new { watchId = "w" });
        await SendAsync(Rpc.SourceControlReviewUnwatch.Name, new { watchId = "never" });
        File.WriteAllText(Path.Combine(_repo, "tracked.txt"), "after unwatch\n");
        await AssertQuietAsync();
    }

    private async Task InitRepositoryAsync()
    {
        await GitAsync("init", "-b", "main");
        await GitAsync("config", "core.autocrlf", "false");
        await GitAsync("config", "user.name", "Test");
        await GitAsync("config", "user.email", "test@example.com");
        await GitAsync("config", "commit.gpgsign", "false");
        File.WriteAllText(Path.Combine(_repo, "tracked.txt"), "a\n");
        await GitAsync("add", "tracked.txt");
        await GitAsync("commit", "-m", "base");
    }

    private async Task<string> CreateThreadAsync(string cwd, string[]? roots = null)
    {
        var thread = await _harness.Service.CreateThreadAsync(
            _harness.Identity,
            new ThreadConfiguration { Cwd = cwd, RuntimeWorkspaceRoots = roots });
        return thread.Id;
    }

    private async Task GitAsync(params string[] args)
    {
        var result = await GitProcessRunner.RunAsync(_repo, args, TimeSpan.FromSeconds(30), CancellationToken.None);
        Assert.True(result.ExitCode == 0, result.StdErr);
    }

    private async Task<JsonElement> SendAsync(string method, object parameters)
    {
        await _harness.ExecuteRequestAsync(_harness.BuildRequest(method, parameters));
        using var response = await _harness.Transport.ReadNextSentAsync();
        AppServerTestHarness.AssertIsSuccessResponse(response);
        return response.RootElement.GetProperty("result").Clone();
    }

    private async Task<JsonElement> SendErrorAsync(string method, object parameters)
    {
        await _harness.ExecuteRequestAsync(_harness.BuildRequest(method, parameters));
        using var response = await _harness.Transport.ReadNextSentAsync();
        return response.RootElement.GetProperty("error").Clone();
    }

    private async Task<JsonElement> ReadChangedAsync()
    {
        using var notification = await _harness.Transport.ReadNextSentAsync(TimeSpan.FromSeconds(5));
        AppServerTestHarness.AssertIsNotification(notification, Rpc.SourceControlReviewChanged.Name);
        return notification.RootElement.GetProperty("params").Clone();
    }

    private void DrainSent()
    {
        while (_harness.Transport.TryReadSent() is { } sent)
        {
            AppServerTestHarness.AssertIsNotification(sent, Rpc.SourceControlReviewChanged.Name);
            sent.Dispose();
        }
    }

    private async Task AssertQuietAsync()
    {
        await Task.Delay(Quiet);
        var unexpected = _harness.Transport.TryReadSent();
        Assert.True(unexpected is null, unexpected?.RootElement.GetRawText());
    }
}
