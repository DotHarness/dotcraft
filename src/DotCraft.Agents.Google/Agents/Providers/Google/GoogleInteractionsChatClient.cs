using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using DotCraft.Configuration;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed class GoogleInteractionsChatClient : IChatClient
{
    private readonly HttpClient _httpClient;
    private readonly Uri _endpointBase;
    private readonly EffectiveModelRuntime _runtime;
    private readonly IGoogleInteractionsAuthStrategy _authStrategy;
    private readonly bool _ownsHttpClient;
    private readonly ChatClientMetadata _metadata;

    public GoogleInteractionsChatClient(
        HttpClient httpClient,
        Uri endpointBase,
        EffectiveModelRuntime runtime,
        IGoogleInteractionsAuthStrategy authStrategy,
        bool ownsHttpClient = false)
    {
        _httpClient = httpClient ?? throw new ArgumentNullException(nameof(httpClient));
        _endpointBase = endpointBase ?? throw new ArgumentNullException(nameof(endpointBase));
        _runtime = runtime ?? throw new ArgumentNullException(nameof(runtime));
        _authStrategy = authStrategy ?? throw new ArgumentNullException(nameof(authStrategy));
        _ownsHttpClient = ownsHttpClient;
        _metadata = new ChatClientMetadata(
            providerName: "google-interactions",
            providerUri: _endpointBase,
            defaultModelId: GoogleInteractionsEndpoint.NormalizeModelId(_runtime.Model));
    }

    public async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        var modelId = ResolveModelId(options);
        var payload = GoogleInteractionsRequestMapper.BuildRequest(
            modelId, messages, options, _runtime, _authStrategy, stream: false);
        using var response = await SendRequestAsync(payload, acceptEventStream: false, cancellationToken).ConfigureAwait(false);
        await using var contentStream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        using var document = await JsonDocument.ParseAsync(contentStream, cancellationToken: cancellationToken).ConfigureAwait(false);
        return GoogleInteractionsSseReader.ParseInteractionResponse(document.RootElement, modelId);
    }

    public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        var modelId = ResolveModelId(options);
        var payload = GoogleInteractionsRequestMapper.BuildRequest(
            modelId, messages, options, _runtime, _authStrategy, stream: true);
        using var response = await SendRequestAsync(payload, acceptEventStream: true, cancellationToken).ConfigureAwait(false);
        await using var contentStream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        await foreach (var update in GoogleInteractionsSseReader.ReadStreamingAsync(contentStream, modelId, cancellationToken)
                           .ConfigureAwait(false))
        {
            yield return update;
        }
    }

    public object? GetService(Type serviceType, object? serviceKey = null)
    {
        if (serviceKey is not null)
            return null;
        if (serviceType == typeof(ChatClientMetadata))
            return _metadata;
        if (serviceType == typeof(IProviderFailureClassifier))
            return GoogleInteractionsFailureClassifier.Instance;
        if (serviceType.IsInstanceOfType(this))
            return this;
        return null;
    }

    public void Dispose()
    {
        if (_ownsHttpClient)
            _httpClient.Dispose();
    }

    private string ResolveModelId(ChatOptions? options)
    {
        var model = string.IsNullOrWhiteSpace(options?.ModelId) ? _runtime.Model : options.ModelId;
        if (string.IsNullOrWhiteSpace(model))
            throw new ArgumentException("Model must be configured.");
        return GoogleInteractionsEndpoint.NormalizeModelId(model);
    }

    private async Task<HttpResponseMessage> SendRequestAsync(
        System.Text.Json.Nodes.JsonObject payload,
        bool acceptEventStream,
        CancellationToken cancellationToken)
    {
        var uri = GoogleInteractionsEndpoint.BuildOperationUri(_endpointBase, _authStrategy.InteractionsOperation);
        using var request = new HttpRequestMessage(HttpMethod.Post, uri)
        {
            Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json")
        };
        if (acceptEventStream)
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        else
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        await _authStrategy.ApplyAsync(request, cancellationToken).ConfigureAwait(false);

        using var headerCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        if (_runtime.NetworkTimeoutSeconds > 0)
            headerCts.CancelAfter(TimeSpan.FromSeconds(_runtime.NetworkTimeoutSeconds));

        var response = await _httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, headerCts.Token)
            .ConfigureAwait(false);
        if (response.IsSuccessStatusCode)
            return response;

        var statusCode = response.StatusCode;
        var retryAfter = ParseRetryAfterHeader(response.Headers);
        var body = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        response.Dispose();

        var parsed = GoogleInteractionsFailureClassifier.ParseErrorBody(body, $"HTTP {(int)statusCode}");
        throw new GoogleInteractionsApiException(
            parsed.Message,
            statusCode: statusCode,
            providerErrorCode: parsed.Reason ?? parsed.Status,
            responseBody: body,
            retryAfter: retryAfter);
    }

    private static TimeSpan? ParseRetryAfterHeader(HttpResponseHeaders headers)
    {
        if (headers.RetryAfter is null)
            return null;
        if (headers.RetryAfter.Delta is { } delta && delta > TimeSpan.Zero)
            return delta;
        if (headers.RetryAfter.Date is { } date)
        {
            var remaining = date - DateTimeOffset.UtcNow;
            if (remaining > TimeSpan.Zero)
                return remaining;
        }
        return null;
    }
}
