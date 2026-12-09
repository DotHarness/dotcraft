using System.ComponentModel;
using System.Text;
using DotCraft.Utilities;

namespace DotCraft.SourceControl;

public enum GitReviewSource
{
    Uncommitted,
    Unstaged,
    Staged,
    Branch
}

public enum GitReviewStatus
{
    Ok,
    NotRepository,
    GitUnavailable,
    NoBase
}

public sealed record GitReviewFile(
    string Path,
    string? PreviousPath,
    string Kind,
    int Additions,
    int Deletions,
    bool Binary);

public sealed record GitReviewBase(string Ref, string MergeBaseSha);

public sealed record GitReviewBaseHint(string? Ref, string? Sha);

public sealed record GitReviewSummary(
    GitReviewStatus Status,
    string? RepositoryRoot = null,
    string? Branch = null,
    string? HeadSha = null,
    GitReviewBase? Base = null,
    IReadOnlyList<GitReviewFile>? Files = null,
    int UntrackedOmitted = 0);

public sealed record GitReviewFileDiff(string Path, string Diff, bool Truncated);

public sealed record GitReviewDiffResult(GitReviewStatus Status, IReadOnlyList<GitReviewFileDiff>? Files = null);

public sealed record GitReviewRepository(GitReviewStatus Status, string? Root = null, string? GitDir = null, string? CommonDir = null);

