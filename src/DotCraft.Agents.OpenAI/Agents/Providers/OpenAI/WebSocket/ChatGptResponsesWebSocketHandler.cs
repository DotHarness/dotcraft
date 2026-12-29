using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using DotCraft.Auth.OpenAI;
using Microsoft.Extensions.Logging;

namespace DotCraft.Agents;

/// <summary>Presents a Responses WebSocket exchange to the HTTP pipeline as an SSE response.</summary>
internal sealed class ChatGptResponsesWebSocketHandler : DelegatingHandler
{
    internal const string TransportEnvironmentVariable = "DOTCRAFT_CHATGPT_OAUTH_TRANSPORT";
    internal const string OpenAIBetaHeader = "OpenAI-Beta";
    internal const string WebSocketsBetaValue = "responses_websockets=2026-02-06";
    internal const string MaxMessageBytesHeader = "x-codex-websocket-max-message-bytes";
    internal const string DiagnosticName = "openai.responses.websocket";
    internal static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(15);

    private static readonly HashSet<string> ExcludedHandshakeHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Accept",
        "Accept-Encoding",
        "Connection",
        "Expect",
        "Host",
        "TE",
        "Transfer-Encoding",
        "Upgrade",
        OpenAIBetaHeader,
        OpenAIAuthConstants.TurnStateHeader,
        OpenAIResponsesLiteHeadersPipelinePolicy.ResponsesLiteHeader
    };

    private static readonly string[] ConnectionIdentityHeaders =
    [
        "Authorization",
        OpenAIAuthConstants.AccountIdHeader,
        OpenAIAuthConstants.ThreadIdHeader,
        OpenAIAuthConstants.ClientRequestIdHeader,
        OpenAIAuthConstants.SubAgentHeader,
        OpenAIAuthConstants.ParentThreadIdHeader
    ];

    private readonly ChatGptResponsesWebSocketPool _pool;
    private readonly IChatGptResponsesWebSocketConnector _connector;
    private readonly ILogger? _logger;
    private readonly bool _requiresServiceRoute;

    public ChatGptResponsesWebSocketHandler(
        HttpMessageHandler innerHandler,
        ChatGptResponsesWebSocketPool pool,
        IChatGptResponsesWebSocketConnector? connector = null,
        ILogger? logger = null)
        : base(innerHandler)
    {
        _pool = pool;
        _connector = connector ?? ClientChatGptResponsesWebSocketConnector.Instance;
        _logger = logger;
    }

    internal ChatGptResponsesWebSocketHandler(ChatGptResponsesWebSocketPool pool, IChatGptResponsesWebSocketConnector connector)
    {
        _pool = pool;
        _connector = connector;
        _requiresServiceRoute = true;
    }

    internal static bool IsEnabledByEnvironment() =>
        !string.Equals(
            Environment.GetEnvironmentVariable(TransportEnvironmentVariable)?.Trim(),
            "http",
            StringComparison.OrdinalIgnoreCase);

    protected override async Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        request.Options.TryGetValue(OpenAIResponsesWebSocketTransport.RouteKey, out var route);
        if ((_requiresServiceRoute && route is null) || !IsResponsesPost(request))
            return await base.SendAsync(request, cancellationToken).ConfigureAwait(false);

        var diagnostics = new ChatGptResponsesTransportDiagnostics();
        Task<HttpResponseMessage> SendHttpAsync(string? reason = null, bool fallback = false)
        {
            if (!cancellationToken.IsCancellationRequested)
                diagnostics.StartHttp(reason, fallback);
            return base.SendAsync(request, cancellationToken);
        }

        if ((route?.Subscription ?? true) && !IsEnabledByEnvironment())
            return await SendHttpAsync("forced_http").ConfigureAwait(false);

        var sessionKey = route?.SessionKey ?? ReadHeader(request, OpenAIAuthConstants.SessionIdHeader) ?? string.Empty;
        if (diagnostics.Attempt is { UsesFallbackTransport: true } attempt)
            return attempt.IsFirstFallbackAttempt
                ? await SendHttpAsync("retries_exhausted", fallback: true).ConfigureAwait(false)
                : await SendHttpAsync().ConfigureAwait(false);
        if (_pool.ActiveFallbackReason(sessionKey) is { } reason)
            return await SendHttpAsync(reason).ConfigureAwait(false);

        ResponsesRequestBody? body;
        if (route is not null)
            body = await OpenAIResponsesWebSocketTransport.ReadBodyAsync(request.Content!, cancellationToken).ConfigureAwait(false);
        else
        {
            if (!request.Options.TryGetValue(ChatGptResponsesPipelineTransport.BodyKey, out var json))
                json = await request.Content!.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false);
            body = ResponsesRequestBody.Parse(json);
        }
        if (body is not { IsStreaming: true })
            return await SendHttpAsync("non_streaming").ConfigureAwait(false);

        var exchange = new WebSocketRequest(this, request, body, sessionKey, diagnostics, route);
        diagnostics.StartWebSocket();
        try
        {
            return await exchange.SendAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (FallbackToHttpException fallback)
        {
            if (fallback.RetryAt - _pool.Now is { } wait && wait > TimeSpan.Zero)
                await Task.Delay(wait, cancellationToken).ConfigureAwait(false);
            return await SendHttpAsync(fallback.Reason, fallback: true).ConfigureAwait(false);
        }
    }

    internal static Uri ToWebSocketUri(Uri uri)
    {
        var builder = new UriBuilder(uri)
        {
            Scheme = uri.Scheme switch
            {
                "https" => "wss",
                "http" => "ws",
                _ => uri.Scheme
            }
        };
        if (builder.Uri.IsDefaultPort)
            builder.Port = -1;
        return builder.Uri;
    }

    private static List<KeyValuePair<string, string>> BuildHandshakeHeaders(HttpRequestMessage request, bool subscription)
    {
        var headers = new List<KeyValuePair<string, string>>();
        foreach (var (name, values) in request.Headers.NonValidated)
        {
            var userAgent = name.Equals("User-Agent", StringComparison.OrdinalIgnoreCase);
            if (subscription ? ExcludedHandshakeHeaders.Contains(name)
                : !userAgent && !name.Equals("Authorization", StringComparison.OrdinalIgnoreCase))
                continue;
            headers.Add(new(name, string.Join(userAgent ? " " : ", ", values)));
        }

        if (subscription)
            headers.Add(new(OpenAIBetaHeader, WebSocketsBetaValue));
        return headers;
    }

    private static bool IsResponsesPost(HttpRequestMessage request) =>
        request.Method == HttpMethod.Post
        && request.RequestUri is { } uri
        && OpenAIResponsesLitePipelinePath.IsStreamingResponses(uri)
        && request.Content is not null;

    private static string? ReadHeader(HttpRequestMessage request, string name) =>
        request.Headers.NonValidated.TryGetValues(name, out var values)
            ? NormalizeOptional(string.Join(", ", values))
            : null;

    private static string? NormalizeOptional(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string ConnectionIdentity(Uri uri, HttpRequestMessage request)
    {
        var identity = new StringBuilder(uri.AbsoluteUri);
        foreach (var header in ConnectionIdentityHeaders)
            identity.Append('\n').Append(ReadHeader(request, header));
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(identity.ToString())));
    }

    private static bool IsRetryableStatus(int status, bool sampling) =>
        status == 408 || status >= 500 || (sampling && status == 429);

    private static Action<string>? CreateTurnStateSink(OpenAIResponsesWebSocketTransport.Route? route)
    {
        var state = route is null ? ProviderRequestContextScope.Current?.ConversationState : route.State;
        if (state is not null)
            return value => state.TryCaptureContinuationState(value);
        if (route is null && OpenAIResponsesCodexRuntimeScope.Current is { } context)
            return value => context.TryCaptureTurnState(value);
        return null;
    }

    private static DateTimeOffset? ReadRetryAfter(IReadOnlyDictionary<string, string>? headers, DateTimeOffset now)
    {
        if (headers is null || !headers.TryGetValue("retry-after", out var value))
            return null;
        if (double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds) && seconds >= 0)
            return now + TimeSpan.FromSeconds(seconds);
        return DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var date)
            ? date
            : null;
    }

    private bool ActivateCooldown(string sessionKey, string reason, IReadOnlyDictionary<string, string>? headers = null)
    {
        var now = _pool.Now;
        var until = now + ChatGptResponsesWebSocketPool.FallbackCooldown;
        if (ReadRetryAfter(headers, now) is { } retryAfter && retryAfter > until)
            until = retryAfter;
        if (!_pool.ActivateFallback(sessionKey, until))
            return false;
        _logger?.LogWarning("Falling back from Responses WebSocket to HTTP ({Reason}).", reason);
        return true;
    }

    private void ActivateSessionFallback(string sessionKey, string reason)
    {
        if (_pool.ActivateFallback(sessionKey, _requiresServiceRoute ? _pool.Now + ChatGptResponsesWebSocketPool.IdleLimit : null))
            _logger?.LogWarning("Responses WebSocket is unavailable; using HTTP for this session ({Reason}).", reason);
    }

    private sealed class WebSocketRequest(
        ChatGptResponsesWebSocketHandler owner,
        HttpRequestMessage request,
        ResponsesRequestBody body,
        string sessionKey,
        ChatGptResponsesTransportDiagnostics diagnostics,
        OpenAIResponsesWebSocketTransport.Route? route)
    {
        private readonly bool _subscription = route?.Subscription ?? true;
        private readonly Uri _uri = ToWebSocketUri(request.RequestUri!);
        private readonly string? _turnState = ReadHeader(request, OpenAIAuthConstants.TurnStateHeader);
        private readonly bool _responsesLite = string.Equals(
            ReadHeader(request, OpenAIResponsesLiteHeadersPipelinePolicy.ResponsesLiteHeader),
            "true",
            StringComparison.OrdinalIgnoreCase);
        private readonly Action<string>? _turnStateSink = CreateTurnStateSink(route);

        public async Task<HttpResponseMessage> SendAsync(CancellationToken cancellationToken)
        {
            var routeKey = ChatGptResponsesWebSocketPool.RouteKey(sessionKey, ConnectionIdentity(_uri, request));
            for (var attempt = 0; ; attempt++)
            {
                var canReconnect = attempt == 0;
                var connection = owner._pool.TryCheckout(routeKey);
                var reused = connection is not null;
                if (connection is null)
                {
                    var opened = await ConnectAsync(cancellationToken).ConfigureAwait(false);
                    if (opened.Response is { } rejected)
                        return rejected;
                    connection = opened.Connection!;
                }

                var frame = ChatGptResponsesWebSocketRequest.Build(
                    body,
                    connection.Continuation,
                    _turnState,
                    _responsesLite,
                    owner._pool.Now.ToUnixTimeMilliseconds(),
                    _subscription);
                if (connection.MaxMessageBytes is { } maxBytes && frame.Utf8.Length > maxBytes)
                {
                    owner._pool.Return(routeKey, connection);
                    owner.ActivateCooldown(sessionKey, "message_too_large");
                    throw new FallbackToHttpException("message_too_large");
                }

                connection.Continuation = null;
                var exchange = new ChatGptResponsesWebSocketExchange(
                    owner._pool,
                    routeKey,
                    connection,
                    frame.Continuation,
                    _turnStateSink,
                    diagnostics.Attempt is null ? () => owner.ActivateCooldown(sessionKey, "retries_exhausted") : null,
                    _subscription);
                ChatGptResponsesWebSocketEvent first;
                try
                {
                    try
                    {
                        await connection.SendTextAsync(frame.Utf8, cancellationToken).ConfigureAwait(false);
                    }
                    catch
                    {
                        diagnostics.Record("failed", frame, reused);
                        throw;
                    }

                    diagnostics.Record("succeeded", frame, reused);
                    first = await exchange.NextAsync(cancellationToken).ConfigureAwait(false);
                }
                catch (Exception ex) when (ex is IOException or WebSocketException && !cancellationToken.IsCancellationRequested)
                {
                    exchange.Abort(streamFailure: false);
                    if (reused && canReconnect && !exchange.ReceivedText)
                        continue;
                    throw TransportFailure(ex);
                }
                catch
                {
                    exchange.Abandon();
                    throw;
                }

                switch (first.Kind)
                {
                    case ChatGptResponsesWebSocketEventKind.Forward:
                        return CreateStreamingResponse(exchange, first);
                    case ChatGptResponsesWebSocketEventKind.WrappedError:
                        exchange.Abort(streamFailure: false);
                        var errorEvent = first.ErrorEvent!;
                        if (errorEvent.RequiresReconnect && canReconnect)
                            continue;
                        if (errorEvent.HttpStatus is not { } status || errorEvent.RequiresReconnect)
                        {
                            var reason = errorEvent.Error?.Message ?? errorEvent.Error?.Code?.Value;
                            throw TransportFailure(new IOException($"Responses WebSocket error: {reason}."));
                        }
                        if (IsRetryableStatus(status, diagnostics.Attempt != null))
                            OfferFallback(first.Headers);

                        return CreateErrorResponse(status, first.Headers, errorEvent.ToHttpErrorBody());
                    case ChatGptResponsesWebSocketEventKind.Closed:
                        exchange.Abort(streamFailure: false);
                        if (first.CloseStatus == WebSocketCloseStatus.MessageTooBig && !exchange.ReceivedText)
                        {
                            owner.ActivateCooldown(sessionKey, "message_too_large");
                            throw new FallbackToHttpException("message_too_large");
                        }

                        if (reused && canReconnect && !exchange.ReceivedText)
                            continue;
                        throw TransportFailure(new IOException("Responses WebSocket closed before response.completed."));
                    default:
                        exchange.Abort(streamFailure: false);
                        throw TransportFailure(new IOException("Responses WebSocket sent an unexpected binary frame."));
                }
            }
        }

        private async Task<(ChatGptResponsesWebSocketConnection? Connection, HttpResponseMessage? Response)> ConnectAsync(
            CancellationToken cancellationToken)
        {
            ChatGptResponsesWebSocketHandshake handshake;
            using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
            {
                timeout.CancelAfter(ConnectTimeout);
                try
                {
                    // The socket outlives the request, so it must not hold the request's ambient context.
                    Task<ChatGptResponsesWebSocketHandshake> connecting;
                    using (ExecutionContext.SuppressFlow())
                        connecting = owner._connector.ConnectAsync(_uri, BuildHandshakeHeaders(request, _subscription), null, timeout.Token);
                    handshake = await connecting.ConfigureAwait(false);
                }
                catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
                {
                    throw TransportFailure(new TimeoutException("Responses WebSocket connect timed out.", ex));
                }
                catch (Exception ex) when (ex is WebSocketException or HttpRequestException or IOException
                                           && !cancellationToken.IsCancellationRequested)
                {
                    throw TransportFailure(ex);
                }
            }

            diagnostics.RecordHandshake(handshake);
            if (handshake.Succeeded)
            {
                long? maxBytes = handshake.ResponseHeaders.TryGetValue(MaxMessageBytesHeader, out var max)
                                 && long.TryParse(max, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed)
                    ? parsed
                    : null;
                return (new ChatGptResponsesWebSocketConnection(handshake.Socket!, maxBytes, owner._pool.Now), null);
            }

            if (handshake.StatusCode is (int)HttpStatusCode.UpgradeRequired or < 400)
            {
                owner.ActivateSessionFallback(sessionKey, "upgrade_required");
                throw new FallbackToHttpException("upgrade_required");
            }

            if (IsRetryableStatus(handshake.StatusCode, diagnostics.Attempt != null))
                OfferFallback(handshake.ResponseHeaders);

            return (null, CreateErrorResponse(handshake.StatusCode, handshake.ResponseHeaders, body: null));
        }

        private Exception TransportFailure(Exception failure)
        {
            OfferFallback(headers: null);
            return failure is IOException or HttpRequestException
                ? failure
                : new HttpRequestException(HttpRequestError.ConnectionError, failure.Message, failure);
        }

        // A request outside the stream retry layer has no retry, so it moves to HTTP now.
        private void OfferFallback(IReadOnlyDictionary<string, string>? headers)
        {
            if (diagnostics.Attempt is { } attempt)
            {
                attempt.SwitchToFallbackTransport = () => owner.ActivateCooldown(sessionKey, "retries_exhausted", headers);
                return;
            }

            owner.ActivateCooldown(sessionKey, "retries_exhausted", headers);
            throw new FallbackToHttpException("retries_exhausted", ReadRetryAfter(headers, owner._pool.Now));
        }

        private HttpResponseMessage CreateStreamingResponse(
            ChatGptResponsesWebSocketExchange exchange,
            ChatGptResponsesWebSocketEvent first)
        {
            if (diagnostics.Attempt is not null)
                OfferFallback(first.Headers);
            var content = new StreamContent(new ChatGptResponsesWebSocketResponseStream(exchange, first));
            content.Headers.ContentType = new MediaTypeHeaderValue("text/event-stream");
            var response = new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = content,
                RequestMessage = request
            };
            if (route?.State?.ContinuationState is { } state)
                response.Headers.TryAddWithoutValidation(OpenAIAuthConstants.TurnStateHeader, state);
            return response;
        }

        private HttpResponseMessage CreateErrorResponse(
            int status,
            IReadOnlyDictionary<string, string>? headers,
            byte[]? body)
        {
            var response = new HttpResponseMessage((HttpStatusCode)status)
            {
                Content = new ByteArrayContent(body ?? []),
                RequestMessage = request
            };
            response.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
            foreach (var (name, value) in headers ?? new Dictionary<string, string>())
            {
                if (!response.Headers.TryAddWithoutValidation(name, value))
                    response.Content.Headers.TryAddWithoutValidation(name, value);
            }

            return response;
        }
    }

    private sealed class FallbackToHttpException(string reason, DateTimeOffset? retryAt = null) : Exception
    {
        public string Reason { get; } = reason;
        public DateTimeOffset? RetryAt { get; } = retryAt;
    }
}
