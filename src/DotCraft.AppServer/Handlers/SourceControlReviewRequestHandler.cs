using DotCraft.Configuration;
using DotCraft.Sessions;
using DotCraft.SourceControl;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal sealed class SourceControlReviewRequestHandler(
    ISessionService sessionService,
    IAppConfigMonitor? appConfigMonitor,
    AppServerConnection connection,
    IAppServerTransport transport) : IAppServerDomainHandler
{
    private static readonly StringComparison PathComparison =
        OperatingSystem.IsWindows() || OperatingSystem.IsMacOS() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

    private readonly SourceControlReviewWatches _watches = new(connection, transport);

    public void RegisterMethods(AppServerMethodTable table)
    {
        table.Map(Contract.AppServerRpc.SourceControlReviewSummary, HandleSummaryAsync);
        table.Map(Contract.AppServerRpc.SourceControlReviewDiff, HandleDiffAsync);
        table.Map(Contract.AppServerRpc.SourceControlReviewWatch, HandleWatchAsync);
        table.Map(Contract.AppServerRpc.SourceControlReviewUnwatch, HandleUnwatchAsync);
    }

    private async Task<AppServerTypedResult<Contract.SourceControlReviewSummaryResult>> HandleSummaryAsync(
        AppServerTypedRequest<Contract.SourceControlReviewSummaryParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        var source = ParseSource(p.Source);
        var target = await ResolveTargetAsync(p.ThreadId, p.Root.IsSet ? p.Root.Value : null, ct);
        if (target.UnavailableStatus is { } unavailable)
            return Result(new Contract.SourceControlReviewSummaryResult { Status = unavailable });

        var summary = await Run(() => GitReview.ReadSummaryAsync(target.Root, source, target.BaseHint, ct));
        if (summary.Status != GitReviewStatus.Ok)
            return Result(new Contract.SourceControlReviewSummaryResult { Status = ToWire(summary.Status) });

        var files = summary.Files!.Select(file => new Contract.SourceControlReviewFile
        {
            Path = file.Path,
            PreviousPath = file.PreviousPath,
            Kind = file.Kind,
            Additions = file.Additions,
            Deletions = file.Deletions,
            Binary = file.Binary
        }).ToList();

        return Result(new Contract.SourceControlReviewSummaryResult
        {
            Status = "ok",
            RepositoryRoot = summary.RepositoryRoot!,
            Source = p.Source,
            Head = new Contract.SourceControlReviewHead { Branch = summary.Branch, Sha = summary.HeadSha },
            Base = Protocol.Optional<Contract.SourceControlReviewBase?>.FromValue(summary.Base is { } b
                ? new Contract.SourceControlReviewBase { Ref = b.Ref, MergeBaseSha = b.MergeBaseSha }
                : null),
            Files = files,
            Totals = new Contract.SourceControlReviewTotals
            {
                Files = files.Count,
                Additions = files.Sum(file => file.Additions),
                Deletions = files.Sum(file => file.Deletions)
            },
            UntrackedOmitted = summary.UntrackedOmitted
        });
    }

    private async Task<AppServerTypedResult<Contract.SourceControlReviewDiffResult>> HandleDiffAsync(
        AppServerTypedRequest<Contract.SourceControlReviewDiffParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        var source = ParseSource(p.Source);
        if (p.Paths is not { Count: > 0 and <= GitReview.MaxDiffPaths })
            throw AppServerErrors.InvalidParams($"'paths' must list 1 to {GitReview.MaxDiffPaths} paths.");
        if (p.Paths.Any(path => string.IsNullOrWhiteSpace(path) || Path.IsPathRooted(path)))
            throw AppServerErrors.InvalidParams("'paths' must be repository-relative.");

        var target = await ResolveTargetAsync(p.ThreadId, p.Root.IsSet ? p.Root.Value : null, ct);
        if (target.UnavailableStatus is { } unavailable)
            return Result(new Contract.SourceControlReviewDiffResult { Status = unavailable });

        var diff = await Run(() => GitReview.ReadDiffAsync(target.Root, source, target.BaseHint, p.Paths, ct));
        if (diff.Status != GitReviewStatus.Ok)
            return Result(new Contract.SourceControlReviewDiffResult { Status = ToWire(diff.Status) });

        return Result(new Contract.SourceControlReviewDiffResult
        {
            Status = "ok",
            Files = diff.Files!.Select(file => new Contract.SourceControlReviewFileDiff
            {
                Path = file.Path,
                Diff = file.Diff,
                Truncated = file.Truncated
            }).ToList()
        });
    }

    private async Task<AppServerTypedResult<Contract.SourceControlReviewWatchResult>> HandleWatchAsync(
        AppServerTypedRequest<Contract.SourceControlReviewWatchParams> request,
        CancellationToken ct)
    {
        var p = request.Params;
        if (string.IsNullOrWhiteSpace(p.WatchId))
            throw AppServerErrors.InvalidParams("'watchId' is required.");

        var target = await ResolveTargetAsync(p.ThreadId, p.Root.IsSet ? p.Root.Value : null, ct);
        if (target.UnavailableStatus is { } unavailable)
            return Result(new Contract.SourceControlReviewWatchResult { Status = unavailable });

        var repository = await Run(() => GitReview.ResolveRepositoryAsync(target.Root, ct));
        if (repository.Status != GitReviewStatus.Ok)
            return Result(new Contract.SourceControlReviewWatchResult { Status = ToWire(repository.Status) });

        _watches.Add(p.WatchId, repository);
        return Result(new Contract.SourceControlReviewWatchResult { Status = "ok", RepositoryRoot = repository.Root! });
    }

    private async Task<AppServerTypedResult<Protocol.RpcEmpty>> HandleUnwatchAsync(
        AppServerTypedRequest<Contract.SourceControlReviewUnwatchParams> request,
        CancellationToken _)
    {
        await _watches.RemoveAsync(request.Params.WatchId);
        return AppServerTypedResult<Protocol.RpcEmpty>.FromResult(new());
    }

    private sealed record Target(string Root, GitReviewBaseHint? BaseHint, string? UnavailableStatus);

    private async Task<Target> ResolveTargetAsync(string threadId, string? root, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(threadId))
            throw AppServerErrors.InvalidParams("'threadId' is required.");

        var thread = await sessionService.GetThreadAsync(threadId.Trim(), ct);
        var workspace = ThreadWorkspaceResolver.Resolve(thread);
        var resolvedRoot = workspace.Cwd;
        if (!string.IsNullOrWhiteSpace(root))
        {
            if (!Path.IsPathFullyQualified(root))
                throw AppServerErrors.InvalidParams("'root' must be an absolute path.");
            resolvedRoot = new[] { workspace.Cwd }.Concat(workspace.RuntimeWorkspaceRoots)
                .FirstOrDefault(candidate => SamePath(candidate, root))
                ?? throw AppServerErrors.InvalidParams("'root' must be the thread's workspace or one of its workspace roots.");
        }

        var config = appConfigMonitor?.Current.SourceControl ?? new SourceControlConfig();
        if (SourceControlResolver.ResolveEffectiveProvider(config) != SourceControlProviders.Git)
            return new Target(resolvedRoot, null, "providerNotGit");

        var baseHint = thread.Worktree is { } worktree && SamePath(worktree.Path, resolvedRoot)
            ? new GitReviewBaseHint(worktree.BaseRef, worktree.BaseHead)
            : null;
        return new Target(resolvedRoot, baseHint, null);
    }

    private static bool SamePath(string a, string b) =>
        string.Equals(
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(a)),
            Path.TrimEndingDirectorySeparator(Path.GetFullPath(b)),
            PathComparison);

    private static GitReviewSource ParseSource(string? source) => source switch
    {
        "uncommitted" => GitReviewSource.Uncommitted,
        "unstaged" => GitReviewSource.Unstaged,
        "staged" => GitReviewSource.Staged,
        "branch" => GitReviewSource.Branch,
        _ => throw AppServerErrors.InvalidParams("'source' must be uncommitted, unstaged, staged, or branch.")
    };

    private static string ToWire(GitReviewStatus status) => status switch
    {
        GitReviewStatus.NotRepository => "notRepository",
        GitReviewStatus.GitUnavailable => "gitUnavailable",
        GitReviewStatus.NoBase => "noBase",
        _ => "ok"
    };

    private static async Task<T> Run<T>(Func<Task<T>> read)
    {
        try
        {
            return await read();
        }
        catch (GitReviewException ex)
        {
            throw AppServerErrors.GitReview(ex.Code, ex.Message);
        }
    }

    private static AppServerTypedResult<T> Result<T>(T value) where T : class => AppServerTypedResult<T>.FromResult(value);
}