public sealed class GitReviewException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public static class GitReview
{
    public const int MaxUntrackedFiles = 500;
    public const long MaxUntrackedFileBytes = 1024 * 1024;
    public const int MaxDiffBytes = 512 * 1024;
    public const int MaxDiffPaths = 100;

    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);

    private static readonly string[] ReadOnlyConfig =
        ["-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false"];

    private static readonly Dictionary<string, string> ReadOnlyEnv = new(StringComparer.Ordinal)
    {
        ["GIT_OPTIONAL_LOCKS"] = "0",
        ["GIT_LITERAL_PATHSPECS"] = "1"
    };

    private static readonly Dictionary<string, string> IgnoreCheckEnv = new(StringComparer.Ordinal)
    {
        ["GIT_OPTIONAL_LOCKS"] = "0"
    };

    public static async Task<GitReviewRepository> ResolveRepositoryAsync(string root, CancellationToken ct)
    {
        if (!Directory.Exists(root))
            return new GitReviewRepository(GitReviewStatus.NotRepository);

        GitProcessRunner.GitResult result;
        try
        {
            result = await RunRawAsync(root, ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"], ct)
                .ConfigureAwait(false);
        }
        catch (Win32Exception)
        {
            return new GitReviewRepository(GitReviewStatus.GitUnavailable);
        }

        if (result.ExitCode != 0)
            return new GitReviewRepository(GitReviewStatus.NotRepository);

        var lines = result.StdOut.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length < 3)
            return new GitReviewRepository(GitReviewStatus.NotRepository);

        var top = Path.GetFullPath(lines[0]);
        var gitDir = Path.GetFullPath(lines[1]);
        var commonDir = Path.GetFullPath(Path.IsPathRooted(lines[2]) ? lines[2] : Path.Combine(root, lines[2]));
        return new GitReviewRepository(GitReviewStatus.Ok, top, gitDir, commonDir);
    }

    public static async Task<GitReviewSummary> ReadSummaryAsync(
        string root,
        GitReviewSource source,
        GitReviewBaseHint? baseHint,
        CancellationToken ct)
    {
        var repository = await ResolveRepositoryAsync(root, ct).ConfigureAwait(false);
        if (repository.Status != GitReviewStatus.Ok)
            return new GitReviewSummary(repository.Status);

        var repoRoot = repository.Root!;
        var headSha = await TryReadAsync(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], ct).ConfigureAwait(false);
        var branch = await TryReadAsync(repoRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"], ct).ConfigureAwait(false);

        var comparison = await ResolveComparisonAsync(repoRoot, source, headSha, baseHint, ct).ConfigureAwait(false);
        if (comparison == null)
            return new GitReviewSummary(GitReviewStatus.NoBase, repoRoot, branch, headSha);

        var nameStatusTask = RunRequiredAsync(repoRoot, ["diff", "--no-ext-diff", "--no-textconv", "-M", "--name-status", "-z", .. comparison.DiffArgs], ct);
        var numstatTask = RunRequiredAsync(repoRoot, ["diff", "--no-ext-diff", "--no-textconv", "-M", "--numstat", "-z", .. comparison.DiffArgs], ct);
        var untrackedTask = source == GitReviewSource.Staged
            ? Task.FromResult(string.Empty)
            : RunRequiredAsync(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z"], ct);
        await Task.WhenAll(nameStatusTask, numstatTask, untrackedTask).ConfigureAwait(false);

        var files = MergeTracked(ParseNameStatus(await nameStatusTask), ParseNumstat(await numstatTask));

        var untracked = SplitNul(await untrackedTask).Order(StringComparer.Ordinal).ToList();
        var omitted = Math.Max(0, untracked.Count - MaxUntrackedFiles);
        foreach (var path in untracked.Take(MaxUntrackedFiles))
            files.Add(await ReadUntrackedAsync(repoRoot, path, ct).ConfigureAwait(false));

        files.Sort((a, b) => string.CompareOrdinal(a.Path, b.Path));
        return new GitReviewSummary(GitReviewStatus.Ok, repoRoot, branch, headSha, comparison.Base, files, omitted);
    }

    public static async Task<GitReviewDiffResult> ReadDiffAsync(
        string root,
        GitReviewSource source,
        GitReviewBaseHint? baseHint,
        IReadOnlyList<string> paths,
        CancellationToken ct)
    {
        var repository = await ResolveRepositoryAsync(root, ct).ConfigureAwait(false);
        if (repository.Status != GitReviewStatus.Ok)
            return new GitReviewDiffResult(repository.Status);

        var repoRoot = repository.Root!;
        var headSha = await TryReadAsync(repoRoot, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], ct).ConfigureAwait(false);
        var comparison = await ResolveComparisonAsync(repoRoot, source, headSha, baseHint, ct).ConfigureAwait(false);
        if (comparison == null)
            return new GitReviewDiffResult(GitReviewStatus.NoBase);

        var untracked = source == GitReviewSource.Staged
            ? new HashSet<string>(StringComparer.Ordinal)
            : SplitNul(await RunRequiredAsync(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z", "--", .. paths], ct).ConfigureAwait(false))
                .ToHashSet(StringComparer.Ordinal);

        var renamedFrom = ParseNameStatus(await RunRequiredAsync(repoRoot, ["diff", "--no-ext-diff", "-M", "--name-status", "-z", .. comparison.DiffArgs], ct).ConfigureAwait(false))
            .Where(entry => entry.PreviousPath != null)
            .ToDictionary(entry => entry.Path, entry => entry.PreviousPath!, StringComparer.Ordinal);

        var results = new List<GitReviewFileDiff>(paths.Count);
        foreach (var path in paths)
        {
            if (untracked.Contains(path))
            {
                results.Add(await ReadUntrackedDiffAsync(repoRoot, path, ct).ConfigureAwait(false));
                continue;
            }

            string[] pathspec = renamedFrom.TryGetValue(path, out var previousPath) ? [previousPath, path] : [path];
            var diff = await RunRequiredAsync(repoRoot, ["diff", "--no-ext-diff", "--no-textconv", "-M", "--no-color", .. comparison.DiffArgs, "--", .. pathspec], ct).ConfigureAwait(false);
            results.Add(ToFileDiff(path, diff));
        }

        return new GitReviewDiffResult(GitReviewStatus.Ok, results);
    }

    public static async Task<IReadOnlyList<string>> FilterIgnoredAsync(string repoRoot, IReadOnlyList<string> paths, CancellationToken ct)
    {
        var result = await RunRawAsync(repoRoot, ["check-ignore", "--", .. paths], ct, IgnoreCheckEnv).ConfigureAwait(false);
        if (result.ExitCode is not (0 or 1))
            return paths;
        var ignored = result.StdOut.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToHashSet(StringComparer.Ordinal);
        return paths.Where(path => !ignored.Contains(path)).ToList();
    }

    private sealed record Comparison(IReadOnlyList<string> DiffArgs, GitReviewBase? Base);

    private static async Task<Comparison?> ResolveComparisonAsync(
        string repoRoot,
        GitReviewSource source,
        string? headSha,
        GitReviewBaseHint? baseHint,
        CancellationToken ct)
    {
        switch (source)
        {
            case GitReviewSource.Unstaged:
                return new Comparison([], null);
            case GitReviewSource.Staged:
                return new Comparison(["--cached"], null);
            case GitReviewSource.Uncommitted:
                return new Comparison([headSha ?? await EmptyTreeAsync(repoRoot, ct).ConfigureAwait(false)], null);
        }

        if (headSha == null)
            return null;
        var baseRef = await ResolveBaseRefAsync(repoRoot, baseHint, ct).ConfigureAwait(false);
        if (baseRef == null)
            return null;
        var mergeBase = await TryReadAsync(repoRoot, ["merge-base", "HEAD", baseRef.Value.Rev], ct).ConfigureAwait(false);
        return mergeBase == null ? null : new Comparison([mergeBase], new GitReviewBase(baseRef.Value.Name, mergeBase));
    }

    private static async Task<(string Name, string Rev)?> ResolveBaseRefAsync(
        string repoRoot,
        GitReviewBaseHint? hint,
        CancellationToken ct)
    {
        if (hint != null)
        {
            var name = hint.Ref?.Trim();
            if (!string.IsNullOrEmpty(name) && !string.Equals(name, "HEAD", StringComparison.Ordinal)
                && await CommitExistsAsync(repoRoot, name, ct).ConfigureAwait(false))
                return (name, name);
            var sha = hint.Sha?.Trim();
            if (!string.IsNullOrEmpty(sha) && await CommitExistsAsync(repoRoot, sha, ct).ConfigureAwait(false))
                return (sha.Length > 12 ? sha[..12] : sha, sha);
        }

        var originHead = await TryReadAsync(repoRoot, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], ct).ConfigureAwait(false);
        if (originHead != null && await CommitExistsAsync(repoRoot, originHead, ct).ConfigureAwait(false))
            return (originHead, originHead);

        foreach (var candidate in new[] { "main", "master" })
        {
            if (await CommitExistsAsync(repoRoot, $"refs/heads/{candidate}", ct).ConfigureAwait(false))
                return (candidate, $"refs/heads/{candidate}");
        }

        return null;
    }

    private static async Task<bool> CommitExistsAsync(string repoRoot, string rev, CancellationToken ct) =>
        await TryReadAsync(repoRoot, ["rev-parse", "--verify", "--quiet", "--end-of-options", $"{rev}^{{commit}}"], ct).ConfigureAwait(false) != null;

    private static async Task<string> EmptyTreeAsync(string repoRoot, CancellationToken ct) =>
        (await RunRequiredAsync(repoRoot, ["hash-object", "-t", "tree", "--stdin"], ct).ConfigureAwait(false)).Trim();

    private static List<GitReviewFile> MergeTracked(
        IReadOnlyList<(string Kind, string Path, string? PreviousPath)> statuses,
        IReadOnlyDictionary<string, (int Additions, int Deletions, bool Binary)> counts)
    {
        var files = new List<GitReviewFile>(statuses.Count);
        foreach (var (kind, path, previousPath) in statuses)
        {
            counts.TryGetValue(path, out var count);
            files.Add(new GitReviewFile(path, previousPath, kind, count.Additions, count.Deletions, count.Binary));
        }

        return files;
    }

    internal static List<(string Kind, string Path, string? PreviousPath)> ParseNameStatus(string output)
    {
        var tokens = SplitNul(output);
        var entries = new List<(string, string, string?)>();
        for (var i = 0; i < tokens.Count; i++)
        {
            var status = tokens[i];
            if (status[0] is 'R' or 'C' && i + 2 < tokens.Count)
            {
                entries.Add((status[0] == 'R' ? "renamed" : "added", tokens[i + 2], status[0] == 'R' ? tokens[i + 1] : null));
                i += 2;
                continue;
            }

            if (i + 1 >= tokens.Count)
                break;
            var kind = status[0] switch
            {
                'A' => "added",
                'D' => "deleted",
                _ => "modified"
            };
            entries.Add((kind, tokens[i + 1], null));
            i++;
        }

        return entries;
    }

    internal static Dictionary<string, (int Additions, int Deletions, bool Binary)> ParseNumstat(string output)
    {
        var result = new Dictionary<string, (int, int, bool)>(StringComparer.Ordinal);
        var tokens = SplitNul(output);
        for (var i = 0; i < tokens.Count; i++)
        {
            var parts = tokens[i].Split('\t', 3);
            if (parts.Length < 3)
                continue;
            var path = parts[2];
            if (path.Length == 0 && i + 2 < tokens.Count)
            {
                path = tokens[i + 2];
                i += 2;
            }

            var binary = parts[0] == "-" || parts[1] == "-";
            result[path] = binary
                ? (0, 0, true)
                : (int.Parse(parts[0]), int.Parse(parts[1]), false);
        }

        return result;
    }

    private static async Task<GitReviewFile> ReadUntrackedAsync(string repoRoot, string path, CancellationToken ct)
    {
        var fullPath = Path.Combine(repoRoot, path);
        try
        {
            var info = new FileInfo(fullPath);
            if (info.LinkTarget != null)
                return new GitReviewFile(path, null, "untracked", 1, 0, false);
            if (!info.Exists || info.Length > MaxUntrackedFileBytes)
                return new GitReviewFile(path, null, "untracked", 0, 0, info.Exists);
            var bytes = await File.ReadAllBytesAsync(fullPath, ct).ConfigureAwait(false);
            if (IsBinary(bytes))
                return new GitReviewFile(path, null, "untracked", 0, 0, true);
            return new GitReviewFile(path, null, "untracked", CountLines(bytes), 0, false);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return new GitReviewFile(path, null, "untracked", 0, 0, false);
        }
    }

    private static async Task<GitReviewFileDiff> ReadUntrackedDiffAsync(string repoRoot, string path, CancellationToken ct)
    {
        var fullPath = Path.Combine(repoRoot, path);
        byte[] bytes;
        var mode = "100644";
        try
        {
            var info = new FileInfo(fullPath);
            if (info.LinkTarget is { } linkTarget)
            {
                bytes = Encoding.UTF8.GetBytes(linkTarget.Replace('\\', '/'));
                mode = "120000";
            }
            else if (!info.Exists)
                return new GitReviewFileDiff(path, string.Empty, false);
            else if (info.Length > MaxDiffBytes)
                return new GitReviewFileDiff(path, string.Empty, true);
            else
                bytes = await File.ReadAllBytesAsync(fullPath, ct).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return new GitReviewFileDiff(path, string.Empty, false);
        }

        if (IsBinary(bytes))
            return new GitReviewFileDiff(path, string.Empty, true);

        var diff = new StringBuilder()
            .Append("diff --git a/").Append(path).Append(" b/").Append(path).Append('\n')
            .Append("new file mode ").Append(mode).Append('\n');
        var text = Encoding.UTF8.GetString(bytes);
        var endsWithNewline = text.EndsWith('\n');
        var lines = text.Split('\n');
        var count = endsWithNewline ? lines.Length - 1 : lines.Length;
        if (text.Length > 0)
        {
            diff.Append("--- /dev/null\n+++ b/").Append(path).Append('\n')
                .Append("@@ -0,0 +1").Append(count == 1 ? string.Empty : $",{count}").Append(" @@\n");
            for (var i = 0; i < count; i++)
                diff.Append('+').Append(lines[i]).Append('\n');
            if (!endsWithNewline)
                diff.Append("\\ No newline at end of file\n");
        }

        return ToFileDiff(path, diff.ToString());
    }

    private static GitReviewFileDiff ToFileDiff(string path, string diff)
    {
        if (diff.Length == 0)
            return new GitReviewFileDiff(path, string.Empty, false);
        if (Encoding.UTF8.GetByteCount(diff) > MaxDiffBytes || IsBinaryDiff(diff))
            return new GitReviewFileDiff(path, string.Empty, true);
        return new GitReviewFileDiff(path, diff, false);
    }

    private static bool IsBinaryDiff(string diff)
    {
        foreach (var line in diff.Split('\n'))
        {
            if (line.StartsWith("@@", StringComparison.Ordinal))
                return false;
            if (line.StartsWith("Binary files ", StringComparison.Ordinal) || line.StartsWith("GIT binary patch", StringComparison.Ordinal))
                return true;
        }

        return false;
    }

    private static bool IsBinary(byte[] bytes) =>
        bytes.AsSpan(0, Math.Min(bytes.Length, 8000)).IndexOf((byte)0) >= 0;

    private static int CountLines(byte[] bytes)
    {
        if (bytes.Length == 0)
            return 0;
        var count = bytes.AsSpan().Count((byte)'\n');
        return bytes[^1] == '\n' ? count : count + 1;
    }

    private static List<string> SplitNul(string output) =>
        output.Split('\0', StringSplitOptions.RemoveEmptyEntries).ToList();

    private static async Task<string?> TryReadAsync(string repoRoot, IReadOnlyList<string> args, CancellationToken ct)
    {
        var result = await RunRawAsync(repoRoot, args, ct).ConfigureAwait(false);
        var value = result.StdOut.Trim();
        return result.ExitCode == 0 && value.Length > 0 ? value : null;
    }

    private static async Task<string> RunRequiredAsync(string repoRoot, IReadOnlyList<string> args, CancellationToken ct)
    {
        var result = await RunRawAsync(repoRoot, args, ct).ConfigureAwait(false);
        if (result.ExitCode != 0)
        {
            var detail = result.StdErr.Trim();
            throw new GitReviewException(
                "GitCommandFailed",
                detail.Length > 0 ? $"Git could not read the changes: {detail}" : "Git could not read the changes.");
        }

        return result.StdOut;
    }

    private static async Task<GitProcessRunner.GitResult> RunRawAsync(
        string workingDirectory,
        IReadOnlyList<string> args,
        CancellationToken ct,
        IDictionary<string, string>? env = null)
    {
        try
        {
            return await GitProcessRunner.RunAsync(workingDirectory, [.. ReadOnlyConfig, .. args], Timeout, ct, env ?? ReadOnlyEnv)
                .ConfigureAwait(false);
        }
        catch (GitProcessTimeoutException)
        {
            throw new GitReviewException("Timeout", "Git took longer than 30 seconds to read the changes.");
        }
    }
}
