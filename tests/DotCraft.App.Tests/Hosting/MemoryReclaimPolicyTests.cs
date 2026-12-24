using DotCraft.Hosting;
using Xunit;

namespace DotCraft.Tests.Hosting;

public sealed class MemoryReclaimPolicyTests
{
    private const long Mb = 1024 * 1024;

    [Fact]
    public void IdleProcess_ReclaimsAgainAfterMemoryCountedInTheBaselineIsReleased()
    {
        var policy = new MemoryReclaimPolicy();
        Assert.True(policy.ShouldReclaim(committed: 325 * Mb, totalAllocated: 0));
        policy.Reclaimed(150 * Mb);
        Assert.False(policy.ShouldReclaim(committed: 150 * Mb, totalAllocated: 0));

        policy.MemoryReleased();
        Assert.True(policy.ShouldReclaim(committed: 150 * Mb, totalAllocated: 0));
        policy.Reclaimed(7 * Mb);

        Assert.False(policy.ShouldReclaim(committed: 7 * Mb, totalAllocated: 0));
    }
}
