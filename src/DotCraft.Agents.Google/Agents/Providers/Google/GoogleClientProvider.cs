using System.Net;
using System.Net.WebSockets;
using System.Text.Json;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;

#pragma warning disable MEAI001

namespace DotCraft.Agents;

public sealed class GoogleClientProvider(IProviderHttpTransport? httpTransport = null) : IModelProvider, IModelCatalogProvider, IProviderSpeechToText
{
    private static readonly IReadOnlyCollection<string> SupportedProtocols =
        Array.AsReadOnly([ModelProviderProtocols.GoogleInteractions]);

    private static readonly HttpClient SharedHttpClient = CreateSharedHttpClient();

    public IReadOnlyCollection<string> Protocols => SupportedProtocols;

    internal Func<Uri, string, CancellationToken, Task<WebSocket>> ConnectSpeechAsync { get; init; } = ConnectWebSocketAsync;

    public IChatClient CreateChatClient(EffectiveModelRuntime runtime)
    {
        ArgumentNullException.ThrowIfNull(runtime);
        if (!string.Equals(runtime.Protocol, ModelProviderProtocols.GoogleInteractions, StringComparison.OrdinalIgnoreCase))
        {
            throw new ArgumentException(
                $"GoogleClientProvider does not support protocol '{runtime.Protocol}'.",
                nameof(runtime));
        }

        if (string.IsNullOrWhiteSpace(runtime.Model))
            throw new ArgumentException("Model must be configured.", nameof(runtime));
        if (!runtime.IsRemote && string.IsNullOrWhiteSpace(runtime.ApiKey))
            throw new ArgumentException("API key must be configured.", nameof(runtime));

        var baseUri = GoogleInteractionsEndpoint.ResolveBaseUri(runtime.EndPoint);
        var (httpClient, ownsClient) = ResolveHttpClient(runtime, baseUri);
        var authStrategy = new ApiKeyGoogleInteractionsAuthStrategy(runtime.ApiKey, runtime.IsRemote);
        var inner = new GoogleInteractionsChatClient(httpClient, baseUri, runtime, authStrategy, ownsClient);

        var services = new Dictionary<Type, object>
        {
            [typeof(IProviderFailureClassifier)] = GoogleInteractionsFailureClassifier.Instance
        };
        return new ProviderServiceChatClient(inner, services);
    }

    ISpeechToTextClient IProviderSpeechToText.CreateSpeechToTextClient(EffectiveModelRuntime runtime, string? accountId)
    {
        var (httpClient, ownsClient) = ResolveHttpClient(runtime, GoogleInteractionsEndpoint.ResolveBaseUri(runtime.EndPoint));
        return new GoogleSpeechToTextClient(runtime, httpClient, ownsClient, ConnectSpeechAsync);
    }

