using System.Net;
using DotCraft.Hub;
using Xunit;

namespace DotCraft.Tests.Hub;

public sealed class HubProcessesTests : IDisposable
{
    private readonly string _userProfile = Path.Combine(
        Path.GetTempPath(),
        "DotCraftHubProcesses_" + Guid.NewGuid().ToString("N"));

    [Fact]
    public async Task List_RequiresTheTokenAndReportsHubMemory()
    {
        await using var hub = await MobileHubFixture.StartAsync(_userProfile, SatelliteHubFixture.GetAvailablePort());

        using var refused = await hub.SendAsync(HttpMethod.Get, "/v1/processes", token: "wrong");
        Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);

        var processes = (await hub.JsonAsync(HttpMethod.Get, "/v1/processes")).GetProperty("processes");
        var process = Assert.Single(processes.EnumerateArray());
        Assert.Equal("hub", process.GetProperty("kind").GetString());
        Assert.Equal(Environment.ProcessId, process.GetProperty("pid").GetInt32());
        Assert.True(process.GetProperty("memoryBytes").GetInt64() > 0);
    }

    [Fact]
    public void ReadMemory_ReturnsNullForInvalidPidAndReportsCurrentProcessWithoutHeapChurn()
    {
        Assert.Null(HubProcessesApi.ReadMemory(-1));

        var warmup = HubProcessesApi.ReadMemory(Environment.ProcessId);
        Assert.True(warmup > 0);

        var before = GC.GetAllocatedBytesForCurrentThread();
        var reading = HubProcessesApi.ReadMemory(Environment.ProcessId);
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        Assert.True(reading > 0);
        if (OperatingSystem.IsWindows())
            Assert.Equal(0, allocated);
    }

    public void Dispose()
    {
        if (Directory.Exists(_userProfile))
            Directory.Delete(_userProfile, recursive: true);
    }
}
