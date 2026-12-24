using System.Runtime;
using Microsoft.Extensions.Logging;

namespace DotCraft.Hosting;

/// <summary>
/// Releases memory left committed after large requests, because an idle process never triggers a GC on its own.
/// </summary>
internal sealed class ManagedMemoryReclaimer : IAsyncDisposable
{
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);

    private readonly MemoryReclaimPolicy _policy = new();
    private readonly ILogger _logger;
    private readonly CancellationTokenSource _stop = new();
    private readonly Task _loop;

    public ManagedMemoryReclaimer(ILogger logger)
    {
        _logger = logger;
        _loop = RunAsync(_stop.Token);
    }

    public void MemoryReleased() => _policy.MemoryReleased();

    private async Task RunAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(Interval);
        try
        {
            while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false))
            {
                var before = CommittedBytes();
                if (!_policy.ShouldReclaim(before, GC.GetTotalAllocatedBytes()))
                    continue;

                GCSettings.LargeObjectHeapCompactionMode = GCLargeObjectHeapCompactionMode.CompactOnce;
                GC.Collect(GC.MaxGeneration, GCCollectionMode.Aggressive, blocking: true, compacting: true);
                var after = CommittedBytes();
                _policy.Reclaimed(after);
                _logger.LogDebug("Reclaimed managed memory from {BeforeBytes} to {AfterBytes} committed bytes",
                    before, after);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
        }
    }

    // The GC reports the committed size as of its last collection, which can be long ago.
    private static long CommittedBytes() =>
        Math.Max(GC.GetGCMemoryInfo(GCKind.Any).TotalCommittedBytes, GC.GetTotalMemory(forceFullCollection: false));

    public async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync().ConfigureAwait(false);
        await _loop.ConfigureAwait(false);
        _stop.Dispose();
    }
}
