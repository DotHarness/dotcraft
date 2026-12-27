using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace DotCraft.Agents.Remote;

public sealed class RemoteProviderTransport : IProviderHttpTransport, IDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly Lock _connectionGate = new();
    private volatile ModelServiceConnection? _connection;
    private readonly HttpClient _service;
    private readonly bool _ownsClient;
    private readonly ConcurrentDictionary<(string, Uri), HttpClient> _clients = new();

    public RemoteProviderTransport(ModelServiceConnection? connection = null, HttpClient? client = null)
    {
        Connect(connection);
        _ownsClient = client is null;
        _service = client ?? new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = false })
        {
            Timeout = Timeout.InfiniteTimeSpan
        };
    }

    public bool RemoteOnly => true;

    /// <summary>Supplies the connection to repeat a refused request with, or null when the credential has not changed.</summary>
    public Func<ModelServiceConnection?>? RefreshCredential { get; set; }

    public void Connect(ModelServiceConnection? connection)
    {
        var normalized = Normalize(connection);
        lock (_connectionGate)
            _connection = normalized;
    }

    private static ModelServiceConnection? Normalize(ModelServiceConnection? connection)
    {
        if (connection is null)
            return null;
        if (!connection.Endpoint.IsAbsoluteUri)
            throw new ArgumentException("The model service endpoint must be absolute.", nameof(connection));
        ArgumentException.ThrowIfNullOrWhiteSpace(connection.Token);
        return connection with { Endpoint = new Uri(connection.Endpoint.AbsoluteUri.TrimEnd('/') + "/") };
    }

    public HttpClient CreateClient(string providerId, Uri providerEndpoint) =>
        _clients.GetOrAdd((providerId, providerEndpoint), key =>
            new HttpClient(new ForwardingHandler(this, key.Item1, key.Item2))
            {
                Timeout = Timeout.InfiniteTimeSpan
            });

    public async Task<ModelServiceCatalog> GetCatalogAsync(CancellationToken cancellationToken = default)
    {
        using var response = await SendAsync(
            connection => CreateRequest(connection, HttpMethod.Get, "providers"),
            HttpCompletionOption.ResponseContentRead, cancellationToken).ConfigureAwait(false);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<ModelServiceCatalog>(Json, cancellationToken).ConfigureAwait(false)
            is { Providers: not null } catalog
            ? catalog
            : throw new InvalidDataException("The model service returned no provider catalog.");
    }

    private static HttpRequestMessage CreateRequest(ModelServiceConnection connection, HttpMethod method, string path)
    {
        var request = new HttpRequestMessage(method, new Uri(connection.Endpoint, path));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", connection.Token);
        return request;
    }

    private async Task<HttpResponseMessage> SendAsync(
        Func<ModelServiceConnection, HttpRequestMessage> createRequest,
        HttpCompletionOption completion, CancellationToken cancellationToken)
    {
        var connection = _connection ?? throw new InvalidOperationException("No model service is connected.");
        for (var refreshed = false; ; refreshed = true)
        {
            using var request = createRequest(connection);
            try
            {
                var response = await _service.SendAsync(request, completion, cancellationToken).ConfigureAwait(false);
                try
                {
                    await CheckServiceErrorAsync(response, cancellationToken).ConfigureAwait(false);
                    return response;
                }
                catch (ModelServiceException ex) when (!refreshed && ex.Code == ModelServiceErrorCodes.ClientUnauthorized
                    && ReplaceCredential(connection) is { } replaced)
                {
                    response.Dispose();
                    connection = replaced;
                }
                catch
                {
                    response.Dispose();
                    throw;
                }
            }
            finally
            {
                request.Content = null;
            }
        }
    }

    private ModelServiceConnection? ReplaceCredential(ModelServiceConnection refused)
    {
        lock (_connectionGate)
        {
            if (ReferenceEquals(_connection, refused))
            {
                if (Normalize(RefreshCredential?.Invoke()) is not { } stored)
                    return null;
                _connection = stored;
            }

            return _connection is { } current
                && current.Endpoint == refused.Endpoint && current.Id == refused.Id && current.Token != refused.Token
                    ? current : null;
        }
    }

    private static string ServiceProviderId(ModelServiceConnection connection, string providerId)
    {
        if (string.IsNullOrWhiteSpace(connection.Id))
            return providerId;
        var prefix = ModelServiceProtocol.RuntimeProviderId(connection.Id, string.Empty);
        return providerId.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
            ? providerId[prefix.Length..]
            : throw new InvalidOperationException($"The connected model service does not supply provider '{providerId}'.");
    }

    private async Task<HttpResponseMessage> SendAsync(
        string providerId, Uri endpoint, HttpRequestMessage original, CancellationToken cancellationToken)
    {
        var target = original.RequestUri ?? throw new InvalidOperationException("A provider request requires a URI.");
        var baseUri = new Uri(endpoint.AbsoluteUri.TrimEnd('/') + "/");
        if (!baseUri.IsBaseOf(target))
            throw new InvalidOperationException("The provider request is outside its configured endpoint.");
        var relative = baseUri.MakeRelativeUri(target).OriginalString;
        var context = new ModelServiceRequestContext(
            ProviderPipelineOptionsScope.Current?.Runtime.Model ?? string.Empty,
            ProviderRequestContextScope.Current?.CurrentIdentity,
            relative.Split('?')[0],
            ProviderRequestServiceTierScope.Current);
        var contextHeader = Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(context, Json));
        if (original.Content is { } content && RefreshCredential is not null)
            await content.LoadIntoBufferAsync(cancellationToken).ConfigureAwait(false);
        return await SendAsync(connection =>
        {
            var request = CreateRequest(connection, original.Method,
                $"providers/{Uri.EscapeDataString(ServiceProviderId(connection, providerId))}/http/{relative}");
            foreach (var header in original.Headers)
                if (ModelServiceProtocol.IsRequestHeader(header.Key))
                    request.Headers.TryAddWithoutValidation(header.Key, header.Value);
            request.Headers.TryAddWithoutValidation(ModelServiceProtocol.ContextHeader, contextHeader);
            request.Content = original.Content;
            return request;
        }, HttpCompletionOption.ResponseHeadersRead, cancellationToken).ConfigureAwait(false);
    }

    private static async Task CheckServiceErrorAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        if (!response.Headers.TryGetValues(ModelServiceProtocol.ErrorHeader, out var codes))
            return;
        var error = await response.Content.ReadFromJsonAsync<ModelServiceError>(Json, cancellationToken).ConfigureAwait(false);
        throw new ModelServiceException(codes.First(), error?.Message ?? "The model service rejected this request.",
            (int)response.StatusCode);
    }

    public void Dispose()
    {
        foreach (var client in _clients.Values)
            client.Dispose();
        if (_ownsClient)
            _service.Dispose();
    }

    private sealed class ForwardingHandler(RemoteProviderTransport owner, string providerId, Uri endpoint)
        : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            owner.SendAsync(providerId, endpoint, request, cancellationToken);
    }
}
