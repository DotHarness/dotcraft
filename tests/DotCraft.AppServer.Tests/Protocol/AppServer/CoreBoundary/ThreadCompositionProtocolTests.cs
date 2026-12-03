using System.Text.Json;
using DotCraft.Agents;
using DotCraft.AppServer;
using DotCraft.Configuration;
using DotCraft.Memory;
using DotCraft.Modules;
using DotCraft.Persistence;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tools;
using Xunit;
using Methods = DotCraft.Protocol.AppServer.AppServerMethodNames;

namespace DotCraft.Tests.Sessions.Protocol.AppServer;

public sealed class ThreadCompositionProtocolTests
{
    [Fact]
    public async Task ChannelAdapterCannotSetCompositionOnAnAuthorizedConnection()
    {
        await using var fixture = new Fixture();
        var capabilities = await fixture.InitializeAsync(channelAdapter: true);
        Assert.False(capabilities.TryGetProperty("threadComposition", out _));

        var error = await Assert.ThrowsAsync<AppServerException>(() => fixture.StartAsync(new
        {
            identity = fixture.Identity,
            composition = new { systemPrompt = "" }
        }));
        Assert.Equal(AppServerErrors.UnsupportedCode, error.Code);
        Assert.Empty(await fixture.Sessions.FindThreadsAsync(fixture.Identity));
    }

    [Fact]
    public async Task AuthorizedCreationAppliesCompositionWithoutReturningItsPrompt()
    {
        await using var fixture = new Fixture();
        var capabilities = await fixture.InitializeAsync();
        Assert.True(capabilities.GetProperty("threadComposition").GetBoolean());

        var result = await fixture.StartAsync(new
        {
            identity = fixture.Identity,
            composition = new { systemPrompt = "", appendSystemPrompt = "private fixture prompt", tools = Array.Empty<string>() },
        });
        Assert.True(result.GetProperty("compositionApplied").GetBoolean());
        Assert.DoesNotContain("private fixture prompt", result.GetRawText(), StringComparison.Ordinal);

        var threadId = result.GetProperty("thread").GetProperty("id").GetString()!;
        var thread = await fixture.Sessions.GetThreadAsync(threadId);
        Assert.NotNull(thread.Composition);
        Assert.Equal("", thread.Composition.SystemPrompt);
        Assert.Equal("private fixture prompt", thread.Composition.AppendSystemPrompt);
        Assert.False(thread.Composition.InheritPrompt);
        Assert.False(thread.Composition.InheritTools);

        var ordinaryResult = await fixture.StartAsync(new { identity = fixture.Identity });
        Assert.False(ordinaryResult.TryGetProperty("compositionApplied", out _));
    }

    [Fact]
    public async Task InvalidCompositionRequestsDoNotCreateThreads()
    {
        await using var fixture = new Fixture();
        await fixture.InitializeAsync();

        object[] invalid =
        [
            new { identity = fixture.Identity, composition = new { } },
            new { identity = fixture.Identity, composition = new { systemPrompt = "", toolSources = new[] { "private" } } },
            new { identity = fixture.Identity, composition = new { tools = new[] { "not-a-registered-tool" } } },
            new { identity = fixture.Identity, config = new { composition = new { systemPrompt = "" } } },
            new { identity = fixture.Identity, composition = new { systemPrompt = "" }, config = new { agentProfileId = "test-profile" } },
            new { identity = fixture.Identity, composition = new { systemPrompt = "" }, dynamicTools = Array.Empty<object>() },
            new { identity = fixture.Identity, composition = new { systemPrompt = "" }, additionalContext = new { } },
            new { identity = fixture.Identity, composition = new { systemPrompt = "" }, additionalMcpServers = Array.Empty<object>() },
        ];

        foreach (var input in invalid)
        {
            var error = await Assert.ThrowsAsync<AppServerException>(() => fixture.StartAsync(input));
            Assert.Equal(AppServerErrors.InvalidParamsCode, error.Code);
        }

        Assert.Empty(await fixture.Sessions.FindThreadsAsync(fixture.Identity));
    }

    private sealed class Fixture : IAsyncDisposable
    {
        private readonly string _workspace = Directory.CreateTempSubdirectory("dotcraft-wire-composition-").FullName;
        private readonly AppServerConnection _connection;
        private readonly AppServerRequestHandler _handler;
        private readonly InMemoryTransport _transport = new();
        private readonly AgentFactory _factory;
        private readonly WorkspaceStateDatabase _database;
        private readonly ThreadStore _store;
        private int _id;

        internal Fixture()
        {
            var dataPath = Path.Combine(_workspace, ".craft");
            _database = new WorkspaceStateDatabase(dataPath);
            _store = new ThreadStore(dataPath, _database);
            var config = AppConfigTestFactory.CreateOpenAI();
            _factory = new AgentFactory(dataPath, _workspace, config, new MemoryStore(dataPath),
                new SkillsLoader(dataPath), new AutoApproveApprovalService(), null,
                chatClientRegistry: TestModelProviderRegistry.Create(), toolSources: []);
            Sessions = new SessionService(_factory, _factory.CreateDefaultAgent(),
                new SessionPersistenceService(_store), new SessionGate());
            _connection = new AppServerConnection { AllowThreadComposition = true };
            _handler = new AppServerRequestHandler(Sessions, _connection, _transport,
                new ModuleRegistryChannelListContributor(new ModuleRegistry()), new AppServerConnectionServices
                {
                    WorkspaceCraftPath = dataPath,
                    HostWorkspacePath = _workspace,
                    AppConfigMonitor = new AppConfigMonitor(config),
                });
        }

        internal SessionService Sessions { get; }

        internal SessionIdentity Identity => new()
        {
            ChannelName = "cli",
            UserId = "local",
            WorkspacePath = _workspace,
        };

        internal async Task<JsonElement> InitializeAsync(bool channelAdapter = false)
        {
            var adapter = channelAdapter ? new
            {
                channelName = "external-fixture",
                displayName = "External fixture",
                deliveryCapabilities = new { text = new { format = "plain" }, targets = new { group = false, direct = "knownOnly" } }
            } : null;
            var result = await SendAsync(Methods.Initialize, new
            {
                clientInfo = new { name = "dotcraft-cli", version = "1" },
                capabilities = new { channelAdapter = adapter }
            });
            _handler.HandleInitializedNotification();
            return result.GetProperty("capabilities");
        }

        internal Task<JsonElement> StartAsync(object value) => SendAsync(Methods.ThreadStart, value);

        private async Task<JsonElement> SendAsync(string method, object value)
        {
            var id = ++_id;
            var request = InMemoryTransport.BuildRequest(method, value, id: id);
            var result = await _handler.HandleRequestAsync(request, default);
            if (result != null)
                await _transport.WriteMessageAsync(AppServerRequestHandler.BuildResponse(request.Id, result));
            while (true)
            {
                using var response = await _transport.ReadNextSentAsync();
                if (response.RootElement.TryGetProperty("id", out var responseId) && responseId.GetInt32() == id)
                    return response.RootElement.GetProperty("result").Clone();
            }
        }

        public async ValueTask DisposeAsync()
        {
            _connection.MarkClosed();
            await _connection.CompleteThreadNotificationsAsync();
            await Sessions.DisposeAsync();
            await _factory.DisposeAsync();
            await _store.DisposeAsync();
            _database.Dispose();
            await _transport.DisposeAsync();
            Directory.Delete(_workspace, recursive: true);
        }
    }
}
