using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using DotCraft.Agents;
using DotCraft.Agents.Remote;
using DotCraft.Configuration;

namespace DotCraft.Harness;

public sealed record ModelServiceCatalogFetch(
    ProviderConnectionStatus Status, ModelServiceCatalog? Catalog = null, string? Error = null);

public static class RemoteModelConfiguration
{
    public static async Task<ModelServiceCatalogFetch> FetchAsync(
        RemoteProviderTransport transport, CancellationToken cancellationToken = default)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));
            return new ModelServiceCatalogFetch(
                ProviderConnectionStatus.Connected, await transport.GetCatalogAsync(timeout.Token).ConfigureAwait(false));
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidDataException
            || ex is OperationCanceledException && !cancellationToken.IsCancellationRequested)
        {
            return new ModelServiceCatalogFetch(
                ex is HttpRequestException { StatusCode: HttpStatusCode.Unauthorized }
                    ? ProviderConnectionStatus.Unauthorized
                    : ProviderConnectionStatus.Unavailable,
                Error: ex.Message);
        }
    }

    public static void Apply(AppConfig config, ModelServiceCatalog catalog)
    {
        if (config.ModelService is not { } connection)
            throw new InvalidOperationException("Configure the model service connection before applying its catalog.");
        config.SetRemoteProviders(catalog.Providers.ToDictionary(provider => ModelServiceProtocol.RuntimeProviderId(connection.Id, provider.Id), provider => new AppConfig.ModelProviderConfig
        {
            IsRemote = true,
            RemoteCallerId = catalog.CallerId,
            DisplayName = provider.DisplayName,
            BackendId = provider.BackendId,
            BackendSettings = provider.BackendId == OpenRouterBackend.Id && provider.OpenRouterRouting is { } routing
                ? JsonNode.Parse(routing.GetRawText()) as JsonObject ?? new() : new(),
            Protocol = provider.Protocol,
            EndPoint = provider.BackendId is null ? provider.Endpoint : string.Empty,
            AuthMethod = provider.AuthMethod,
            SupportsImageGeneration = provider.SupportsImageGeneration,
            SupportsFreeformTools = provider.SupportsFreeformTools,
            MaxOutputTokens = provider.MaxOutputTokens,
            NetworkTimeoutSeconds = provider.NetworkTimeoutSeconds,
            RemoteAuthentication = provider.Authentication,
            RemoteWebSearchBackend = provider.WebSearchBackend,
            RemoteModels = provider.Models,
            RemoteCatalogState = provider.CatalogState, RemoteUsage = provider.Usage
        }, StringComparer.OrdinalIgnoreCase));
    }
}
