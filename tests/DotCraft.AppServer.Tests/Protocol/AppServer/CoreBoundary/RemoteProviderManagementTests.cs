using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Configuration;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class RemoteProviderManagementTests : IDisposable
{
    private readonly string _root = Directory.CreateTempSubdirectory("remote-provider-").FullName;
    public void Dispose() => Directory.Delete(_root, true);

    [Fact]
    public async Task ProviderListOmitsTheModelServiceWhenNoneIsConnected()
    {
        using var harness = new CoreAppServerTestHarness(workspaceCraftPath: _root);
        await harness.InitializeAsync();
        await harness.ExecuteRequestAsync(harness.BuildRequest("provider/list", new { }));
        var response = Assert.Single(await harness.Transport.WaitAndDrainAsync(1, TimeSpan.FromSeconds(5)));
        Assert.False(response.RootElement.GetProperty("result").TryGetProperty("modelService", out _));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    [InlineData(null)]
    public async Task ProviderListProjectsServiceOwnershipAndAuthenticationWithoutLocalKeys(bool? authenticated)
    {
        using var harness = new CoreAppServerTestHarness(workspaceCraftPath: _root);
        var config = harness.Monitor.Current;
        config.ModelService = new AppConfig.ModelServiceConfig
            { Id = "team", DisplayName = "Team", Endpoint = "https://models.example/model-service", Token = "client-test" };
        config.Providers.Clear();
        AtomicConfigDocument.Update(config.GlobalConfigPath!, root =>
            root["Providers"] = System.Text.Json.Nodes.JsonNode.Parse("""{ "local": { "ApiKey": "sk-local" } }"""));
        config.Providers["primary"] = new AppConfig.ModelProviderConfig
        {
            IsRemote = true,
            Protocol = ModelProviderProtocols.OpenAIResponses,
            EndPoint = "https://upstream.example/v1",
            RemoteAuthentication = authenticated is { } ready ? new ProviderAuthenticationStatus(ready) : null
        };
        await harness.InitializeAsync();
        await harness.ExecuteRequestAsync(harness.BuildRequest("provider/list", new { }));
        var response = Assert.Single(await harness.Transport.WaitAndDrainAsync(1, TimeSpan.FromSeconds(5)));
        var result = response.RootElement.GetProperty("result");
        var service = result.GetProperty("modelService");
        Assert.Equal(["team", "Team", "https://models.example/model-service", "connected"],
            new[] { "id", "displayName", "endpoint", "status" }.Select(name => service.GetProperty(name).GetString()));
        Assert.DoesNotContain("client-test", result.GetRawText());
        var providers = result.GetProperty("providers").EnumerateArray().ToDictionary(item => item.GetProperty("id").GetString()!);
        Assert.False(providers["local"].TryGetProperty("managedBy", out _));
        var provider = providers["primary"];
        if (authenticated is { } expected)
            Assert.Equal(expected, provider.GetProperty("isAuthenticated").GetBoolean());
        else
            Assert.False(provider.TryGetProperty("isAuthenticated", out _));
        Assert.False(provider.GetProperty("hasApiKey").GetBoolean());
        Assert.Equal("modelService", provider.GetProperty("managedBy").GetString());
    }

    [Fact]
    public async Task TurnOnAMissingProviderReportsAStableError()
    {
        using var harness = new CoreAppServerTestHarness(workspaceCraftPath: _root);
        await harness.InitializeAsync();
        var thread = await harness.Service.CreateThreadAsync(harness.Identity);
        harness.Service.SubmitInputHandler = (_, _, _) => throw new ModelProviderConfigurationException(
            ModelCatalogErrorCode.ProviderNotConfigured, "Model provider 'team:primary' is not configured.");

        await harness.ExecuteRequestAsync(harness.BuildRequest("turn/start", new
        {
            threadId = thread.Id,
            input = new[] { new { type = "text", text = "hello" } }
        }));

        var response = Assert.Single(await harness.Transport.WaitAndDrainAsync(1, TimeSpan.FromSeconds(5)));
        Assert.Equal("ProviderNotConfigured",
            response.RootElement.GetProperty("error").GetProperty("data").GetProperty("code").GetString());
    }
}
