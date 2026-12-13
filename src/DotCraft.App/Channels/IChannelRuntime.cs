namespace DotCraft.Channels;

public interface IChannelRuntime
{
    string Name { get; }

    string DisplayName => Name;

    ChannelDeliveryCapabilitySnapshot? GetDeliveryCapabilities() => null;

    ChannelChatDescriptor? GetThreadChat(string threadId) => null;

    bool IsReady => true;

    Task<ChannelDeliveryResult> DeliverAsync(
        string target,
        ChannelDeliveryMessage message,
        object? metadata = null,
        string? deliveryId = null,
        CancellationToken cancellationToken = default);
}
