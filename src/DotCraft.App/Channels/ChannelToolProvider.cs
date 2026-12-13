using DotCraft.AppServer;
using DotCraft.Channels.Messaging;
using DotCraft.Configuration;
using DotCraft.Plugins;
using DotCraft.Tools;
using SessionThread = DotCraft.Sessions.SessionThread;

namespace DotCraft.Channels;

internal sealed class ChannelToolProvider(ChatBindingResolver resolver, AppConfig? config = null)
    : IThreadPluginToolSourceProvider
{
    public IReadOnlyList<IToolSource> CreateToolSourcesForThread(SessionThread thread)
    {
        if (!ChatBindingResolver.IsRootThread(thread) || string.IsNullOrWhiteSpace(thread.OriginChannel))
            return [];

        var chat = resolver.Resolve(thread.Id, thread.OriginChannel, thread.ChannelContext);
        var channel = chat?.ChannelName ?? thread.OriginChannel;
        if (!resolver.Registry.TryGet(channel, out var runtime) || runtime is not ChannelHost host
            || (host.ToolConnection ?? host.LastToolConnection) is not { } connection)
            return [];

        var pluginId = $"channel:{host.Name}";
        var binding = new ChannelPluginBinding(resolver.Registry, host, connection, config, pluginId);
        if (!binding.Enabled)
            return [];

        var direct = string.Equals(thread.OriginChannel, host.Name, StringComparison.OrdinalIgnoreCase);
        var registrations = connection.RegisteredChannelTools
            .Where(tool => direct || tool.RequiresChatContext)
            .Select(tool => new PluginToolRegistration(tool, binding))
            .ToArray();
        if (registrations.Length == 0)
            return [];

        var metadata = new PluginToolInvocationMetadata(host.Name, chat?.Target, chat?.SenderId ?? thread.UserId, chat?.GroupId);
        return [new PluginToolSource(pluginId, registrations, metadata, binding)];
    }

    private sealed class ChannelPluginBinding(
        ChannelRuntimeRegistry registry,
        ChannelHost host,
        AppServerConnection connection,
        AppConfig? config,
        string pluginId) : IPluginToolInvoker, IToolBindingLease
    {
        public bool Enabled => config?.Plugins.IsPluginEnabled("channel") != false
            && config?.Plugins.IsPluginEnabled(pluginId) != false;

        public ValueTask<ToolBindingLeaseResult> CheckAsync(
            ToolInvocationContext context,
            CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var available = Enabled && registry.TryGet(host.Name, out var current)
                && ReferenceEquals(current, host) && ReferenceEquals(host.ToolConnection, connection);
            return ValueTask.FromResult(available
                ? ToolBindingLeaseResult.Available
                : ToolBindingLeaseResult.Unavailable($"Channel '{host.Name}' is disconnected or disabled."));
        }

        public ValueTask<PluginFunctionInvocationResult> InvokeAsync(
            PluginToolInvocationContext context,
            CancellationToken cancellationToken)
            => host.ExecuteToolAsync(connection, context, cancellationToken);
    }
}
