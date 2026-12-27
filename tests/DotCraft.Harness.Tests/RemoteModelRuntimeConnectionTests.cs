using System.Net;
using System.Text;
using DotCraft.Agents;
using DotCraft.Agents.Remote;
using DotCraft.Configuration;
using DotCraft.Harness;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace DotCraft.Tests.Harness;

public sealed class RemoteModelRuntimeConnectionTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("deepseek")]
    public void RemoteCatalogPreservesOptionalSearchSupportWithoutUpstreamCredentials(string? backend)
    {
        var config = new AppConfig { ModelService = new() { Endpoint = "https://service.test", Token = "caller" } };
        RemoteModelConfiguration.Apply(config, new ModelServiceCatalog("caller", [
            new RemoteModelProvider("account", "Account", "anthropic-messages", "https://api.deepseek.com/anthropic",
                "apiKey", false, false, new ProviderAuthenticationStatus(true), WebSearchBackend: backend)
        ]));
        var runtime = ModelProviderResolver.ResolveProvider(config, "account");
        Assert.Equal(backend, runtime.WebSearchBackend);
        Assert.True(runtime.IsRemote);
        Assert.Empty(runtime.ApiKey);
    }

    [Theory]
    [InlineData(null, true)]
    [InlineData(false, false)]
    public void ServiceManagedNativeProviderBlocksOnlyReportedAuthenticationFailure(bool? authenticated, bool usable)
    {
        const string providerId = "remote-provider";
        var config = new AppConfig { ModelService = new() { Endpoint = "https://service.test", Token = "caller" } };
        RemoteModelConfiguration.Apply(config, new ModelServiceCatalog("caller", [
            new RemoteModelProvider(providerId, "Remote provider", ModelProviderProtocols.OpenAIResponses,
                "https://provider.invalid/v1", ModelProviderAuthMethods.ApiKey, false, false,
                authenticated is { } reported ? new ProviderAuthenticationStatus(reported) : null)
        ]));

        Assert.Equal(usable, ModelProviderResolver.IsProviderUsable(config, providerId));
    }

    [Fact]
    public void RemoteChatGptCatalogSuppliesTheWorkersContextBudget()
    {
        const string model = "subscription-test";
        var budget = new ProviderContextBudget(850_000, 94, 760_000);
        var config = new AppConfig { ModelService = new() { Endpoint = "https://service.test", Token = "caller" } };
        RemoteModelConfiguration.Apply(config, new ModelServiceCatalog("caller", [
            new RemoteModelProvider("account", "Account", ModelProviderProtocols.OpenAIResponses,
                ModelProviderDefaults.ChatGptBackendEndpoint, ModelProviderAuthMethods.ChatGptOAuth,
                false, false, new ProviderAuthenticationStatus(true),
                Models: new Dictionary<string, ProviderRequestAdaptation>
                {
                    [model] = new(true, false, null, null) { ContextBudget = budget }
                })
        ]));

        var runtime = new ChatClientRegistry(new OpenAIClientProvider()).ResolveMainRuntime(config, "account", model);

        Assert.Equal(budget, runtime.ContextBudget);
    }

    [Fact]
    public async Task ServiceProvidersJoinLocalOnesAndLeaveOnDisconnect()
    {
        await using var fixture = new Fixture();
        fixture.Config.Providers["shared"] = new AppConfig.ModelProviderConfig { ApiKey = "sk-local" };
        fixture.Config.ProviderId = "team:shared";

        await fixture.Connection.ApplyAsync(default);

        Assert.Equal(["shared", "team:shared"], fixture.Config.Providers.Keys.Order());
        Assert.False(ModelProviderResolver.ResolveProvider(fixture.Config, "shared").IsRemote);
        Assert.True(ModelProviderResolver.ResolveProvider(fixture.Config).IsRemote);
        Assert.Equal(ProviderConnectionStatus.Connected, fixture.Connection.Status);
        Assert.Equal(ConfigChangeSources.ModelService, fixture.TakeProviderChange());

        await fixture.Connection.RefreshAsync(default);
        Assert.Empty(fixture.Changes);

        fixture.Config.ModelService = null;
        await fixture.Connection.ApplyAsync(default);

        Assert.Equal("sk-local", Assert.Single(fixture.Config.Providers).Value.ApiKey);
        Assert.Equal("team:shared", fixture.Config.ProviderId);
        Assert.Null(fixture.Connection.Status);
        Assert.Equal(ConfigChangeSources.ModelService, fixture.TakeProviderChange());
        await Assert.ThrowsAsync<InvalidOperationException>(() => fixture.SendAsync());
    }

    [Fact]
    public async Task ChangedCredentialAppliesWithoutReplacingTheProviders()
    {
        await using var fixture = new Fixture();
        await fixture.Connection.ApplyAsync(default);
        var provider = fixture.Config.Providers["team:shared"];
        fixture.Changes.Clear();

        fixture.Service.AcceptedToken = "second";
        fixture.Config.ModelService = fixture.ConnectionConfig("second");
        await fixture.Connection.ApplyAsync(default);

        Assert.Empty(fixture.Changes);
        Assert.Same(provider, fixture.Config.Providers["team:shared"]);
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync()).StatusCode);
    }

    [Fact]
    public async Task ConnectionStatusFollowsTheServiceAndKeepsTheLastCatalog()
    {
        await using var fixture = new Fixture();
        await fixture.Connection.ApplyAsync(default);
        fixture.Changes.Clear();

        fixture.Service.Online = false;
        await fixture.Connection.RefreshAsync(default);
        Assert.Equal(ProviderConnectionStatus.Unavailable, fixture.Connection.Status);
        Assert.Equal(ConfigChangeSources.ModelServiceStatus, fixture.TakeProviderChange());

        fixture.Service.Online = true;
        fixture.Service.AcceptedToken = "other";
        await fixture.Connection.RefreshAsync(default);
        Assert.Equal(ProviderConnectionStatus.Unauthorized, fixture.Connection.Status);
        Assert.Contains("team:shared", fixture.Config.Providers.Keys);
        Assert.Equal(ConfigChangeSources.ModelServiceStatus, fixture.TakeProviderChange());
    }

    [Fact]
    public async Task AnswerWithoutACatalogLeavesTheServiceUnavailable()
    {
        await using var fixture = new Fixture();
        fixture.Service.Catalog = """{ "data": [] }""";

        await fixture.Connection.InitializeAsync(default);

        Assert.Equal(ProviderConnectionStatus.Unavailable, fixture.Connection.Status);
        Assert.Empty(fixture.Config.Providers);
    }

    [Fact]
    public async Task SilentServiceDoesNotHoldUpStartupAndConnectsOnceItAnswers()
    {
        await using var fixture = new Fixture();
        var answer = new TaskCompletionSource();
        fixture.Service.Answer = answer.Task;

        await fixture.Connection.InitializeAsync(default).WaitAsync(TimeSpan.FromSeconds(8));
        Assert.Empty(fixture.Config.Providers);
        Assert.Null(fixture.Connection.Status);

        answer.SetResult();
        for (var i = 0; i < 50 && fixture.Connection.Status is null; i++)
            await Task.Delay(100);
        Assert.Equal(ProviderConnectionStatus.Connected, fixture.Connection.Status);
        Assert.Contains("team:shared", fixture.Config.Providers.Keys);
    }

    [Fact]
    public async Task RefusedRequestIsRepeatedOnceWithTheStoredCredential()
    {
        await using var fixture = new Fixture();
        await fixture.Connection.ApplyAsync(default);
        fixture.Changes.Clear();
        fixture.Service.Requests.Clear();

        fixture.Service.AcceptedToken = "second";
        fixture.StoreConnection("second");
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync("question")).StatusCode);
        Assert.Equal([("first", "question"), ("second", "question")], fixture.Service.Requests);
        Assert.Equal("second", fixture.Config.ModelService!.Token);
        Assert.Empty(fixture.Changes);

        fixture.Service.Requests.Clear();
        fixture.Service.AcceptedToken = "third";
        var refused = await Assert.ThrowsAsync<ModelServiceException>(() => fixture.SendAsync());
        Assert.Equal(ModelServiceErrorCodes.ClientUnauthorized, refused.Code);
        Assert.Single(fixture.Service.Requests);
    }

    [Fact]
    public async Task StoredConnectionToAnotherServiceDoesNotReceiveARefusedRequest()
    {
        await using var fixture = new Fixture();
        await fixture.Connection.ApplyAsync(default);
        fixture.Service.AcceptedToken = "second";
        fixture.StoreConnection("second", "https://elsewhere.test/");

        await Assert.ThrowsAsync<ModelServiceException>(() => fixture.SendAsync());
    }

    private sealed class Fixture : IAsyncDisposable
    {
        private readonly string _root = Directory.CreateTempSubdirectory("dotcraft-connection-").FullName;
        private readonly RemoteProviderTransport _transport;

        public Fixture()
        {
            Config = new AppConfig { ModelService = ConnectionConfig("first"), GlobalConfigPath = Path.Combine(_root, "config.json") };
            StoreConnection("first");
            _transport = new RemoteProviderTransport(client: new HttpClient(Service));
            var monitor = new AppConfigMonitor(Config);
            monitor.Changed += (_, change) => Changes.Add(change);
            Connection = new RemoteModelRuntimeConnection(Config, _transport, monitor, NullLogger<RemoteModelRuntimeConnection>.Instance);
        }

        public AppConfig Config { get; }
        public ServiceHandler Service { get; } = new();
        public RemoteModelRuntimeConnection Connection { get; }
        public List<AppConfigChangedEventArgs> Changes { get; } = [];

        public AppConfig.ModelServiceConfig ConnectionConfig(string token, string endpoint = "https://models.test/") =>
            new() { Id = "team", Endpoint = endpoint, Token = token };

        public void StoreConnection(string token, string endpoint = "https://models.test/") =>
            File.WriteAllText(Config.GlobalConfigPath!, System.Text.Json.JsonSerializer.Serialize(
                new { ModelService = ConnectionConfig(token, endpoint) }));

        public string TakeProviderChange()
        {
            var change = Assert.Single(Changes);
            Changes.Clear();
            Assert.Equal([ConfigChangeRegions.ProviderRegistry], change.Regions);
            return change.Source;
        }

        public Task<HttpResponseMessage> SendAsync(string body = "{}") =>
            _transport.CreateClient("team:shared", new Uri("https://upstream.test/v1"))
                .PostAsync("https://upstream.test/v1/responses", new StringContent(body));

        public async ValueTask DisposeAsync()
        {
            await Connection.DisposeAsync();
            _transport.Dispose();
            Directory.Delete(_root, recursive: true);
        }
    }

    private sealed class ServiceHandler : HttpMessageHandler
    {
        public string AcceptedToken { get; set; } = "first";
        public bool Online { get; set; } = true;
        public Task Answer { get; set; } = Task.CompletedTask;
        public string Catalog { get; set; } = """
            { "callerId": "caller", "providers": [ { "id": "shared", "displayName": "Shared", "protocol": "openai-responses",
              "endpoint": "https://upstream.test/v1", "authMethod": "apiKey", "supportsImageGeneration": false, "supportsFreeformTools": false } ] }
            """;
        public List<(string? Token, string Body)> Requests { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var token = request.Headers.Authorization?.Parameter;
            if (request.Content is { } content)
                Requests.Add((token, await content.ReadAsStringAsync(cancellationToken)));
            await Answer.WaitAsync(cancellationToken);
            if (!Online)
                throw new HttpRequestException("Connection refused.");
            if (token != AcceptedToken)
            {
                var refused = new HttpResponseMessage(HttpStatusCode.Unauthorized)
                {
                    Content = Json("""{ "code": "client_unauthorized", "message": "The model service client credential is invalid." }""")
                };
                refused.Headers.Add(ModelServiceProtocol.ErrorHeader, ModelServiceErrorCodes.ClientUnauthorized);
                return refused;
            }

            if (request.RequestUri!.AbsolutePath != "/providers")
                Assert.Equal("/providers/shared/http/responses", request.RequestUri.AbsolutePath);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = Json(Catalog)
            };
        }

        private static StringContent Json(string value) => new(value, Encoding.UTF8, "application/json");
    }
}