    async Task<ModelCatalogResult> IModelCatalogProvider.FetchModelsAsync(
        EffectiveModelRuntime runtime,
        CancellationToken cancellationToken)
    {
        if (!runtime.IsRemote && string.IsNullOrWhiteSpace(runtime.ApiKey))
            return Failure(ModelCatalogErrorCode.MissingApiKey, "API key is not configured.");

        Uri baseUri;
        try
        {
            baseUri = GoogleInteractionsEndpoint.ResolveBaseUri(runtime.EndPoint);
        }
        catch (ArgumentException ex)
        {
            return Failure(ModelCatalogErrorCode.InvalidEndpoint, ex.Message);
        }

        try
        {
            var modelsUri = GoogleInteractionsEndpoint.BuildOperationUri(baseUri, "models?pageSize=1000");
            using var request = new HttpRequestMessage(HttpMethod.Get, modelsUri);
            var authStrategy = new ApiKeyGoogleInteractionsAuthStrategy(runtime.ApiKey, runtime.IsRemote);
            await authStrategy.ApplyAsync(request, cancellationToken).ConfigureAwait(false);

            using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            if (runtime.NetworkTimeoutSeconds > 0)
                cts.CancelAfter(TimeSpan.FromSeconds(runtime.NetworkTimeoutSeconds));

            var (httpClient, ownsClient) = ResolveHttpClient(runtime, baseUri);
            try
            {
                using var response = await httpClient.SendAsync(request, cts.Token).ConfigureAwait(false);
                if (response.StatusCode == HttpStatusCode.Unauthorized)
                    return Failure(ModelCatalogErrorCode.Unauthorized, "Request was unauthorized.");
                if (response.StatusCode == HttpStatusCode.Forbidden)
                    return Failure(ModelCatalogErrorCode.Forbidden, "Request was forbidden.");
                if (response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed)
                    return Failure(ModelCatalogErrorCode.EndpointNotSupported, "Endpoint does not support model listing.");
                if (!response.IsSuccessStatusCode)
                    return Failure(ModelCatalogErrorCode.Unknown, $"Google model list request failed with HTTP {(int)response.StatusCode}.");

                await using var stream = await response.Content.ReadAsStreamAsync(cts.Token).ConfigureAwait(false);
                using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cts.Token).ConfigureAwait(false);
                if (!document.RootElement.TryGetProperty("models", out var modelsElement)
                    || modelsElement.ValueKind != JsonValueKind.Array)
                {
                    return Failure(ModelCatalogErrorCode.Unknown, "Model list response did not contain a models array.");
                }

                var models = ParseModels(modelsElement);
                return new ModelCatalogResult
                {
                    Success = true,
                    Models = models.OrderBy(static m => m.Id, StringComparer.OrdinalIgnoreCase).ToList()
                };
            }
            finally
            {
                if (ownsClient)
                    httpClient.Dispose();
            }
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return Failure(ModelCatalogErrorCode.Timeout, "Request timed out.");
        }
        catch (HttpRequestException ex)
        {
            return Failure(ModelCatalogErrorCode.Network, ex.Message);
        }
    }

    internal static List<ModelCatalogEntry> ParseModels(JsonElement modelsArray)
    {
        var models = new List<ModelCatalogEntry>();
        foreach (var item in modelsArray.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object)
                continue;
            if (!item.TryGetProperty("name", out var nameProp) || nameProp.ValueKind != JsonValueKind.String)
                continue;
            var rawName = nameProp.GetString();
            if (string.IsNullOrWhiteSpace(rawName))
                continue;

            var id = GoogleInteractionsEndpoint.NormalizeModelId(rawName);
            if (!IsSupportedTextModel(id, item))
                continue;

            var displayName = item.TryGetProperty("displayName", out var displayProp)
                              && displayProp.ValueKind == JsonValueKind.String
                ? displayProp.GetString()
                : null;
            int? contextWindow = item.TryGetProperty("inputTokenLimit", out var inputLimit)
                                 && inputLimit.ValueKind == JsonValueKind.Number
                                 && inputLimit.TryGetInt32(out var inTokens) && inTokens > 0
                ? inTokens
                : null;
            int? maxOutput = item.TryGetProperty("outputTokenLimit", out var outputLimit)
                             && outputLimit.ValueKind == JsonValueKind.Number
                             && outputLimit.TryGetInt32(out var outTokens) && outTokens > 0
                ? outTokens
                : null;

            models.Add(new ModelCatalogEntry
            {
                Id = id,
                DisplayName = displayName,
                OwnedBy = "google",
                ContextWindow = contextWindow,
                MaxOutputTokens = maxOutput,
                DefaultProtocol = ModelProviderProtocols.GoogleInteractions,
                SupportedProtocols = [ModelProviderProtocols.GoogleInteractions]
            });
        }
        return models;
    }

    private static bool IsSupportedTextModel(string id, JsonElement item)
    {
        if (id.Contains("embedding", StringComparison.OrdinalIgnoreCase)
            || id.StartsWith("aqa", StringComparison.OrdinalIgnoreCase)
            || id.StartsWith("imagen-", StringComparison.OrdinalIgnoreCase)
            || id.StartsWith("veo-", StringComparison.OrdinalIgnoreCase)
            || id.Contains("-tts", StringComparison.OrdinalIgnoreCase)
            || id.Contains("transcribe", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        if (item.TryGetProperty("supportedGenerationMethods", out var methods) && methods.ValueKind == JsonValueKind.Array)
        {
            foreach (var method in methods.EnumerateArray())
            {
                if (method.ValueKind == JsonValueKind.String
                    && (string.Equals(method.GetString(), "generateContent", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(method.GetString(), "createInteraction", StringComparison.OrdinalIgnoreCase)))
                {
                    return true;
                }
            }
            return false;
        }

        return true;
    }

    private (HttpClient Client, bool OwnsClient) ResolveHttpClient(EffectiveModelRuntime runtime, Uri baseUri)
    {
        if (httpTransport is not null && (runtime.IsRemote || !httpTransport.RemoteOnly))
            return (httpTransport.CreateClient(runtime.ProviderId, baseUri), true);
        if (runtime.IsRemote)
            throw new InvalidOperationException("Remote provider execution requires an IProviderHttpTransport.");
        return (SharedHttpClient, false);
    }

    private static async Task<WebSocket> ConnectWebSocketAsync(Uri uri, string apiKey, CancellationToken cancellationToken)
    {
        var socket = new ClientWebSocket();
        socket.Options.SetRequestHeader("x-goog-api-key", apiKey);
        try
        {
            await socket.ConnectAsync(uri, cancellationToken).ConfigureAwait(false);
            return socket;
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    private static HttpClient CreateSharedHttpClient() => new()
    {
        Timeout = Timeout.InfiniteTimeSpan
    };

    private static ModelCatalogResult Failure(ModelCatalogErrorCode code, string message) => new()
    {
        Success = false,
        ErrorCode = code,
        ErrorMessage = message
    };
}
