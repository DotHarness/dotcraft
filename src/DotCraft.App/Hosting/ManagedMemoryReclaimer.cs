using System.Runtime;
using Microsoft.Extensions.Logging;

namespace DotCraft.Hosting;

/// <summary>
/// Releases memory left committed after large requests, because an idle process never triggers a GC on its own.
/// </summary>
internal sealed class ManagedMemoryReclaimer : IAsyncDisposable
{
    private const long IdleAllocationBytes = 8L * 1024 * 1024;
    private const long IdleGrowthBytes = 32L * 1024 * 1024;
    private const long BusyGrowthBytes = 256L * 1024 * 1024;
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);

    private readonly ILogger _logger;
    private readonly CancellationTokenSource _stop = new();
    private readonly Task _loop;

    public ManagedMemoryReclaimer(ILogger logger)
    {
        _logger = logger;
        _loop = RunAsync(_stop.Token);
    }

    private static bool ShouldReclaim(long committed, long baseline, long allocatedSinceLastCheck)
    {
        var growth = committed - baseline;
        return allocatedSinceLastCheck < IdleAllocationBytes
            ? growth >= IdleGrowthBytes
            : growth >= Math.Max(BusyGrowthBytes, baseline);
    }

    private async Task RunAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(Interval);
        var baseline = 0L;
        var allocated = GC.GetTotalAllocatedBytes();
        try
        {
            while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false))
            {
                var allocatedNow = GC.GetTotalAllocatedBytes();
                var committed = CommittedBytes();
                if (ShouldReclaim(committed, baseline, allocatedNow - allocated))
                {
                    GCSettings.LargeObjectHeapCompactionMode = GCLargeObjectHeapCompactionMode.CompactOnce;
                    GC.Collect(GC.MaxGeneration, GCCollectionMode.Aggressive, blocking: true, compacting: true);
                    baseline = CommittedBytes();
                    _logger.LogDebug("Reclaimed managed memory from {CommittedBytes} to {BaselineBytes} committed bytes",
                        committed, baseline);
                }
                allocated = allocatedNow;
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
