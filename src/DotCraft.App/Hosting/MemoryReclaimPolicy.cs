namespace DotCraft.Hosting;

internal sealed class MemoryReclaimPolicy
{
    private const long IdleAllocationBytes = 8L * 1024 * 1024;
    private const long IdleGrowthBytes = 32L * 1024 * 1024;
    private const long BusyGrowthBytes = 256L * 1024 * 1024;

    private long _baseline;
    private long _allocated;
    private int _released;

    /// <summary>Released objects were counted in the baseline, so growth alone would never show them.</summary>
    public void MemoryReleased() => Volatile.Write(ref _released, 1);

    public bool ShouldReclaim(long committed, long totalAllocated)
    {
        if (Interlocked.Exchange(ref _released, 0) == 1)
            _baseline = 0;

        var idle = totalAllocated - _allocated < IdleAllocationBytes;
        _allocated = totalAllocated;
        var growth = committed - _baseline;
        return growth >= (idle ? IdleGrowthBytes : Math.Max(BusyGrowthBytes, _baseline));
    }

    public void Reclaimed(long committed) => _baseline = committed;
}
