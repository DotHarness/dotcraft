using DotCraft.Agents;
using Xunit;

namespace DotCraft.Tests.Agents;

public sealed class PreparedImageCacheTests
{
    [Fact]
    public void GetOrAdd_DropsTheLeastRecentlyUsedOutputWhenBytesRunOut()
    {
        var cache = new PreparedImageCache(maxEntries: 8, maxBytes: 20);
        var prepared = new List<byte>();
        PreparedImageCache.Entry Get(byte id) => cache.GetOrAdd([id], source =>
        {
            prepared.Add(source[0]);
            return new("image/png", new byte[10], null);
        });

        Get(1);
        Get(2);
        Get(1);
        Get(3);
        Get(1);
        Get(2);

        Assert.Equal([1, 2, 3, 2], prepared);
    }
}
