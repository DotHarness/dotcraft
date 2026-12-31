using System.Text.Json;
using DotCraft.Agents;
using DotCraft.Configuration;
using DotCraft.Context;
using DotCraft.Context.WorldState;
using DotCraft.Memory;
using DotCraft.Security;
using DotCraft.Sessions;
using DotCraft.Skills;
using DotCraft.Tools;
using Microsoft.Extensions.AI;
using Xunit;

namespace DotCraft.Tests.Sessions.Protocol;

public sealed class FullHistorySubAgentPrefixTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), $"dotcraft-fork-prefix-{Guid.NewGuid():N}");
    private const string RoleText = "Guard every release.";
    private const string DeveloperText = "Reply only through the delivery tool.";
    private const string ClientText = "Knowledge files are in the reference folder.";

    private readonly string _workspace;

    public FullHistorySubAgentPrefixTests()
    {
        _workspace = Directory.CreateDirectory(Path.Combine(_root, "repo")).FullName;
        Directory.CreateDirectory(Path.Combine(_workspace, ".git"));
    }

    [Theory]
    [InlineData(ModelProviderProtocols.OpenAIChatCompletions)]
    [InlineData(ModelProviderProtocols.OpenAIResponses)]
    public async Task FullHistoryChild_FirstRequestExtendsParentRequestPrefix(string protocol)
    {
        var client = new RecordingChatClient();
        client.Respond = request => Task.FromResult<IReadOnlyList<AIContent>>(
            client.Requests.Count == 1 ? [new FunctionCallContent("call-lookup", "LookUp")] : [new TextContent("ok")]);
        await using var factory = CreateFactory(client, protocol);
        var service = CreateService(factory);
        var parent = await CreateParentAsync(service);
        await foreach (var _ in service.SubmitInputAsync(parent.Id, [new TextContent("parent request")]))
        {
        }

        var parentRequest = client.Requests[^1];
        await SubAgentSessionControl.SpawnAgentAsync(
            new SubAgentSessionContext
            {
                SessionService = service,
                ParentThread = parent,
                ParentTurnId = parent.Turns[^1].Id,
                RootThreadId = parent.Id,
                ParentModelHistory = parentRequest.Messages
            },
            new SubAgentSpawnOptions
            {
                AgentPrompt = "inspect the change",
                TaskName = "inspect",
                ForkTurns = "all",
                MaxDepth = 1
            },
            waitForCompletion: false,
            CancellationToken.None);
        await WaitUntilAsync(() => client.Requests.Count > 2);
        var childRequest = client.Requests[2];

        Assert.Contains(parentRequest.Messages, static message => message.Role == ChatRole.Tool);
        Assert.Contains(parentRequest.Tools, static tool => tool.StartsWith($"{nameof(UserCoordinationTools.RequestUserInputAsync)}:", StringComparison.Ordinal));
        Assert.Equal(parentRequest.Tools, childRequest.Tools);
        Assert.Equal(parentRequest.Instructions, childRequest.Instructions);
        Assert.DoesNotContain(RoleText, childRequest.Instructions ?? string.Empty, StringComparison.Ordinal);
        Assert.DoesNotContain(DeveloperText, childRequest.Instructions ?? string.Empty, StringComparison.Ordinal);
        Assert.Single(childRequest.Messages, message => message.Text.Contains(RoleText, StringComparison.Ordinal));
        Assert.Single(childRequest.Messages, message => message.Text.Contains(DeveloperText, StringComparison.Ordinal));
        Assert.True(childRequest.Messages.Count > parentRequest.Messages.Count);
        Assert.Equal(
            parentRequest.Messages.Select(Describe),
            childRequest.Messages.Take(parentRequest.Messages.Count).Select(Describe));
    }

    [Theory]
    [InlineData("all")]
    [InlineData("none")]
    public async Task ChildOfAPersistentParent_RunsPersistentWithItsInstructions(string forkTurns)
    {
        var client = new RecordingChatClient();
        await using var factory = CreateFactory(client, ModelProviderProtocols.OpenAIResponses, model: "gpt-6.3-astra");
        var service = CreateService(factory);
        var parent = await service.CreateThreadAsync(
            new SessionIdentity { ChannelName = "test", UserId = "user", WorkspacePath = _workspace },
            new ThreadConfiguration
            {
                Model = "gpt-6.3-astra",
                Reasoning = new() { Enabled = true, Effort = ModelReasoningEffort.Persistent }
            });
        await foreach (var _ in service.SubmitInputAsync(parent.Id, [new TextContent("parent request")]))
        {
        }

        await SubAgentSessionControl.SpawnAgentAsync(
            new SubAgentSessionContext
            {
                SessionService = service,
                ParentThread = parent,
                ParentTurnId = parent.Turns[^1].Id,
                RootThreadId = parent.Id,
                ParentModelHistory = client.Requests[^1].Messages
            },
            new SubAgentSpawnOptions
            {
                AgentPrompt = "inspect the change",
                TaskName = "inspect",
                ForkTurns = forkTurns,
                MaxDepth = 1
            },
            waitForCompletion: false,
            CancellationToken.None);
        await WaitUntilAsync(() => client.Requests.Count > 1);

        Assert.All(client.Requests.Take(2), static request =>
        {
            Assert.Equal(ProviderReasoningEffort.Persistent, request.Effort);
            Assert.Single(request.Messages, static message => message.Text.Contains("<persistent_mode>", StringComparison.Ordinal));
        });
    }

    [Fact]
    public async Task Compaction_RestatesInstructionsForParentAndFullHistoryChild_AndKeepsChildClientContext()
    {
        var client = new RecordingChatClient();
        var clientContext = new FakeClientContext { Section = ClientText };
        await using var factory = CreateFactory(client, clientContext: clientContext);
        var service = CreateService(factory);
        var parent = await CreateParentAsync(service);
        foreach (var input in new[] { "first", "second", "third" })
        {
            await foreach (var _ in service.SubmitInputAsync(parent.Id, [new TextContent(input + new string('u', 1200))]))
            {
            }
        }

        await CompactAndContinueAsync(parent.Id);

        var spawned = await SubAgentSessionControl.SpawnAgentAsync(
            new SubAgentSessionContext
            {
                SessionService = service,
                ParentThread = parent,
                ParentTurnId = parent.Turns[^1].Id,
                RootThreadId = parent.Id,
                ParentModelHistory = client.Requests[^1].Messages
            },
            new SubAgentSpawnOptions
            {
                AgentPrompt = "inspect the change" + new string('u', 1200),
                TaskName = "inspect",
                ForkTurns = "all",
                MaxDepth = 1
            },
            waitForCompletion: true,
            CancellationToken.None);

        await CompactAndContinueAsync(spawned.ChildThreadId);

        async Task CompactAndContinueAsync(string threadId)
        {
            Assert.Equal("partial", (await service.CompactThreadAsync(threadId)).Outcome);
            await foreach (var _ in service.SubmitInputAsync(threadId, [new TextContent("after compaction")]))
            {
            }

            var messages = client.Requests[^1].Messages;
            Assert.Single(messages, static message => message.Text.Contains(RoleText, StringComparison.Ordinal));
            Assert.Single(messages, static message => message.Text.Contains(DeveloperText, StringComparison.Ordinal));
            Assert.Single(messages, static message => message.Text.Contains(ClientText, StringComparison.Ordinal));
        }
    }

    [Fact]
    public async Task FreshChild_HoldsNeitherTheParentsInstructionsNorItsClientContext()
    {
        var client = new RecordingChatClient();
        await using var factory = CreateFactory(client, clientContext: new FakeClientContext { Section = ClientText });
        var service = CreateService(factory);
        var parent = await CreateParentAsync(service);
        await foreach (var _ in service.SubmitInputAsync(parent.Id, [new TextContent("parent request")]))
        {
        }

        await SubAgentSessionControl.SpawnAgentAsync(
            new SubAgentSessionContext
            {
                SessionService = service,
                ParentThread = parent,
                ParentTurnId = parent.Turns[^1].Id,
                RootThreadId = parent.Id,
                ParentModelHistory = client.Requests[^1].Messages
            },
            new SubAgentSpawnOptions
            {
                AgentPrompt = "inspect the change",
                TaskName = "inspect",
                ForkTurns = "none",
                MaxDepth = 1
            },
            waitForCompletion: true,
            CancellationToken.None);

        var childRequest = client.Requests[^1];
        foreach (var text in new[] { RoleText, DeveloperText, ClientText })
            Assert.DoesNotContain(childRequest.Messages, message => message.Text.Contains(text, StringComparison.Ordinal));
    }

    [Fact]
    public async Task ChildSpawnedDuringParentTurn_CannotMoveTheParentWorktree()
    {
        var client = new RecordingChatClient();
        await using var factory = CreateFactory(client);
        var service = CreateService(factory);
        var parent = await CreateParentAsync(service);
        client.Respond = async request =>
        {
            if (request.ThreadId == parent.Id)
            {
                if (client.Requests.Count == 1)
                {
                    await SubAgentSessionControl.SpawnAgentAsync(
                        SubAgentSessionScope.Current!,
                        new SubAgentSpawnOptions
                        {
                            AgentPrompt = "move into a worktree",
                            TaskName = "mover",
                            ForkTurns = "all",
                            MaxDepth = 1
                        },
                        waitForCompletion: false,
                        CancellationToken.None);
                }
                return [new TextContent("ok")];
            }
            return WorktreeResult(request) is null
                ? [new FunctionCallContent("call-worktree", WorktreeToolNames.EnterWorktree, new Dictionary<string, object?> { ["name"] = "child" })]
                : [new TextContent("done")];
        };

        await foreach (var _ in service.SubmitInputAsync(parent.Id, [new TextContent("parent request")]))
        {
        }
        await WaitUntilAsync(() => client.Requests.Any(request => WorktreeResult(request) is not null));

        var result = client.Requests.Select(WorktreeResult).First(static result => result is not null);
        Assert.Contains("top-level thread", result, StringComparison.Ordinal);
        Assert.Null((await service.GetThreadAsync(parent.Id)).Worktree);
    }

    [Theory]
    [InlineData("explorer")]
    [InlineData("worker")]
    public async Task FullHistoryAnthropicChild_InheritsParentCacheBreakpoint_ForRole(string agentRole)
    {
        var inner = new RecordingChatClient();
        var anthropicClient = new AnthropicPromptCachingChatClient(inner, "claude-sonnet-4-5");
        await using var factory = CreateFactory(anthropicClient, ModelProviderProtocols.AnthropicMessages, model: "claude-sonnet-4-5");
        var service = CreateService(factory);
        var parent = await CreateParentAsync(service);

        await foreach (var _ in service.SubmitInputAsync(parent.Id, [new TextContent("parent turn 1")]))
        {
        }
        await foreach (var _ in service.SubmitInputAsync(parent.Id, [new TextContent("parent turn 2")]))
        {
        }

        var parentRequest = inner.Requests[^1];
        Assert.Contains(parentRequest.Messages[^1].Contents.OfType<TextContent>(),
            static text => text.AdditionalProperties?.ContainsKey("anthropic:cache_control") == true);

        await SubAgentSessionControl.SpawnAgentAsync(
            new SubAgentSessionContext
            {
                SessionService = service,
                ParentThread = parent,
                ParentTurnId = parent.Turns[^1].Id,
                RootThreadId = parent.Id,
                ParentModelHistory = parentRequest.Messages
            },
            new SubAgentSpawnOptions
            {
                AgentPrompt = "inspect the change",
                TaskName = $"inspect_{agentRole}",
                AgentRole = agentRole,
                ForkTurns = "all",
                MaxDepth = 1
            },
            waitForCompletion: true,
            CancellationToken.None);

        var childRequest = inner.Requests[^1];
        Assert.Equal(parentRequest.Tools, childRequest.Tools);
        Assert.Equal(parentRequest.Instructions, childRequest.Instructions);
        Assert.True(childRequest.Messages.Count > parentRequest.Messages.Count);

        var parentTailIndex = parentRequest.Messages.Count - 1;
        Assert.Contains(childRequest.Messages[parentTailIndex].Contents.OfType<TextContent>(),
            static text => text.AdditionalProperties?.ContainsKey("anthropic:cache_control") == true);
        Assert.Contains(childRequest.Messages[^1].Contents.OfType<TextContent>(),
            static text => text.AdditionalProperties?.ContainsKey("anthropic:cache_control") == true);
    }

    private static string? WorktreeResult(RecordedRequest request) => request.Messages
        .SelectMany(static message => message.Contents)
        .OfType<FunctionResultContent>()
        .FirstOrDefault(static result => result.CallId == "call-worktree")
        ?.Result?.ToString();

    private SessionService CreateService(AgentFactory factory) => new(
        factory,
        defaultAgent: null,
        new SessionPersistenceService(new ThreadStore(Path.Combine(_workspace, ".craft"))),
        new SessionGate());

    private Task<SessionThread> CreateParentAsync(SessionService service) => service.CreateThreadAsync(new SessionIdentity
    {
        ChannelName = "test",
        UserId = "user",
        WorkspacePath = _workspace
    }, new ThreadConfiguration
    {
        RoleInstructions = RoleText,
        DeveloperInstructions = DeveloperText,
        SubAgentModelCatalogSnapshot = new SubAgentModelCatalogSnapshot
        {
            ProviderId = "openai",
            Models = [new SubAgentModelCatalogItem { Id = "gpt-test" }]
        }
    });

    private AgentFactory CreateFactory(
        IChatClient client,
        string protocol = ModelProviderProtocols.OpenAIChatCompletions,
        IThreadSystemPromptContextProvider? clientContext = null,
        string? model = null)
    {
        var config = AppConfigTestFactory.CreateOpenAI(model: model ?? "gpt-test");
        foreach (var provider in config.Providers.Values)
            provider.Protocol = protocol;
        var craft = Path.Combine(_root, "craft");
        var memoryStore = new MemoryStore(craft);
        var skillsLoader = new SkillsLoader(craft);
        var approvalService = new AutoApproveApprovalService();
        var registry = new ChatClientRegistry(new RecordingProvider(client));
        return new AgentFactory(
            dotcraftPath: craft,
            workspacePath: _workspace,
            config: config,
            memoryStore: memoryStore,
            skillsLoader: skillsLoader,
            approvalService: approvalService,
            blacklist: null,
            runtimeContext: new AgentRuntimeContext
            {
                Config = config,
                ChatClientRegistry = registry,
                WorkspacePath = _workspace,
                BotPath = craft,
                MemoryStore = memoryStore,
                SkillsLoader = skillsLoader,
                ContextPageManager = new ContextPageManager(),
                ApprovalService = approvalService,
                ThreadSystemPromptContextProviders = clientContext == null ? [] : [clientContext]
            },
            chatClientRegistry: registry,
            toolSources: [new WorktreeToolSource()]);
    }

    private static string Describe(ChatMessage message) =>
        $"{message.Role}:{JsonSerializer.Serialize(message.Contents, AIJsonUtilities.DefaultOptions)}";

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (!condition())
        {
            Assert.True(DateTime.UtcNow < deadline, "Timed out waiting for the child request.");
            await Task.Delay(20);
        }
    }

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(_root, recursive: true); }
        catch { }
    }

    private sealed record RecordedRequest(
        string? ThreadId,
        IReadOnlyList<ChatMessage> Messages,
        IReadOnlyList<string> Tools,
        string? Instructions,
        ProviderReasoningEffort? Effort);

    private sealed class FakeClientContext : IThreadSystemPromptContextProvider
    {
        public string? Section { get; set; }

        public ThreadPromptPlacement Placement => ThreadPromptPlacement.ThreadContextItem;

        public ContextPageKey ContextPageKey => new("runtime", "fake", "");

        public string? GetSystemPromptSection(ThreadSystemPromptContext context) =>
            context.ThreadId.Length > 0 ? Section : null;
    }

    private sealed class RecordingProvider(IChatClient client) : IModelProvider
    {
        public IReadOnlyCollection<string> Protocols =>
            [ModelProviderProtocols.OpenAIChatCompletions, ModelProviderProtocols.OpenAIResponses, ModelProviderProtocols.AnthropicMessages];

        public IChatClient CreateChatClient(EffectiveModelRuntime runtime) => client;
    }

    private sealed class RecordingChatClient : IChatClient
    {
        private readonly object _gate = new();
        private readonly List<RecordedRequest> _requests = [];

        public IReadOnlyList<RecordedRequest> Requests
        {
            get { lock (_gate) return _requests.ToArray(); }
        }

        public Func<RecordedRequest, Task<IReadOnlyList<AIContent>>> Respond { get; set; } =
            static _ => Task.FromResult<IReadOnlyList<AIContent>>([new TextContent("ok")]);

        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default)
        {
            Record(chatMessages, options);
            return Task.FromResult(new ChatResponse([new ChatMessage(ChatRole.Assistant, "ok")]));
        }

        public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> chatMessages,
            ChatOptions? options = null,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            var contents = await Respond(Record(chatMessages, options));
            yield return new ChatResponseUpdate(ChatRole.Assistant, [.. contents]);
        }

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }

        private RecordedRequest Record(IEnumerable<ChatMessage> chatMessages, ChatOptions? options)
        {
            var tools = (options?.Tools ?? [])
                .Select(static tool => tool is AIFunctionDeclaration function
                    ? $"{function.Name}:{function.Description}:{function.JsonSchema.GetRawText()}"
                    : tool.Name)
                .ToArray();
            var request = new RecordedRequest(
                ToolExecutionRuntimeScope.Current?.ThreadId,
                chatMessages.Select(static message => message.Clone()).ToList(),
                tools,
                options?.Instructions,
                ProviderReasoningOptions.Resolve(options));
            lock (_gate)
                _requests.Add(request);
            return request;
        }
    }
}
