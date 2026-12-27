using System.Net;
using System.Text.Json;
using DotCraft.CLI;
using DotCraft.Configuration;
using DotCraft.Hub;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace DotCraft.Tests.CLI;

public sealed class ModelConnectionCliTests : IAsyncLifetime
{
    private const string Credential = "caller-test";
    private readonly string _root = Directory.CreateTempSubdirectory("model-connection-").FullName;
    private readonly HubPaths _paths;
    private WebApplication _service = null!;

    public ModelConnectionCliTests()
    {
        _paths = HubPaths.Resolve(_root);
        Directory.CreateDirectory(_paths.CraftHomePath);
    }

    private string Endpoint => _service.Urls.Single() + "/model-service/";

    public async Task InitializeAsync()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
        _service = builder.Build();
        _service.Run(async context =>
        {
            if (context.Request.Headers.Authorization != $"Bearer {Credential}")
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return;
            }
            if (context.Request.Path.Value!.EndsWith("/providers", StringComparison.Ordinal))
                await context.Response.WriteAsJsonAsync(new
                {
                    callerId = "member",
                    providers = new[] { new { id = "openai", displayName = "OpenAI", protocol = "openai-responses", endpoint = "https://upstream.example/v1", authMethod = "apiKey" } }
                });
            else
                await context.Response.WriteAsJsonAsync(new { @object = "list", data = new[] { new { id = "team-model", @object = "model", created = 1, owned_by = "team" } } });
        });
        await _service.StartAsync();
    }

    public async Task DisposeAsync()
    {
        await _service.DisposeAsync();
        Directory.Delete(_root, true);
    }

    [Fact]
    public async Task ConnectedServiceFinishesSetupWithoutAKeyOnThisComputer()
    {
        var connected = await ConnectAsync("team", Credential, "团队模型");

        Assert.Equal("connected", connected.GetProperty("connection").GetProperty("state").GetString());
        Assert.Equal("team:openai", Assert.Single(connected.GetProperty("providers").EnumerateArray()).GetProperty("id").GetString());
        Assert.DoesNotContain(Credential, connected.GetRawText());
        Assert.Equal("团队模型", ModelServiceConfiguration.ReadStored(_paths.GlobalConfigPath)!.DisplayName);

        JsonElement catalog = default;
        await ModelCatalogCliRunner.RunAsync(
            new CommandLineArgs { Mode = CommandLineArgs.RunMode.ModelCatalog, SetupProviderId = "team:openai" },
            CancellationToken.None, _paths, new StringReader(""), value =>
            {
                catalog = JsonSerializer.SerializeToElement(value);
                return Task.CompletedTask;
            });
        Assert.Equal("success", catalog.GetProperty("kind").GetString());

        Assert.Equal(0, InitHelper.RunSetup(Path.Combine(_root, "workspace", ".craft"), new WorkspaceSetupRequest
        {
            ProviderMode = WorkspaceSetupProviderMode.Existing,
            ProviderId = "team:openai",
            Model = "team-model",
            EndPoint = "",
            ApiKey = "",
            SetAsUserDefault = true
        }, _paths.GlobalConfigPath));
        var saved = AppConfig.Load(_paths.GlobalConfigPath);
        Assert.Equal("team:openai", saved.ProviderId);
        Assert.Equal(Credential, saved.ModelService!.Token);
    }

    [Theory]
    [InlineData(true, "wrong", "unauthorized")]
    [InlineData(false, Credential, "unavailable")]
    public async Task FailedConnectLeavesTheSavedConnectionUntouched(bool reachable, string token, string errorCode)
    {
        await ConnectAsync("team", Credential);
        var before = await File.ReadAllTextAsync(_paths.GlobalConfigPath);

        var result = await ConnectAsync("team", token, endpoint: reachable ? Endpoint : "http://127.0.0.1:1/");

        Assert.Equal(errorCode, result.GetProperty("errorCode").GetString());
        Assert.Equal(before, await File.ReadAllTextAsync(_paths.GlobalConfigPath));
    }

    [Fact]
    public async Task AnotherConnectionIsReplacedOnlyOnRequest()
    {
        await ConnectAsync("team", Credential);

        Assert.Equal("anotherConnection", (await ConnectAsync("other", Credential)).GetProperty("errorCode").GetString());
        Assert.Equal("success", (await ConnectAsync("other", Credential, replace: true)).GetProperty("kind").GetString());
        Assert.Equal("other", ModelServiceConfiguration.ReadStored(_paths.GlobalConfigPath)!.Id);
    }

    [Fact]
    public async Task DisconnectRemovesOnlyTheNamedConnection()
    {
        await ConnectAsync("team", Credential);

        await RunAsync(output => ModelConnectionCliRunner.DisconnectAsync(_paths, "other", output));
        Assert.NotNull(ModelServiceConfiguration.ReadStored(_paths.GlobalConfigPath));

        await RunAsync(output => ModelConnectionCliRunner.DisconnectAsync(_paths, "team", output));
        Assert.Null(ModelServiceConfiguration.ReadStored(_paths.GlobalConfigPath));
        var current = await RunAsync(output => ModelConnectionCliRunner.GetAsync(_paths, output, CancellationToken.None));
        Assert.False(current.TryGetProperty("connection", out _));
    }

    private Task<JsonElement> ConnectAsync(
        string id, string token, string? displayName = null, string? endpoint = null, bool replace = false) =>
        RunAsync(output => ModelConnectionCliRunner.ConnectAsync(
            _paths,
            new StringReader(JsonSerializer.Serialize(new { id, displayName, endpoint = endpoint ?? Endpoint, token, replace })),
            output, CancellationToken.None));

    private static async Task<JsonElement> RunAsync(Func<TextWriter, Task<int>> command)
    {
        var output = new StringWriter();
        Assert.Equal(0, await command(output));
        return JsonDocument.Parse(output.ToString()).RootElement.Clone();
    }
}
