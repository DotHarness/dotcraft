using DotCraft.Channels;
using Xunit;

namespace DotCraft.Tests.Channels;

public sealed class ChannelRuntimeRegistryTests
{
    [Fact]
    public async Task DeliverRequiredAsync_FailsUnlessTheChannelConfirmsDelivery()
    {
        var channels = new ChannelRuntimeRegistry();
        var message = new ChannelDeliveryMessage { Kind = "text", Text = "result" };
        channels.Register(new StubChannel("blocked", new ChannelDeliveryResult
        {
            Delivered = false, ErrorCode = "Forbidden", ErrorMessage = "Bot removed from group"
        }));
        channels.Register(new StubChannel("active", new ChannelDeliveryResult { Delivered = true }));

        await Assert.ThrowsAsync<InvalidOperationException>(() => channels.DeliverRequiredAsync(
            "missing", "group:42", message, CancellationToken.None));
        var rejected = await Assert.ThrowsAsync<InvalidOperationException>(() => channels.DeliverRequiredAsync(
            "blocked", "group:42", message, CancellationToken.None));
        Assert.Equal("Bot removed from group", rejected.Message);
        await channels.DeliverRequiredAsync("active", "group:42", message, CancellationToken.None);
    }

    private sealed class StubChannel(string name, ChannelDeliveryResult result) : IChannelRuntime
    {
        public string Name => name;

        public Task<ChannelDeliveryResult> DeliverAsync(
            string target,
            ChannelDeliveryMessage message,
            object? metadata = null,
            string? deliveryId = null,
            CancellationToken cancellationToken = default) => Task.FromResult(result);
    }
}
