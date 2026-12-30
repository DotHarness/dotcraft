using System.Text.Json;

namespace DotCraft.Mcp;

public sealed partial class McpClientManager
{
    internal McpToolCatalogCache? CatalogCache { get; init; }
    internal bool DeferCachedHttp { get; init; }
    internal (string Channel, string User)? CatalogOwner { get; init; }

    private void ApplyDiscoveryUnsafe(ServerRuntimeState state, McpConnectionResult? result)
    {
        state.Client = result?.Client;
        state.ProtocolClient = result?.ProtocolClient;
        state.HasSessionId = result?.HasSessionId ?? false;
        state.CachedTools = result is not null ? [.. result.Tools] : [];
        state.CachedResources = result?.Resources ?? [];
        state.CachedResourceTemplates = result?.ResourceTemplates ?? [];
        state.Status.ResourceCount = state.CachedResources.Count;
        state.Status.ResourceTemplateCount = state.CachedResourceTemplates.Count;
        state.StaleSessionRefreshTask = null;

        state.LiveCatalog = McpLiveToolCatalogReader.Describe(state.CachedTools, state.ProtocolClient);
        var unchanged = state.CachedCatalog is { IsValid: true } cached
            && SameRegistrations(cached.Tools, state.LiveCatalog, state.Config);
        state.CachedCatalog = null;
        if (state.HttpStartupRetries == 0)
            CatalogCache?.Publish(state.ConnectionIdentity, state.LiveCatalog, state.ProtocolClient,
                result?.CatalogPolicy ?? default, CatalogOwner, state.Config.Origin.PluginRoot);
        RebuildToolIndexUnsafe();
        if (!unchanged)
            Interlocked.Increment(ref _catalogRevision);
    }

    internal async ValueTask<IReadOnlyList<McpToolCatalog>> ReadToolCatalogsAsync(CancellationToken cancellationToken)
    {
        await _mutex.WaitAsync(cancellationToken);
        try
        {
            var catalogs = new List<McpToolCatalog>();
            foreach (var state in _servers.Values.OrderBy(state => state.Config.Name, StringComparer.Ordinal))
            {
                var ready = state.Status.StartupState == "ready";
                if (!ready && state.CachedCatalog is not { IsValid: true })
                    continue;
                var tools = ready ? state.LiveCatalog : state.CachedCatalog!.Tools;
                catalogs.Add(McpLiveToolCatalogReader.Bind(this, state.Config, tools, state.Generation, !ready));
            }
            return catalogs;
        }
        finally
        {
            _mutex.Release();
        }
    }

    private static bool SameRegistrations(
        IReadOnlyList<McpToolDescriptor> cached, IReadOnlyList<McpToolDescriptor> live, McpServerConfig config)
    {
        using var previous = cached.Where(tool => config.ContributesTool(tool.Name)).GetEnumerator();
        foreach (var tool in live)
        {
            if (!config.ContributesTool(tool.Name))
                continue;
            if (!previous.MoveNext())
                return false;
            var old = previous.Current;
            if (tool.Name != old.Name || tool.Description != old.Description || tool.Instructions != old.Instructions
                || !SameAuthority(tool.Project(config), old.Project(config))
                || tool.Annotations.Count != old.Annotations.Count
                || tool.Annotations.Any(pair => !old.Annotations.TryGetValue(pair.Key, out var value)
                    || !JsonElement.DeepEquals(pair.Value, value)))
                return false;
        }
        return !previous.MoveNext();
    }

    private static bool SameAuthority(McpCatalogTool live, McpCatalogTool advertised) =>
        live.AppMetadata.Visibility == advertised.AppMetadata.Visibility
        && live.AppMetadata.ResourceUri?.OriginalString == advertised.AppMetadata.ResourceUri?.OriginalString
        && live.PolicyHints == advertised.PolicyHints
        && live.AlwaysLoad == advertised.AlwaysLoad
        && JsonElement.DeepEquals(live.InputSchema, advertised.InputSchema)
        && (live.ReturnSchema is { } output
            ? advertised.ReturnSchema is { } expected && JsonElement.DeepEquals(output, expected)
            : advertised.ReturnSchema is null);

    internal async Task<bool> VerifyCachedToolAsync(string serverName, long generation,
        McpCatalogTool advertised, CancellationToken cancellationToken)
    {
        await EnsureServerReadyAsync(serverName, cancellationToken);
        await _mutex.WaitAsync(cancellationToken);
        try
        {
            if (!_servers.TryGetValue(serverName, out var state) || state.Generation != generation
                || state.Status.StartupState != "ready" || !state.Config.ContributesTool(advertised.SourceToolName))
                return false;
            var live = state.LiveCatalog.FirstOrDefault(tool => tool.Name == advertised.SourceToolName)?.Project(state.Config);
            return live is not null && SameAuthority(live, advertised);
        }
        finally
        {
            _mutex.Release();
        }
    }
}
