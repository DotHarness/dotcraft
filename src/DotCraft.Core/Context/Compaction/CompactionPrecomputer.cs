using System.Diagnostics;
using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Core.Telemetry;
using DotCraft.Sessions;
using Microsoft.Extensions.Logging;

namespace DotCraft.Context.Compaction;

internal sealed record PreparedCompaction(
    PreparedLocalSummary? Summary = null,
    string? NativeBoundary = null,
    CompactionReplacement.ProviderNative? Native = null,
    int MessageCount = 0);

internal sealed partial class CompactionPrecomputer(
    string threadId,
    PrecomputedCompactionStore? store,
    ILogger? logger,
    IAppConfigMonitor? config = null,
    TimeProvider? clock = null) : IDisposable
{
    private sealed record Saved(string Key, DateTimeOffset Started, PreparedCompaction Result);

    private readonly object _gate = new();
    private string? _key;
    private Task<PreparedCompaction?>? _task;
    private CancellationTokenSource? _cancellation;
    private DateTimeOffset _started;
    private bool _disposed;
    private bool _loaded;

    internal Task<PreparedCompaction?>? Pending => Volatile.Read(ref _task);

    internal void Start(
        string key,
        ProviderConversationIdentity identity,
        IModelRuntimeDiagnostics? diagnostics,
        Func<CancellationToken, Task<PreparedCompaction?>> prepare,
        bool idleOnly = false)
    {
        lock (_gate)
        {
            if (_disposed)
                return;
            Load(key);
            if (_task is not null)
                return;

            _key = key;
            _started = Clock.GetUtcNow();
            _idleOnly = idleOnly;
            var source = _cancellation = new CancellationTokenSource();
            WatchConfig();
            var parent = ModelCallTelemetry.TurnParent;
            using (ExecutionContext.SuppressFlow())
                _task = Task.Run(async () =>
                {
                    var elapsed = Stopwatch.StartNew();
                    try
                    {
                        ModelCallTelemetry.TurnParent = parent;
                        using var scope = new AuxiliaryProviderRequestScope(
                            identity with { RequestKind = ProviderRequestKind.Compaction }, diagnostics);
                        source.Token.ThrowIfCancellationRequested();
                        var result = await prepare(source.Token).ConfigureAwait(false);
                        if (result is null)
                        {
                            Log("unavailable", elapsed.ElapsedMilliseconds);
                            return null;
                        }
                        lock (_gate)
                        {
                            if (source != _cancellation)
                                return null;
                            if (!idleOnly && store is not null)
                            {
                                try { store.Save(threadId, JsonSerializer.Serialize(new Saved(key, _started, result))); }
                                catch (Exception) { Log("save_failed"); }
                            }
                        }
                        Log("ready", elapsed.ElapsedMilliseconds);
                        return result;
                    }
                    catch (OperationCanceledException) when (source.IsCancellationRequested)
                    {
                        return null;
                    }
                    catch (Exception)
                    {
                        Log("prepare_failed", elapsed.ElapsedMilliseconds);
                        return null;
                    }
                });
            Log("started");
        }
    }

    internal async Task<PreparedCompaction?> GetAsync(string key, CancellationToken cancellationToken)
    {
        Task<PreparedCompaction?>? task;
        lock (_gate)
        {
            if (_disposed)
                return null;
            Load(key);
            task = _task;
        }
        if (task is null)
            return null;

        var wait = Stopwatch.StartNew();
        var result = await task.WaitAsync(cancellationToken).ConfigureAwait(false);
        lock (_gate)
        {
            if (task != _task || result is null)
                return null;
            logger?.LogDebug("Compaction candidate for {ThreadId}: lead {LeadMs} ms, waited {WaitMs} ms",
                threadId, (Clock.GetUtcNow() - _started).TotalMilliseconds - wait.ElapsedMilliseconds, wait.ElapsedMilliseconds);
            return result;
        }
    }

    private void Load(string key)
    {
        if (!_loaded)
        {
            try
            {
                if (store?.Load(threadId) is { } json)
                {
                    var saved = JsonSerializer.Deserialize<Saved>(json);
                    if (saved?.Result is null || saved.Key != key)
                    {
                        Invalidate("stale");
                        return;
                    }
                    _key = key;
                    _started = saved.Started;
                    _task = Task.FromResult<PreparedCompaction?>(saved.Result);
                    Log("recovered");
                }
            }
            catch (Exception) { Invalidate("load_failed"); }
            _loaded = true;
        }
        if (_key is not null && _key != key)
            Invalidate("shape_changed");
    }

    internal void Consumed(string backend, int addedMessages) =>
        logger?.LogDebug("Consumed {Backend} preparation for {ThreadId} with {AddedMessages} additional messages",
            backend, threadId, addedMessages);

    internal void Log(string reason, long elapsedMs = 0) =>
        logger?.LogDebug("Compaction precompute {Reason} for {ThreadId} ({DurationMs} ms)", reason, threadId, elapsedMs);

    internal void Invalidate(string reason)
    {
        lock (_gate)
        {
            if (_disposed || _loaded && _task is null && _idle is null)
                return;
            Cancel();
            _loaded = true;
            try { store?.Delete(threadId); }
            catch (Exception) { Log("delete_failed"); }
            Log(reason);
        }
    }

    private void WatchConfig()
    {
        if (config is null)
            return;
        config.Changed -= OnConfigChanged;
        config.Changed += OnConfigChanged;
    }

    private void OnConfigChanged(object? sender, AppConfigChangedEventArgs args)
    {
        if (config!.Current.Compaction is not { AutoCompactEnabled: true, PrecomputeCompactionEnabled: true } ||
            args.Regions.Contains(ConfigChangeRegions.ProviderRegistry))
            Invalidate("configuration_changed");
        else if (!config.Current.Compaction.IdleCompactionEnabled || config.Current.PromptCaching.Ttl?.Trim() != "1h"
                 || !config.Current.PromptCaching.Enabled)
            EndIdle();
    }

    private void Cancel()
    {
        ClearIdle();
        _idleOnly = false;
        if (config is not null)
            config.Changed -= OnConfigChanged;
        var source = _cancellation;
        _cancellation = null;
        _key = null;
        if (source is not null)
            _ = DisposeAfterCancellationAsync(source, _task!);
        _task = null;
    }

    private static async Task DisposeAfterCancellationAsync(CancellationTokenSource source, Task task)
    {
        using (source)
            await Task.WhenAll(source.CancelAsync(), task).ConfigureAwait(false);
    }

    public void Dispose()
    {
        lock (_gate)
        {
            _disposed = true;
            Cancel();
        }
    }
}
