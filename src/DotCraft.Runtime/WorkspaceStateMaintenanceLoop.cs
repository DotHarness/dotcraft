using DotCraft.Persistence;
using DotCraft.Tracing;
using Microsoft.Extensions.Logging;

namespace DotCraft.Runtime;

internal sealed class WorkspaceStateMaintenanceLoop : IAsyncDisposable
{
    private static readonly TimeSpan StartupDelay = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan Interval = TimeSpan.FromHours(6);

    private readonly WorkspaceStateDatabase? _stateDatabase;
    private readonly TraceStore? _traceStore;
    private readonly ILogger? _logger;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _runner;

    public WorkspaceStateMaintenanceLoop(
        WorkspaceStateDatabase? stateDatabase,
        TraceStore? traceStore,
        ILogger? logger)
    {
        _stateDatabase = stateDatabase;
        _traceStore = traceStore;
        _logger = logger;
        _runner = Task.Run(() => RunAsync(_cts.Token));
    }

    private async Task RunAsync(CancellationToken ct)
    {
        try
        {
            await Task.Delay(StartupDelay, ct).ConfigureAwait(false);
            RunPass();

            using var timer = new PeriodicTimer(Interval);
            while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false))
                RunPass();
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
        }
    }

    private void RunPass()
    {
        try
        {
            var pruned = _traceStore?.PruneExpiredEvents() ?? 0;
            var reclaimed = _stateDatabase?.ReclaimFreePagesIncremental() ?? 0;
            if (pruned > 0 || reclaimed > 0)
            {
                _logger?.LogInformation(
                    "Workspace state maintenance pruned {PrunedTraceEvents} expired trace events and reclaimed {ReclaimedPages} SQLite pages.",
                    pruned,
                    reclaimed);
            }
        }
        catch (Exception ex)
        {
            _logger?.LogDebug(ex, "Background workspace state maintenance pass failed.");
        }
    }

    public async ValueTask DisposeAsync()
    {
        _cts.Cancel();
        try
        {
            await _runner.ConfigureAwait(false);
        }
        finally
        {
            _cts.Dispose();
        }
    }
}
