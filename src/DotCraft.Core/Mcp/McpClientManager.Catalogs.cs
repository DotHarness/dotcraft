using System.Text.Json;

namespace DotCraft.Mcp;

public sealed partial class McpClientManager
{
    internal McpToolCatalogCache? CatalogCache { get; init; }
    internal bool DeferCachedHttp { get; init; }

    private void PublishCatalogUnsafe(ServerRuntimeState state)
    {
        state.CachedCatalog = null;
        state.LiveCatalog = McpLiveToolCatalogReader.Describe(state.CachedTools, state.ProtocolClient);
        CatalogCache?.Publish(state.ConnectionIdentity, state.LiveCatalog, state.ProtocolClient);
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
            return live is not null && live.AppMetadata == advertised.AppMetadata
                && live.PolicyHints == advertised.PolicyHints
                && JsonElement.DeepEquals(live.InputSchema, advertised.InputSchema)
                && (live.ReturnSchema is { } output
                    ? advertised.ReturnSchema is { } expected && JsonElement.DeepEquals(output, expected)
                    : advertised.ReturnSchema is null);
        }
        finally
        {
            _mutex.Release();
        }
    }
}
