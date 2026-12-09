using System.Collections.Concurrent;
using DotCraft.SourceControl;
using Contract = DotCraft.Protocol.AppServer;

namespace DotCraft.AppServer;

internal sealed class SourceControlReviewWatches
{
    private static readonly TimeSpan Debounce = TimeSpan.FromMilliseconds(300);
    private const int MaxIgnoreChecks = 200;

    private readonly AppServerConnection _connection;
    private readonly IAppServerTransport _transport;
    private readonly ConcurrentDictionary<string, Watch> _watches = new(StringComparer.Ordinal);

    public SourceControlReviewWatches(AppServerConnection connection, IAppServerTransport transport)
    {
        _connection = connection;
        _transport = transport;
        _ = connection.Closed.ContinueWith(_ => DisposeAll(), TaskScheduler.Default);
    }

    public void Add(string watchId, GitReviewRepository repository)
    {
        var watch = new Watch(repository, () => SendAsync(watchId));
        if (!_watches.TryAdd(watchId, watch))
        {
            _ = watch.DisposeAsync();
            throw AppServerErrors.InvalidParams($"watchId '{watchId}' is already active.");
        }

        if (_connection.IsClosed)
            DisposeAll();
    }

    public async Task RemoveAsync(string watchId)
    {
        if (_watches.TryRemove(watchId, out var watch))
            await watch.DisposeAsync().ConfigureAwait(false);
    }

    private void DisposeAll()
    {
        foreach (var watchId in _watches.Keys)
            _ = RemoveAsync(watchId);
    }

    private async Task SendAsync(string watchId)
    {
        if (!_connection.ShouldSendNotification(Contract.AppServerRpc.SourceControlReviewChanged.Name))
            return;
        try
        {
            await _transport.NotifyContractAsync(
                    Contract.AppServerRpc.SourceControlReviewChanged,
                    new Contract.SourceControlReviewChangedNotification { WatchId = watchId },
                    CancellationToken.None)
                .ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is IOException or ObjectDisposedException or OperationCanceledException or InvalidOperationException)
        {
        }
    }

    private sealed class Watch
    {
        private readonly string _root;
        private readonly string[] _gitDirs;
        private readonly Func<Task> _send;
        private readonly List<FileSystemWatcher> _watchers = [];
        private readonly object _gate = new();
        private readonly SemaphoreSlim _sendGate = new(1, 1);
        private readonly HashSet<string> _pendingPaths = new(StringComparer.Ordinal);
        private bool _pendingGit;
        private Timer? _timer;
        private bool _disposed;

        public Watch(GitReviewRepository repository, Func<Task> send)
        {
            _root = repository.Root!;
            _gitDirs = new[] { repository.GitDir!, repository.CommonDir! }
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
            _send = send;
            foreach (var path in _gitDirs.Where(dir => !IsUnder(dir, _root)).Prepend(_root))
            {
                var watcher = new FileSystemWatcher(path)
                {
                    IncludeSubdirectories = true,
                    NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.LastWrite | NotifyFilters.Size
                };
                watcher.Created += (_, e) => Record(e.FullPath);
                watcher.Changed += (_, e) => Record(e.FullPath);
                watcher.Deleted += (_, e) => Record(e.FullPath);
                watcher.Renamed += (_, e) => { Record(e.OldFullPath); Record(e.FullPath); };
                watcher.Error += (_, _) => RecordGit();
                watcher.EnableRaisingEvents = true;
                _watchers.Add(watcher);
            }
        }

        public async Task DisposeAsync()
        {
            lock (_gate)
            {
                _disposed = true;
                _timer?.Dispose();
                _timer = null;
            }

            foreach (var watcher in _watchers)
                watcher.Dispose();
            await _sendGate.WaitAsync().ConfigureAwait(false);
            _sendGate.Release();
        }

        private void Record(string fullPath)
        {
            foreach (var gitDir in _gitDirs)
            {
                if (!IsUnder(fullPath, gitDir))
                    continue;
                if (IsReviewRelevantGitPath(Path.GetRelativePath(gitDir, fullPath)))
                    RecordGit();
                return;
            }

            if (!IsUnder(fullPath, _root))
                return;
            var relative = Path.GetRelativePath(_root, fullPath).Replace('\\', '/');
            if (relative == ".git" || relative.StartsWith(".git/", StringComparison.Ordinal))
                return;
            lock (_gate)
            {
                if (_disposed)
                    return;
                _pendingPaths.Add(relative);
                Schedule();
            }
        }

        private void RecordGit()
        {
            lock (_gate)
            {
                if (_disposed)
                    return;
                _pendingGit = true;
                Schedule();
            }
        }

        private void Schedule() =>
            _timer ??= new Timer(_ => _ = FlushAsync(), null, Debounce, Timeout.InfiniteTimeSpan);

        private async Task FlushAsync()
        {
            await _sendGate.WaitAsync().ConfigureAwait(false);
            try
            {
                bool git;
                string[] paths;
                lock (_gate)
                {
                    if (_disposed)
                        return;
                    git = _pendingGit;
                    paths = _pendingPaths.ToArray();
                    _pendingGit = false;
                    _pendingPaths.Clear();
                    _timer?.Dispose();
                    _timer = null;
                }

                if (git || paths.Length > MaxIgnoreChecks || await HasUnignoredAsync(paths).ConfigureAwait(false))
                    await _send().ConfigureAwait(false);
            }
            finally
            {
                _sendGate.Release();
            }
        }

        private async Task<bool> HasUnignoredAsync(string[] paths)
        {
            try
            {
                return (await GitReview.FilterIgnoredAsync(_root, paths, CancellationToken.None).ConfigureAwait(false)).Count > 0;
            }
            catch (Exception ex) when (ex is GitReviewException or System.ComponentModel.Win32Exception or IOException)
            {
                return true;
            }
        }

        private static bool IsReviewRelevantGitPath(string relative)
        {
            var path = relative.Replace('\\', '/');
            if (path.EndsWith(".lock", StringComparison.Ordinal))
                return false;
            return path is "index" or "HEAD" or "packed-refs"
                   || path.StartsWith("refs/", StringComparison.Ordinal);
        }

        private static bool IsUnder(string path, string directory)
        {
            var relative = Path.GetRelativePath(directory, path);
            return relative == "." || (!relative.StartsWith("..", StringComparison.Ordinal) && !Path.IsPathRooted(relative));
        }
    }
}
