using System.Collections.Concurrent;
using System.Diagnostics.CodeAnalysis;

namespace DotCraft.Channels;

public sealed class ChannelRuntimeRegistry
{
    private readonly ConcurrentDictionary<string, IChannelRuntime> _runtimes = new(StringComparer.OrdinalIgnoreCase);

    public void Register(IChannelRuntime runtime)
    {
        if (!_runtimes.TryAdd(runtime.Name, runtime))
            throw new InvalidOperationException($"Channel '{runtime.Name}' is already registered.");
    }

    public void Unregister(string channelName) => _runtimes.TryRemove(channelName, out _);

    public bool TryGet(string channelName, [NotNullWhen(true)] out IChannelRuntime? runtime) =>
        _runtimes.TryGetValue(channelName, out runtime);

    public async Task DeliverRequiredAsync(string channel, string target, ChannelDeliveryMessage message, CancellationToken ct)
    {
        if (!TryGet(channel, out var runtime))
            throw new InvalidOperationException($"Channel '{channel}' is unavailable.");
        var result = await runtime.DeliverAsync(target, message, cancellationToken: ct);
        if (!result.Delivered)
            throw new InvalidOperationException(result.ErrorMessage ?? result.ErrorCode ?? "Delivery failed.");
    }
}
