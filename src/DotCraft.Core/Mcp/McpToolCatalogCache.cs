using System.Runtime.CompilerServices;
using System.Text.Json;
using DotCraft.Plugins;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;

namespace DotCraft.Mcp;

internal sealed class McpToolCatalogCache
{
    private const int Capacity = 32;
    private readonly Lock _gate = new();
    private readonly Dictionary<McpConnectionIdentity, Entry> _entries = [];
    private readonly ConditionalWeakTable<McpClient, IAsyncDisposable> _subscriptions = new();
    private long _access;

    internal sealed class Entry(IReadOnlyList<McpToolDescriptor> tools, long expiresAt, (string Channel, string User)? owner, string? pluginRoot)
    {
        public string? PluginRoot { get; } = pluginRoot;
        public (string Channel, string User)? Owner { get; } = owner;
        public IReadOnlyList<McpToolDescriptor> Tools { get; } = tools;
        public long LastUse { get; set; }
        public volatile bool Invalidated;
        public bool IsValid => !Invalidated && Environment.TickCount64 < expiresAt;
    }

    public Entry? Find(McpConnectionIdentity key, McpServerConfig config, (string Channel, string User)? owner)
    {
        lock (_gate)
        {
            if (!_entries.TryGetValue(key, out var entry) || !entry.IsValid
                || (entry.Owner is not null && entry.Owner != owner)
                || !entry.Tools.Any(tool => config.ContributesTool(tool.Name)))
                return null;
            entry.LastUse = ++_access;
            return entry;
        }
    }

    public void Publish(McpConnectionIdentity key, IReadOnlyList<McpToolDescriptor> tools, McpClient? client,
        McpCatalogCachePolicy policy, (string Channel, string User)? owner, string? pluginRoot)
    {
        lock (_gate)
        {
            RemoveEntry(key);
            var now = Environment.TickCount64;
            var expiresAt = policy.ExpiresAt ?? now + (long)McpCatalogCachePolicy.MaxAge.TotalMilliseconds;
            if (expiresAt <= now || (policy.IsPrivate && owner is null)
                || tools.Count == 0 || key.Credentials == "unavailable" || DisablesCache(client?.ServerCapabilities))
                return;

            if (client?.ServerCapabilities.Tools?.ListChanged == true)
            {
                _subscriptions.GetValue(client, current => current.RegisterNotificationHandler(
                    NotificationMethods.ToolListChangedNotification, (_, _) =>
                    {
                        lock (_gate)
                            RemoveEntry(key);
                        return ValueTask.CompletedTask;
                    }));
            }
            if (_entries.Count == Capacity)
                RemoveEntry(_entries.MinBy(pair => pair.Value.LastUse).Key);
            _entries[key] = new Entry(tools, expiresAt, policy.IsPrivate ? owner : null, pluginRoot) { LastUse = ++_access };
        }
    }

    public void RemovePlugin(string pluginRoot)
    {
        lock (_gate)
        {
            foreach (var key in _entries.Where(pair => PluginInstallationPath.Comparer.Equals(pair.Value.PluginRoot, pluginRoot))
                         .Select(pair => pair.Key).ToArray())
                RemoveEntry(key);
        }
    }

    private void RemoveEntry(McpConnectionIdentity key)
    {
        if (_entries.Remove(key, out var old))
            old.Invalidated = true;
    }

    private static bool DisablesCache(ServerCapabilities? capabilities) =>
        capabilities?.Experimental?.Any(extension =>
            extension.Key.EndsWith("/tool-catalog-cache", StringComparison.Ordinal)
            && JsonSerializer.SerializeToElement(extension.Value) is { ValueKind: JsonValueKind.Object } value
            && value.TryGetProperty("cacheable", out var cacheable)
            && cacheable.ValueKind == JsonValueKind.False) == true;
}
