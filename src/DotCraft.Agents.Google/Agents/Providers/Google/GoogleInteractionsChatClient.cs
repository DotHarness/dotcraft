using System.Buffers;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Runtime.CompilerServices;
using System.Runtime.ExceptionServices;
using System.Text;
using System.Text.Json;
using DotCraft.Configuration;
using DotCraft.Tracing;
using Microsoft.Extensions.AI;

namespace DotCraft.Agents;

internal sealed class GoogleInteractionsChatClient : IChatClient
{
    internal const int MaxContinuationHops = 32;
    internal const int MaxStreamReconnectsWithoutProgress = 3;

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
        var accumulatedContents = new List<AIContent>();
        UsageDetails? accumulatedUsage = null;
        string? sentToken = null;
        var hopIndex = 0;

        while (true)
        {
            if (sentToken is not null)
                payload["continuation_token"] = sentToken;

            using var response = await SendRequestAsync(payload, modelId, acceptEventStream: false, cancellationToken).ConfigureAwait(false);
            await using var contentStream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
            using var document = await JsonDocument.ParseAsync(contentStream, cancellationToken: cancellationToken).ConfigureAwait(false);
            var hopResult = GoogleInteractionsSseReader.ParseInteractionResponse(
                document.RootElement, modelId, hopIndex, out var diagnostic);
            RecordProviderResponse(diagnostic);

            foreach (var message in hopResult.Messages)
                accumulatedContents.AddRange(message.Contents);
            accumulatedUsage = GoogleInteractionsSseReader.MergeUsage(accumulatedUsage, hopResult.Usage);

            if (string.Equals(diagnostic.Status, "requires_continuation", StringComparison.Ordinal))
            {
                var nextToken = diagnostic.ContinuationToken;
                if (string.IsNullOrEmpty(nextToken)
                    || string.Equals(nextToken, sentToken, StringComparison.Ordinal)
                    || hopIndex + 1 >= MaxContinuationHops)
                {
                    var errorMessage = hopIndex + 1 >= MaxContinuationHops
                        ? "Google Interaction exceeded maximum automatic continuation hops."
                        : "Google Interaction ended with terminal status 'requires_continuation'.";
                    RecordProviderError(new GoogleInteractionErrorDiagnostic(
                        ErrorCode: "requires_continuation",
                        Message: errorMessage,
                        ContentType: "InteractionTerminalStatus",
                        ResponseId: diagnostic.ResponseId,
                        ModelId: diagnostic.ModelId));
                    throw new GoogleInteractionsApiException(
                        errorMessage,
                        providerErrorCode: "requires_continuation",
                        responseBody: document.RootElement.GetRawText());
                }

                sentToken = nextToken;
                hopIndex++;
                continue;
            }

            if (diagnostic.Status is not ("completed" or "requires_action" or "incomplete"))
            {
                var errorMessage = $"Google Interaction ended with terminal status '{diagnostic.Status}'.";
                RecordProviderError(new GoogleInteractionErrorDiagnostic(
                    ErrorCode: diagnostic.Status,
                    Message: errorMessage,
                    ContentType: "InteractionTerminalStatus",
                    ResponseId: diagnostic.ResponseId,
                    ModelId: diagnostic.ModelId));
                throw new GoogleInteractionsApiException(
                    errorMessage,
                    providerErrorCode: diagnostic.Status,
                    responseBody: document.RootElement.GetRawText());
            }

            return new ChatResponse(new ChatMessage(ChatRole.Assistant, accumulatedContents))
            {
                ResponseId = hopResult.ResponseId,
                ModelId = hopResult.ModelId,
                FinishReason = hopResult.FinishReason,
                Usage = accumulatedUsage
            };
        }
    }

    public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        var modelId = ResolveModelId(options);
        var payload = GoogleInteractionsRequestMapper.BuildRequest(
            modelId, messages, options, _runtime, _authStrategy, stream: true);
        UsageDetails? accumulatedUsage = null;
        string? nextToken = null;
        var hopIndex = 0;
        var nextToolCallIndex = 0;
        var noProgressReconnects = 0;

        while (true)
        {
            if (nextToken is not null)
                payload["continuation_token"] = nextToken;

            var hopState = new GoogleInteractionStreamHopState(hopIndex, nextToolCallIndex, nextToken);
            Exception? hopError = null;
            HttpResponseMessage? response = null;
            Stream? contentStream = null;
            IAsyncEnumerator<ChatResponseUpdate>? enumerator = null;

            try
            {
                try
                {
                    response = await SendRequestAsync(payload, modelId, acceptEventStream: true, cancellationToken).ConfigureAwait(false);
                    contentStream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
                    enumerator = GoogleInteractionsSseReader.ReadStreamingAsync(
                            contentStream,
                            modelId,
                            cancellationToken,
                            RecordProviderResponse,
                            RecordProviderError,
                            accumulatedUsage,
                            hopState)
                        .GetAsyncEnumerator(cancellationToken);
                }
                catch (Exception ex)
                {
                    hopError = ex;
                }

                if (hopError is null && enumerator is not null)
                {
                    while (true)
                    {
                        ChatResponseUpdate? current = null;
                        bool moved;
                        try
                        {
                            moved = await enumerator.MoveNextAsync().ConfigureAwait(false);
                            if (moved)
                                current = enumerator.Current;
                        }
                        catch (Exception ex)
                        {
                            hopError = ex;
                            break;
                        }

                        if (!moved)
                            break;

                        yield return current!;
                    }
                }
            }
            finally
            {
                if (enumerator is not null)
                    await enumerator.DisposeAsync().ConfigureAwait(false);
                if (contentStream is not null)
                    await contentStream.DisposeAsync().ConfigureAwait(false);
                response?.Dispose();
            }

            nextToolCallIndex = hopState.NextToolCallIndex;

            if (hopError is null)
            {
                if (!hopState.RequiresContinuation)
                    yield break;

                if (hopIndex + 1 >= MaxContinuationHops)
                {
                    const string errorMessage = "Google Interaction exceeded maximum automatic continuation hops.";
                    RecordProviderError(new GoogleInteractionErrorDiagnostic(
                        ErrorCode: "requires_continuation",
                        Message: errorMessage,
                        ContentType: "InteractionTerminalStatus",
                        ResponseId: null,
                        ModelId: modelId));
                    throw new GoogleInteractionsApiException(errorMessage, providerErrorCode: "requires_continuation");
                }

                accumulatedUsage = GoogleInteractionsSseReader.MergeUsage(accumulatedUsage, hopState.HopUsage);
                nextToken = hopState.ContinuationToken;
                noProgressReconnects = 0;
                hopIndex++;
                continue;
            }

            if (CanResumeAfterTransportError(hopError, hopState, cancellationToken))
            {
                if (string.Equals(hopState.ContinuationToken, hopState.StartToken, StringComparison.Ordinal))
                {
                    noProgressReconnects++;
                    if (noProgressReconnects > MaxStreamReconnectsWithoutProgress)
                        ExceptionDispatchInfo.Capture(hopError).Throw();
                }
                else
                {
                    noProgressReconnects = 0;
                }

                nextToken = hopState.ContinuationToken;
                hopIndex++;
                continue;
            }

            ExceptionDispatchInfo.Capture(hopError).Throw();
        }
    }

    private static bool CanResumeAfterTransportError(
        Exception error,
        GoogleInteractionStreamHopState hopState,
        CancellationToken cancellationToken)
    {
        if (cancellationToken.IsCancellationRequested
            || hopState.ContentSinceCheckpoint
            || string.IsNullOrEmpty(hopState.ContinuationToken)
            || hopState.TerminalStatus is not (null or "in_progress" or "requires_continuation"))
        {
            return false;
        }

        return error is IOException or HttpRequestException or SocketException;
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
        string modelId,
        bool acceptEventStream,
        CancellationToken cancellationToken)
    {
        var uri = GoogleInteractionsEndpoint.BuildOperationUri(_endpointBase, _authStrategy.InteractionsOperation);
        using var request = new HttpRequestMessage(HttpMethod.Post, uri)
        {
            Content = new PooledUtf8JsonHttpContent(payload)
        };
        if (acceptEventStream)
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        else
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        await _authStrategy.ApplyAsync(request, cancellationToken).ConfigureAwait(false);
        if (!string.IsNullOrWhiteSpace(_authStrategy.ApiRevision)
            && !request.Headers.Contains(IGoogleInteractionsAuthStrategy.ApiRevisionHeader))
        {
            request.Headers.TryAddWithoutValidation(
                IGoogleInteractionsAuthStrategy.ApiRevisionHeader,
                _authStrategy.ApiRevision);
        }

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
        var errorCode = parsed.Reason ?? parsed.Status ?? $"HTTP {(int)statusCode}";
        RecordProviderError(new GoogleInteractionErrorDiagnostic(
            ErrorCode: errorCode,
            Message: parsed.Message,
            ContentType: "HttpErrorResponse",
            ResponseId: null,
            ModelId: modelId));
        throw new GoogleInteractionsApiException(
            parsed.Message,
            statusCode: statusCode,
            providerErrorCode: parsed.Reason ?? parsed.Status,
            responseBody: body,
            retryAfter: retryAfter);
    }

    private static void RecordProviderResponse(GoogleInteractionResponseDiagnostic diagnostic)
    {
        var context = ProviderRequestContextScope.Current;
        var diagnostics = context?.Diagnostics;
        var sessionKey = context?.CurrentIdentity.CurrentThreadId;
        if (diagnostics is null || string.IsNullOrWhiteSpace(sessionKey))
            return;

        diagnostics.Record(new ModelRuntimeDiagnostic(
            "provider.response",
            new Dictionary<string, object?>
            {
                ["sessionKey"] = sessionKey,
                ["providerProtocol"] = ModelProviderProtocols.GoogleInteractions,
                ["eventType"] = diagnostic.EventType,
                ["responseId"] = diagnostic.ResponseId,
                ["modelId"] = diagnostic.ModelId,
                ["status"] = diagnostic.Status,
                ["incompleteReason"] = diagnostic.IncompleteReason,
                ["rawFinishReason"] = diagnostic.Status,
                ["usagePresent"] = diagnostic.UsagePresent,
                ["requestIndex"] = PromptCacheRequestShapeTraceScope.RequestIndex,
                ["outputTypes"] = diagnostic.OutputTypes,
                ["outputTextLength"] = diagnostic.OutputTextLength,
                ["metadataExtractionFailed"] = false
            }));
    }

    private static void RecordProviderError(GoogleInteractionErrorDiagnostic diagnostic)
    {
        var context = ProviderRequestContextScope.Current;
        var diagnostics = context?.Diagnostics;
        var sessionKey = context?.CurrentIdentity.CurrentThreadId;
        if (diagnostics is null || string.IsNullOrWhiteSpace(sessionKey))
            return;

        diagnostics.Record(new ModelRuntimeDiagnostic(
            "provider.error",
            new Dictionary<string, object?>
            {
                ["sessionKey"] = sessionKey,
                ["errorCode"] = diagnostic.ErrorCode,
                ["message"] = diagnostic.Message,
                ["contentType"] = diagnostic.ContentType,
                ["requestIndex"] = PromptCacheRequestShapeTraceScope.RequestIndex,
                ["responseId"] = diagnostic.ResponseId,
                ["modelId"] = diagnostic.ModelId
            }));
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

    private sealed class PooledUtf8JsonHttpContent : HttpContent
    {
        private byte[]? _buffer;
        private readonly int _length;

        public PooledUtf8JsonHttpContent(System.Text.Json.Nodes.JsonNode payload)
        {
            var writerBuffer = new PooledBufferWriter();
            try
            {
                using (var jsonWriter = new Utf8JsonWriter(writerBuffer))
                    payload.WriteTo(jsonWriter);
                (_buffer, _length) = writerBuffer.Detach();
            }
            catch
            {
                writerBuffer.Dispose();
                throw;
            }
            Headers.ContentType = new MediaTypeHeaderValue("application/json") { CharSet = "utf-8" };
        }

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) =>
            SerializeToStreamAsync(stream, context, CancellationToken.None);

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context, CancellationToken cancellationToken)
        {
            var buffer = _buffer ?? throw new ObjectDisposedException(nameof(PooledUtf8JsonHttpContent));
            return stream.WriteAsync(buffer.AsMemory(0, _length), cancellationToken).AsTask();
        }

        protected override bool TryComputeLength(out long length)
        {
            length = _length;
            return true;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                var buffer = Interlocked.Exchange(ref _buffer, null);
                if (buffer is not null)
                    ArrayPool<byte>.Shared.Return(buffer);
            }
            base.Dispose(disposing);
        }

        private sealed class PooledBufferWriter : IBufferWriter<byte>, IDisposable
        {
            private byte[]? _buffer = ArrayPool<byte>.Shared.Rent(16 * 1024);
            private int _written;

            public void Advance(int count) => _written += count;

            public Memory<byte> GetMemory(int sizeHint = 0)
            {
                EnsureCapacity(sizeHint);
                return _buffer.AsMemory(_written);
            }

            public Span<byte> GetSpan(int sizeHint = 0)
            {
                EnsureCapacity(sizeHint);
                return _buffer.AsSpan(_written);
            }

            public (byte[] Buffer, int Length) Detach()
            {
                var buffer = _buffer!;
                _buffer = null;
                return (buffer, _written);
            }

            public void Dispose()
            {
                var buffer = Interlocked.Exchange(ref _buffer, null);
                if (buffer is not null)
                    ArrayPool<byte>.Shared.Return(buffer);
            }

            private void EnsureCapacity(int sizeHint)
            {
                var required = Math.Max(sizeHint, 1);
                if (_buffer!.Length - _written >= required)
                    return;
                var nextSize = Math.Max(_buffer.Length * 2, _written + required);
                var next = ArrayPool<byte>.Shared.Rent(nextSize);
                Buffer.BlockCopy(_buffer, 0, next, 0, _written);
                ArrayPool<byte>.Shared.Return(_buffer);
                _buffer = next;
            }
        }
    }
}
