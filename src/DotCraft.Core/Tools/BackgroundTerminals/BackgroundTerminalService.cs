using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Security.ShellCommands;
using Microsoft.Extensions.Logging;

namespace DotCraft.Tools.BackgroundTerminals;

/// <summary>
/// Pipe-based process manager for host shell commands that may outlive a single tool call.
/// </summary>
public sealed partial class BackgroundTerminalService : IBackgroundTerminalService, IAsyncDisposable
{
    private const string MetadataExtension = ".json";
    private const string OutputExtension = ".log";
    private static readonly TimeSpan StartupMaintenanceDelay = TimeSpan.FromSeconds(15);
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true
    };

    private readonly string _terminalRoot;
    private readonly AppConfig.ShellBackgroundConfig _config;
    private readonly ILogger<BackgroundTerminalService>? _logger;
    private readonly CancellationTokenSource _disposeCts = new();
    private readonly Timer _retentionTimer;
    private readonly ConcurrentDictionary<string, ActiveTerminal> _active = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, BackgroundTerminalMetadata> _metadata = new(StringComparer.Ordinal);
    private int _cleanupRunning;

    private enum ProcessWaitOutcome
    {
        Exited,
        TimedOut,
        CallerCancelled,
        HandedOver,
        Matched,
        Stalled
    }

    public BackgroundTerminalService(
        string craftPath,
        AppConfig.ShellBackgroundConfig config,
        ILogger<BackgroundTerminalService>? logger = null)
    {
        _terminalRoot = Path.Combine(craftPath, "terminals");
        _config = config;
        _logger = logger;
        Directory.CreateDirectory(_terminalRoot);
        StartStallWatchdog();
        _retentionTimer = new Timer(
            static state => ((BackgroundTerminalService)state!).RunRetentionCleanup(),
            this,
            StartupMaintenanceDelay,
            TimeSpan.FromHours(24));
    }

    public event Action<BackgroundTerminalEvent>? TerminalEvent;

    public async Task<BackgroundTerminalSnapshot> StartAsync(
        BackgroundTerminalStartRequest request,
        CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        if (request.RunInBackground && !_config.Enabled)
            throw new InvalidOperationException("Background terminals are disabled by Tools.Shell.Background.Enabled.");
        if (string.IsNullOrWhiteSpace(request.Command))
            throw new ArgumentException("Command is required.", nameof(request));

        EnforceSessionLimits(request.ThreadId);

        var sessionId = "term_" + Guid.NewGuid().ToString("N")[..12];
        var sessionDir = GetThreadDirectory(request.ThreadId);
        Directory.CreateDirectory(sessionDir);
        var outputPath = Path.Combine(sessionDir, sessionId + OutputExtension);
        var metadataPath = Path.Combine(sessionDir, sessionId + MetadataExtension);

        var shell = request.Shell ?? ResolveHostDefaultShell();
        // Materialize the output artifact even when the command produces no bytes. This keeps
        // terminal ownership and archive/delete lifecycle observable for empty-output commands.
        Directory.CreateDirectory(sessionDir);
        using (File.Create(outputPath))
        {
        }

        var process = Process.Start(TerminalProcessStartInfo.Create(request, shell))
            ?? throw new InvalidOperationException("Failed to start process.");

        var terminal = new ActiveTerminal(
            sessionId,
            metadataPath,
            outputPath,
            request,
            process,
            DateTimeOffset.UtcNow,
            request.StdinSession ?? new ShellStdinSession(shell, request.WorkingDirectory),
            this);

        _active[sessionId] = terminal;
        var cancelledDuringLaunch = ct.IsCancellationRequested;
        _metadata[sessionId] = terminal.ToMetadata(BackgroundTerminalStatus.Running);
        try
        {
            await PersistMetadataAsync(_metadata[sessionId], CancellationToken.None).ConfigureAwait(false);
        }
        catch
        {
            try { process.Kill(entireProcessTree: true); }
            catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception) { }
            process.Dispose();
            _active.TryRemove(sessionId, out _);
            _metadata.TryRemove(sessionId, out _);
            terminal.StartupCompleted.TrySetResult(false);
            throw;
        }
        Raise("started", terminal.CreateSnapshot(maxOutputChars: request.MaxOutputChars), null);

        terminal.BeginReading();
        terminal.StartupCompleted.TrySetResult(true);

        if (cancelledDuringLaunch)
        {
            await KillAsync(terminal, BackgroundTerminalStatus.Killed, CancellationToken.None).ConfigureAwait(false);
            ct.ThrowIfCancellationRequested();
        }

        if (!OperatingSystem.IsWindows())
        {
            await process.StandardInput.WriteLineAsync(request.Command).ConfigureAwait(false);
            if (!request.Interactive)
                process.StandardInput.Close();
        }
        else if (!request.Interactive)
        {
            process.StandardInput.Close();
        }

        _ = WatchProcessAsync(terminal);

        using var watch = _config.Enabled && request.WaitFor is { } waitFor ? new OutputMatchWatch(terminal, waitFor, 0) : null;
        var stalled = _config.Enabled ? terminal.StallToken : CancellationToken.None;
        if (request.RunInBackground)
        {
            var yieldMs = request.YieldTimeMs is > 0 and var requested
                ? NormalizeYield(requested)
                : request.WaitFor is not null
                    ? NormalizeYield(0)
                    : 0;
            if (yieldMs == 0)
                return WithWaitResult(await HandToModelAsync(terminal, request.MaxOutputChars, "runInBackground").ConfigureAwait(false), ProcessWaitOutcome.TimedOut, watch);

            var outcome = await WaitForExitOrDelayAsync(
                process,
                TimeSpan.FromMilliseconds(yieldMs),
                ct,
                matched: watch?.Token ?? default,
                stalled: stalled).ConfigureAwait(false);
            if (outcome != ProcessWaitOutcome.Exited)
                return WithWaitResult(await HandToModelAsync(terminal, request.MaxOutputChars, "runInBackground").ConfigureAwait(false), outcome, watch);
        }
        else
        {
            var timeout = TimeSpan.FromSeconds(Math.Max(1, request.TimeoutSeconds));
            var budget = Math.Max(1, _config.ForegroundBudgetMs);
            var yieldAfter = TimeSpan.FromMilliseconds(request.YieldTimeMs is > 0 and var requested
                ? Math.Min(requested, budget)
                : budget);
            var canYield = _config.Enabled && yieldAfter < timeout;
            var outcome = await WaitForExitOrDelayAsync(
                process,
                canYield ? yieldAfter : timeout,
                ct,
                _config.Enabled ? request.HandOverToken : CancellationToken.None,
                watch?.Token ?? default,
                stalled).ConfigureAwait(false);
            if (outcome is ProcessWaitOutcome.HandedOver or ProcessWaitOutcome.Matched or ProcessWaitOutcome.Stalled
                || outcome == ProcessWaitOutcome.TimedOut && canYield)
            {
                return WithWaitResult(await HandToModelAsync(terminal, request.MaxOutputChars, null).ConfigureAwait(false), outcome, watch);
            }
            if (outcome == ProcessWaitOutcome.TimedOut)
            {
                await KillAsync(terminal, BackgroundTerminalStatus.TimedOut, CancellationToken.None).ConfigureAwait(false);
                return terminal.CreateSnapshot(BackgroundTerminalStatus.TimedOut, request.MaxOutputChars);
            }
            if (outcome == ProcessWaitOutcome.CallerCancelled)
            {
                await KillAsync(terminal, BackgroundTerminalStatus.Killed, CancellationToken.None).ConfigureAwait(false);
                ct.ThrowIfCancellationRequested();
            }
        }

        await terminal.WaitForCompletionMetadataAsync(request.RunInBackground ? CancellationToken.None : ct).ConfigureAwait(false);
        return WithWaitResult(await HandToModelAsync(terminal, request.MaxOutputChars, null).ConfigureAwait(false), ProcessWaitOutcome.Exited, watch);
    }

    private static BackgroundTerminalSnapshot WithWaitResult(
        BackgroundTerminalSnapshot snapshot,
        ProcessWaitOutcome outcome,
        OutputMatchWatch? watch) =>
        snapshot with
        {
            MatchedLine = watch?.MatchedLine,
            WaitingForInput = outcome == ProcessWaitOutcome.Stalled
        };

    private async Task<BackgroundTerminalSnapshot> HandToModelAsync(
        ActiveTerminal terminal,
        int maxOutputChars,
        string? backgroundReason)
    {
        await EnsureBackgroundedAsync(terminal).ConfigureAwait(false);
        if (terminal.CompletionStarted || terminal.Process.HasExited)
            await terminal.WaitForCompletionMetadataAsync(CancellationToken.None).ConfigureAwait(false);
        // Capture the end first so output racing the preview is repeated rather than skipped.
        var end = terminal.OutputCharacters;
        var snapshot = terminal.CreateSnapshot(maxOutputChars: maxOutputChars, backgroundReason: backgroundReason);
        return HandToModel(terminal, snapshot, end);
    }

    public async Task<BackgroundTerminalSnapshot> ReadAsync(
        string sessionId,
        int waitMs = 0,
        int? maxOutputChars = null,
        CancellationToken ct = default)
    {
        if (_active.TryGetValue(sessionId, out var active))
        {
            if (waitMs > 0 && !active.Process.HasExited)
            {
                var waitFor = TimeSpan.FromMilliseconds(Math.Min(waitMs, _config.MaxYieldTimeMs));
                var outcome = await WaitForExitOrDelayAsync(active.Process, waitFor, ct).ConfigureAwait(false);
                if (outcome == ProcessWaitOutcome.CallerCancelled)
                    ct.ThrowIfCancellationRequested();
            }
            if (active.Process.HasExited)
                await active.WaitForCompletionMetadataAsync(ct).ConfigureAwait(false);
            return active.CreateSnapshot(maxOutputChars: maxOutputChars ?? _config.DefaultReadMaxOutputChars);
        }

        var metadata = GetMetadata(sessionId);
        return await SnapshotFromMetadataAsync(metadata, maxOutputChars ?? _config.DefaultReadMaxOutputChars, ct)
            .ConfigureAwait(false);
    }

    public async Task<BackgroundTerminalSnapshot> WriteStdinAsync(
        string sessionId,
        string input,
        int yieldTimeMs = 1000,
        int? maxOutputChars = null,
        CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        if (string.IsNullOrEmpty(input))
            return await ReadAsync(sessionId, NormalizeYield(yieldTimeMs), maxOutputChars, ct).ConfigureAwait(false);
        if (!_active.TryGetValue(sessionId, out var active))
        {
            _ = GetMetadata(sessionId);
            throw new KeyNotFoundException($"Background terminal '{sessionId}' is not running.");
        }
        if (active.Process.HasExited)
            throw new InvalidOperationException($"Background terminal '{sessionId}' has exited and cannot accept input.");

        if (!string.IsNullOrEmpty(input))
        {
            await active.Process.StandardInput.WriteAsync(input).ConfigureAwait(false);
            await active.Process.StandardInput.FlushAsync(ct).ConfigureAwait(false);
        }

        return await ReadAsync(sessionId, NormalizeYield(yieldTimeMs), maxOutputChars, ct).ConfigureAwait(false);
    }

    public ShellStdinSession? GetStdinSession(string sessionId) =>
        _active.TryGetValue(sessionId, out var active) ? active.StdinSession : null;

    public async Task<IReadOnlyList<BackgroundTerminalSnapshot>> ListAsync(
        string? threadId = null,
        CancellationToken ct = default)
    {
        var entries = new Dictionary<string, BackgroundTerminalMetadata>(StringComparer.Ordinal);
        foreach (var metadata in _metadata.Values)
        {
            if (!string.IsNullOrWhiteSpace(threadId)
                && !string.Equals(metadata.ThreadId, threadId, StringComparison.Ordinal))
            {
                continue;
            }

            entries[metadata.SessionId] = metadata;
        }

        foreach (var path in EnumerateMetadataPaths(threadId))
        {
            ct.ThrowIfCancellationRequested();
            var sessionId = Path.GetFileNameWithoutExtension(path);
            if (entries.ContainsKey(sessionId) || _active.ContainsKey(sessionId))
                continue;

            var metadata = LoadMetadataFromFile(path);
            if (metadata == null)
                continue;
            if (!string.IsNullOrWhiteSpace(threadId)
                && !string.Equals(metadata.ThreadId, threadId, StringComparison.Ordinal))
            {
                continue;
            }

            entries[metadata.SessionId] = metadata;
        }

        var snapshots = new List<BackgroundTerminalSnapshot>(entries.Count);
        foreach (var metadata in entries.Values.OrderByDescending(m => m.StartedAt))
        {
            if (_active.TryGetValue(metadata.SessionId, out var active))
                snapshots.Add(active.CreateSnapshot(maxOutputChars: _config.DefaultReadMaxOutputChars));
            else
                snapshots.Add(await SnapshotFromMetadataAsync(metadata, _config.DefaultReadMaxOutputChars, ct).ConfigureAwait(false));
        }

        return snapshots;
    }

    public async Task<BackgroundTerminalSnapshot> StopAsync(string sessionId, CancellationToken ct = default)
    {
        if (!_active.TryGetValue(sessionId, out var active))
        {
            var metadata = GetMetadata(sessionId);
            return await SnapshotFromMetadataAsync(metadata, _config.DefaultReadMaxOutputChars, ct).ConfigureAwait(false);
        }

        await KillAsync(active, BackgroundTerminalStatus.Killed, ct).ConfigureAwait(false);
        return active.CreateSnapshot(maxOutputChars: _config.DefaultReadMaxOutputChars);
    }

    public async Task<IReadOnlyList<BackgroundTerminalSnapshot>> CleanThreadAsync(string threadId, CancellationToken ct = default)
    {
        var targets = _active.Values
            .Where(t => string.Equals(t.ThreadId, threadId, StringComparison.Ordinal))
            .ToArray();
        return await Task.WhenAll(targets.Select(target =>
        {
            SettleModelRead(target.SessionId);
            return StopAsync(target.SessionId, ct);
        })).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<string>> DeleteThreadArtifactsAsync(
        string threadId,
        CancellationToken ct = default)
    {
        await CleanThreadAsync(threadId, ct).ConfigureAwait(false);

        var failures = new List<string>();
        var threadDirectory = GetThreadDirectory(threadId);
        try
        {
            if (Directory.Exists(threadDirectory))
                Directory.Delete(threadDirectory, recursive: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            failures.Add(threadDirectory);
            _logger?.LogWarning(ex, "Failed to delete background terminal artifacts for thread {ThreadId}.", threadId);
        }

        foreach (var metadata in _metadata.Values.Where(m => string.Equals(m.ThreadId, threadId, StringComparison.Ordinal)).ToArray())
        {
            _metadata.TryRemove(metadata.SessionId, out _);
            _modelReads.TryRemove(metadata.SessionId, out _);
        }

        return failures;
    }

    public async Task<int> CleanupExpiredArtifactsAsync(CancellationToken ct = default)
    {
        if (Interlocked.Exchange(ref _cleanupRunning, 1) != 0)
            return 0;

        try
        {
            return await Task.Run(() => CleanupExpiredArtifactsCore(ct), ct).ConfigureAwait(false);
        }
        finally
        {
            Volatile.Write(ref _cleanupRunning, 0);
        }
    }

    public async ValueTask DisposeAsync()
    {
        _disposing = true;
        _disposeCts.Cancel();
        _retentionTimer.Dispose();
        _stallTimer?.Dispose();
        foreach (var active in _active.Values.ToArray())
        {
            try
            {
                await KillAsync(active, BackgroundTerminalStatus.Killed, CancellationToken.None).ConfigureAwait(false);
            }
            catch
            {
                // Best-effort shutdown.
            }
        }
        _disposeCts.Dispose();
    }

    private static ShellIdentity ResolveHostDefaultShell()
    {
        if (!ShellIdentityResolver.Host.TryResolve(null, out var identity, out var reason))
            throw new InvalidOperationException(reason);
        return identity;
    }

    private async Task WatchProcessAsync(ActiveTerminal terminal)
    {
        try
        {
            await terminal.Process.WaitForExitAsync().ConfigureAwait(false);
            terminal.Process.WaitForExit();
            var status = terminal.Process.ExitCode == 0
                ? BackgroundTerminalStatus.Completed
                : BackgroundTerminalStatus.Failed;
            await CompleteAsync(terminal, status, terminal.Process.ExitCode).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger?.LogWarning(ex, "Background terminal {SessionId} watcher failed.", terminal.SessionId);
            await CompleteAsync(terminal, BackgroundTerminalStatus.Failed, null).ConfigureAwait(false);
        }
    }

    private async Task KillAsync(ActiveTerminal terminal, string status, CancellationToken ct)
    {
        if (!await terminal.StartupCompleted.Task.WaitAsync(ct).ConfigureAwait(false))
            return;
        if (!terminal.TryBeginCompletion(terminateProcess: true))
        {
            await terminal.WaitForCompletionMetadataAsync(ct).ConfigureAwait(false);
            return;
        }

        try
        {
            await terminal.Process.WaitForExitAsync(ct).ConfigureAwait(false);
            terminal.Process.WaitForExit();
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // The process has already been killed. Completion still drains any accepted output.
        }

        await CompleteAsync(terminal, status, null, completionReserved: true).ConfigureAwait(false);
    }

    private async Task CompleteAsync(
        ActiveTerminal terminal,
        string status,
        int? exitCode,
        bool completionReserved = false)
    {
        if (!completionReserved && !terminal.TryBeginCompletion())
            return;

        Exception? outputFailure = null;
        try
        {
            try
            {
                await terminal.DrainOutputAsync().ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                outputFailure = ex;
                status = BackgroundTerminalStatus.Failed;
                exitCode = null;
                _logger?.LogWarning(ex, "Terminal output persistence failed for {SessionId}.", terminal.SessionId);
            }
            await terminal.MetadataGate.WaitAsync().ConfigureAwait(false);
            try
            {
                terminal.FinishCompletion(status, exitCode);
                var metadata = terminal.ToMetadata(status);
                _metadata[terminal.SessionId] = metadata;
                try
                {
                    await PersistMetadataAsync(metadata, CancellationToken.None).ConfigureAwait(false);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    _logger?.LogWarning(ex, "Terminal metadata persistence failed for {SessionId}.", terminal.SessionId);
                }
            }
            finally
            {
                terminal.MetadataGate.Release();
            }
        }
        catch (Exception ex)
        {
            terminal.SignalCompletionFailed(ex);
            throw;
        }
        finally
        {
            _active.TryRemove(terminal.SessionId, out _);
        }
        if (outputFailure == null)
            terminal.SignalCompletionPublished();
        else
            terminal.SignalCompletionFailed(outputFailure);
        // A remote Agent that sees the ending must already have the notice it owes.
        OnTerminalCompletedForModel(terminal);
        Raise(BackgroundTerminalEventTypes.Completed, terminal.CreateSnapshot(maxOutputChars: _config.DefaultReadMaxOutputChars), null);
    }

    private async Task PersistMetadataAsync(BackgroundTerminalMetadata metadata, CancellationToken ct)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(metadata.MetadataPath)!);
        var json = JsonSerializer.Serialize(metadata, JsonOptions);
        await File.WriteAllTextAsync(metadata.MetadataPath, json + Environment.NewLine, Encoding.UTF8, ct).ConfigureAwait(false);
    }

    private BackgroundTerminalMetadata GetMetadata(string sessionId)
    {
        if (_metadata.TryGetValue(sessionId, out var metadata))
            return metadata;

        if (TryLoadMetadataBySessionId(sessionId) is { } loaded)
            return _metadata.GetOrAdd(loaded.SessionId, loaded);

        throw new KeyNotFoundException($"Background terminal '{sessionId}' was not found.");
    }

    private async Task<BackgroundTerminalSnapshot> SnapshotFromMetadataAsync(
        BackgroundTerminalMetadata metadata,
        int maxOutputChars,
        CancellationToken ct)
    {
        var buffer = await TerminalOutputBuffer.ReadAsync(metadata.OutputPath, ct).ConfigureAwait(false);
        var (limited, original, truncated) = buffer.Snapshot(maxOutputChars);
        return metadata.ToSnapshot(limited, original, truncated);
    }

    private void RunRetentionCleanup(string reason = "scheduled")
    {
        if (_disposing || Interlocked.Exchange(ref _cleanupRunning, 1) != 0)
            return;

        try
        {
            CleanupExpiredArtifactsCore(_disposeCts.Token);
        }
        catch (OperationCanceledException) when (_disposing)
        {
        }
        catch (ObjectDisposedException) when (_disposing)
        {
        }
        catch (Exception ex)
        {
            _logger?.LogWarning(ex, "Failed to clean expired background terminal artifacts during {Reason} maintenance.", reason);
        }
        finally
        {
            Volatile.Write(ref _cleanupRunning, 0);
        }
    }

    private int CleanupExpiredArtifactsCore(CancellationToken ct)
    {
        var retentionDays = Math.Max(0, _config.OutputRetentionDays);
        var cutoff = DateTimeOffset.UtcNow.AddDays(-retentionDays);
        var removed = 0;

        foreach (var path in EnumerateMetadataPaths(threadId: null))
        {
            ct.ThrowIfCancellationRequested();
            var fileSessionId = Path.GetFileNameWithoutExtension(path);
            if (_active.ContainsKey(fileSessionId))
                continue;

            var metadata = LoadMetadataFromFile(path);
            if (metadata == null)
                continue;
            if (_active.ContainsKey(metadata.SessionId)
                || string.Equals(metadata.Status, BackgroundTerminalStatus.Running, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var completedAt = metadata.CompletedAt ?? metadata.StartedAt;
            if (completedAt > cutoff)
                continue;

            var directory = Path.GetDirectoryName(path)!;
            var deletedAny = false;
            var outputPath = Path.Combine(directory, metadata.SessionId + OutputExtension);
            deletedAny |= TryDeleteArtifact(outputPath, metadata.SessionId);
            if (!File.Exists(outputPath))
                deletedAny |= TryDeleteArtifact(path, metadata.SessionId);
            var artifactsRemain = File.Exists(path) || File.Exists(outputPath);
            if (deletedAny && !artifactsRemain)
                removed++;

            if (!artifactsRemain)
            {
                _metadata.TryRemove(metadata.SessionId, out _);
                _modelReads.TryRemove(metadata.SessionId, out _);
                TryDeleteEmptyDirectory(directory);
            }
        }

        return removed;
    }

    private bool TryDeleteArtifact(string path, string sessionId)
    {
        try
        {
            if (!File.Exists(path))
                return false;
            File.Delete(path);
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _logger?.LogWarning(ex, "Failed to delete background terminal artifact {Path} for session {SessionId}.", path, sessionId);
            return false;
        }
    }

    private void TryDeleteEmptyDirectory(string path)
    {
        try
        {
            if (Directory.Exists(path) && !Directory.EnumerateFileSystemEntries(path).Any())
                Directory.Delete(path);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _logger?.LogWarning(ex, "Failed to remove empty background terminal directory {Path}.", path);
        }
    }

    private IEnumerable<string> EnumerateMetadataPaths(string? threadId)
    {
        if (!string.IsNullOrWhiteSpace(threadId))
        {
            var threadDirectory = GetThreadDirectory(threadId);
            return Directory.Exists(threadDirectory)
                ? Directory.EnumerateFiles(threadDirectory, "*" + MetadataExtension, SearchOption.TopDirectoryOnly)
                : [];
        }

        return Directory.Exists(_terminalRoot)
            ? Directory.EnumerateFiles(_terminalRoot, "*" + MetadataExtension, SearchOption.AllDirectories)
            : [];
    }

    private BackgroundTerminalMetadata? TryLoadMetadataBySessionId(string sessionId)
    {
        if (string.IsNullOrWhiteSpace(sessionId)
            || !string.Equals(Path.GetFileName(sessionId), sessionId, StringComparison.Ordinal)
            || !Directory.Exists(_terminalRoot))
        {
            return null;
        }

        var pattern = sessionId + MetadataExtension;
        foreach (var path in Directory.EnumerateFiles(_terminalRoot, pattern, SearchOption.AllDirectories))
        {
            var metadata = LoadMetadataFromFile(path);
            if (metadata != null && string.Equals(metadata.SessionId, sessionId, StringComparison.Ordinal))
                return metadata;
        }

        return null;
    }

    private BackgroundTerminalMetadata? LoadMetadataFromFile(string path)
    {
        try
        {
            var metadata = JsonSerializer.Deserialize<BackgroundTerminalMetadata>(
                File.ReadAllText(path),
                JsonOptions);
            if (metadata == null || string.IsNullOrWhiteSpace(metadata.SessionId))
                return null;

            if (!_active.ContainsKey(metadata.SessionId)
                && string.Equals(metadata.Status, BackgroundTerminalStatus.Running, StringComparison.OrdinalIgnoreCase))
            {
                metadata = metadata with
                {
                    Status = BackgroundTerminalStatus.Lost,
                    CompletedAt = DateTimeOffset.UtcNow
                };
                if (!_disposing)
                    File.WriteAllText(path, JsonSerializer.Serialize(metadata, JsonOptions) + Environment.NewLine, Encoding.UTF8);
            }

            return metadata;
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return null;
        }
        catch (Exception ex)
        {
            _logger?.LogWarning(ex, "Failed to load background terminal metadata from {Path}.", path);
            return null;
        }
    }

    private void EnforceSessionLimits(string threadId)
    {
        var running = _active.Values.ToArray();
        var perThread = running.Count(t => string.Equals(t.ThreadId, threadId, StringComparison.Ordinal));
        if (perThread >= Math.Max(1, _config.MaxSessionsPerThread))
            throw new InvalidOperationException($"Thread '{threadId}' already has the maximum number of running background terminals.");
        if (running.Length >= Math.Max(1, _config.MaxSessionsPerWorkspace))
            throw new InvalidOperationException("The workspace already has the maximum number of running background terminals.");
    }

    private int NormalizeYield(int yieldTimeMs)
    {
        var requested = yieldTimeMs <= 0 ? _config.DefaultYieldTimeMs : yieldTimeMs;
        return Math.Clamp(requested, 0, Math.Max(1, _config.MaxYieldTimeMs));
    }

    private void Raise(string eventType, BackgroundTerminalSnapshot terminal, string? delta)
    {
        try
        {
            TerminalEvent?.Invoke(new BackgroundTerminalEvent
            {
                EventType = eventType,
                Terminal = terminal,
                Delta = delta
            });
        }
        catch
        {
            // Terminal listeners must not affect process management.
        }
    }

    private static async Task<ProcessWaitOutcome> WaitForExitOrDelayAsync(
        Process process,
        TimeSpan timeout,
        CancellationToken ct,
        CancellationToken handOver = default,
        CancellationToken matched = default,
        CancellationToken stalled = default)
    {
        using var timeoutCts = new CancellationTokenSource(timeout);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource([ct, timeoutCts.Token, handOver, matched, stalled]);
        try
        {
            await process.WaitForExitAsync(linked.Token).ConfigureAwait(false);
            return ProcessWaitOutcome.Exited;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            return ProcessWaitOutcome.CallerCancelled;
        }
        catch (OperationCanceledException) when (process.HasExited)
        {
            return ProcessWaitOutcome.Exited;
        }
        catch (OperationCanceledException) when (matched.IsCancellationRequested)
        {
            return ProcessWaitOutcome.Matched;
        }
        catch (OperationCanceledException) when (handOver.IsCancellationRequested)
        {
            return ProcessWaitOutcome.HandedOver;
        }
        catch (OperationCanceledException) when (stalled.IsCancellationRequested)
        {
            return ProcessWaitOutcome.Stalled;
        }
        catch (OperationCanceledException) when (timeoutCts.IsCancellationRequested)
        {
            return ProcessWaitOutcome.TimedOut;
        }
    }

    internal string GetThreadDirectory(string threadId)
    {
        var segment = string.IsNullOrWhiteSpace(threadId)
            ? "workspace"
            : ThreadArtifactPathResolver.GetCanonicalThreadSegment(threadId);
        var path = Path.GetFullPath(Path.Combine(_terminalRoot, segment));
        var root = Path.GetFullPath(_terminalRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                   + Path.DirectorySeparatorChar;
        if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Background terminal path escaped its artifact root.");
        return path;
    }

    internal static string GetCanonicalThreadDirectoryName(string value) =>
        string.IsNullOrWhiteSpace(value)
            ? "workspace"
            : ThreadArtifactPathResolver.GetCanonicalThreadSegment(value);

}
